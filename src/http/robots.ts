import { createRequire } from 'node:module';
import type { Logger } from '../util/logger.js';

/* robots-parser ships CommonJS with typings that do not resolve cleanly under NodeNext; load it via require. */
interface Robots {
  isAllowed(url: string, ua?: string): boolean | undefined;
  getCrawlDelay(ua?: string): number | undefined;
}
const robotsParser = createRequire(import.meta.url)('robots-parser') as (url: string, contents: string) => Robots;

/** Fetches and caches robots.txt per origin. A missing or unreadable robots.txt allows everything. */
export class RobotsCache {
  private cache = new Map<string, Promise<Robots | null>>();

  constructor(
    private readonly userAgent: string,
    private readonly timeoutMs: number,
    private readonly log: Logger,
    private readonly onRequest?: () => void,
  ) {}

  async isAllowed(url: string): Promise<boolean> {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return false;
    }
    const robots = await this.get(origin);
    if (!robots) return true;
    const allowed = robots.isAllowed(url, this.userAgent);
    return allowed === undefined ? true : allowed;
  }

  async crawlDelay(url: string): Promise<number | null> {
    try {
      const robots = await this.get(new URL(url).origin);
      const d = robots?.getCrawlDelay(this.userAgent);
      return typeof d === 'number' && Number.isFinite(d) ? d * 1000 : null;
    } catch {
      return null;
    }
  }

  private get(origin: string): Promise<Robots | null> {
    let p = this.cache.get(origin);
    if (!p) {
      p = this.fetch(origin);
      this.cache.set(origin, p);
    }
    return p;
  }

  private async fetch(origin: string): Promise<Robots | null> {
    const robotsUrl = `${origin}/robots.txt`;
    try {
      this.onRequest?.();
      const res = await fetch(robotsUrl, {
        headers: { 'user-agent': this.userAgent, accept: 'text/plain,*/*' },
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'follow',
      });
      if (!res.ok) {
        this.log.debug({ robotsUrl, status: res.status }, 'robots.txt not available; allowing');
        return null;
      }
      const text = await res.text();
      this.log.debug({ robotsUrl, bytes: text.length }, 'robots.txt loaded');
      return robotsParser(robotsUrl, text);
    } catch (err) {
      this.log.debug({ robotsUrl, err: (err as Error).message }, 'robots.txt fetch failed; allowing');
      return null;
    }
  }
}
