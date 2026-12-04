import type { FetchStats } from '../export/report.js';
import type { Logger } from '../util/logger.js';
import { StopCrawlError } from './errors.js';
import { RateLimiter, sleep } from './rateLimiter.js';
import { RobotsCache } from './robots.js';

export interface FetchResult {
  requestUrl: string;
  finalUrl: string;
  status: number;
  ok: boolean;
  contentType: string | null;
  headers: Headers;
  body: Buffer;
  blockedByRobots: boolean;
}

export interface Fetcher {
  /** HTML page (or JSON endpoint) as text-oriented request. */
  fetchPage(url: string, accept?: string): Promise<FetchResult>;
  /** Image / binary download. */
  fetchBinary(url: string): Promise<FetchResult>;
  stats(): FetchStats;
  close(): Promise<void>;
}

export { StopCrawlError } from './errors.js';

export interface HttpFetcherOptions {
  userAgent: string;
  timeoutMs: number;
  requestDelayMs: number;
  jitterMs: number;
  concurrency: number;
  maxRequests: number;
  respectRobots: boolean;
  retry: { maxRetries: number; backoffMs: number; maxBackoffMs: number; stopOn403After: number; stopOn429After: number };
  log: Logger;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504, 408]);

export class HttpFetcher implements Fetcher {
  private readonly limiter: RateLimiter;
  private readonly robots: RobotsCache;
  private requests = 0;
  private retries = 0;
  private forbidden = 0;
  private tooMany = 0;
  private statusCounts: Record<string, number> = {};

  constructor(private readonly opts: HttpFetcherOptions) {
    this.limiter = new RateLimiter(opts.requestDelayMs, opts.jitterMs, opts.concurrency);
    this.robots = new RobotsCache(opts.userAgent, opts.timeoutMs, opts.log, () => this.countRequest());
  }

  fetchPage(url: string, accept = 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8'): Promise<FetchResult> {
    return this.request(url, accept);
  }

  /**
   * Image download. The Accept header deliberately omits webp/avif: CDNs such as Shopify use
   * content negotiation to transcode JPEG/PNG originals into WebP when the client advertises it,
   * which would hand us a re-encoded file instead of the untouched original.
   */
  fetchBinary(url: string): Promise<FetchResult> {
    return this.request(url, 'image/jpeg,image/png,image/gif,image/*;q=0.8,*/*;q=0.5');
  }

  stats(): FetchStats {
    return { requests: this.requests, retries: this.retries, statusCounts: { ...this.statusCounts } };
  }

  async close(): Promise<void> {
    /* nothing to release for plain fetch */
  }

  /** Robots + budget + throttle check without performing the request (used by the browser fetcher). */
  async prepare(url: string): Promise<{ allowed: boolean }> {
    if (this.opts.respectRobots && !(await this.robots.isAllowed(url))) return { allowed: false };
    await this.limiter.acquire();
    this.limiter.release();
    this.countRequest();
    return { allowed: true };
  }

  private countRequest(): void {
    this.requests++;
    if (this.requests > this.opts.maxRequests) {
      throw new StopCrawlError('max_requests', `Request budget of ${this.opts.maxRequests} exhausted`);
    }
  }

  private countStatus(status: number): void {
    const key = String(status);
    this.statusCounts[key] = (this.statusCounts[key] ?? 0) + 1;
  }

  private async request(url: string, accept: string): Promise<FetchResult> {
    if (this.opts.respectRobots && !(await this.robots.isAllowed(url))) {
      this.opts.log.info({ url }, 'blocked by robots.txt; skipping');
      return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: Buffer.alloc(0), blockedByRobots: true };
    }
    const crawlDelay = this.opts.respectRobots ? await this.robots.crawlDelay(url) : null;
    let attempt = 0;
    for (;;) {
      await this.limiter.acquire();
      try {
        this.countRequest();
        if (crawlDelay && crawlDelay > this.opts.requestDelayMs) this.limiter.penalise(crawlDelay);
        const started = Date.now();
        let res: Response;
        try {
          res = await fetch(url, {
            headers: { 'user-agent': this.opts.userAgent, accept, 'accept-language': 'en' },
            redirect: 'follow',
            signal: AbortSignal.timeout(this.opts.timeoutMs),
          });
        } catch (err) {
          this.limiter.release();
          if (attempt < this.opts.retry.maxRetries) {
            attempt++;
            this.retries++;
            const wait = this.backoff(attempt);
            this.opts.log.warn({ url, attempt, wait, err: (err as Error).message }, 'network error; retrying');
            await sleep(wait);
            continue;
          }
          throw err;
        }
        const body = Buffer.from(await res.arrayBuffer());
        this.limiter.release();
        this.countStatus(res.status);
        this.opts.log.debug({ url, status: res.status, bytes: body.length, ms: Date.now() - started }, 'fetched');

        if (res.status === 403) {
          this.forbidden++;
          if (this.forbidden >= this.opts.retry.stopOn403After) {
            throw new StopCrawlError('forbidden', `Received ${this.forbidden} HTTP 403 responses; stopping (no circumvention attempted)`);
          }
        }
        if (RETRYABLE_STATUS.has(res.status) && attempt < this.opts.retry.maxRetries) {
          if (res.status === 429) {
            this.tooMany++;
            if (this.tooMany >= this.opts.retry.stopOn429After) {
              throw new StopCrawlError('rate_limited', `Received ${this.tooMany} HTTP 429 responses; stopping`);
            }
          }
          attempt++;
          this.retries++;
          const retryAfter = parseRetryAfter(res.headers.get('retry-after'));
          const wait = Math.min(Math.max(retryAfter ?? 0, this.backoff(attempt)), this.opts.retry.maxBackoffMs);
          this.limiter.penalise(wait);
          this.opts.log.warn({ url, status: res.status, attempt, wait }, 'slowing down and retrying');
          await sleep(wait);
          continue;
        }
        return {
          requestUrl: url,
          finalUrl: res.url || url,
          status: res.status,
          ok: res.ok,
          contentType: res.headers.get('content-type'),
          headers: res.headers,
          body,
          blockedByRobots: false,
        };
      } catch (err) {
        if (err instanceof StopCrawlError) throw err;
        throw err;
      }
    }
  }

  private backoff(attempt: number): number {
    const base = this.opts.retry.backoffMs * 2 ** (attempt - 1);
    return Math.min(base + Math.floor(Math.random() * 500), this.opts.retry.maxBackoffMs);
  }
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}
