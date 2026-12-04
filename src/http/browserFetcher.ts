import type { FetchStats } from '../export/report.js';
import type { Logger } from '../util/logger.js';
import { HttpFetcher, StopCrawlError, type FetchResult, type Fetcher } from './fetcher.js';

export interface BrowserRenderOptions {
  waitMs: number;
  scrollRounds: number;
  loadMoreSelector?: string;
  loadMoreMaxClicks: number;
  /** Selector to wait for after navigation (best effort, bounded by timeoutMs). */
  waitForSelector?: string;
  userAgent: string;
  timeoutMs: number;
  /** Return false to fetch a URL with plain HTTP instead of rendering it (e.g. product pages). */
  shouldRender?: (url: string) => boolean;
}

/* Minimal structural types so Playwright stays an optional dependency. */
interface PwPage {
  goto(url: string, opts?: Record<string, unknown>): Promise<{ status(): number; url(): string; headers(): Record<string, string> } | null>;
  waitForTimeout(ms: number): Promise<void>;
  waitForSelector(selector: string, opts?: { timeout?: number }): Promise<unknown>;
  evaluate<T>(fn: string | ((...args: never[]) => T)): Promise<T>;
  content(): Promise<string>;
  $(selector: string): Promise<{ isVisible(): Promise<boolean>; click(): Promise<void> } | null>;
  close(): Promise<void>;
}
interface PwBrowser {
  newContext(opts: Record<string, unknown>): Promise<{ newPage(): Promise<PwPage>; close(): Promise<void> }>;
  close(): Promise<void>;
}

/**
 * Renders pages with Playwright (Chromium) for sites that build product lists / galleries with
 * JavaScript, infinite scrolling or "load more" buttons. Image bytes are still downloaded with
 * the plain HTTP fetcher so the rate limit, robots.txt and request budget apply uniformly.
 *
 * Playwright is NOT bundled: `npm i playwright && npx playwright install chromium` enables it.
 */
export class BrowserFetcher implements Fetcher {
  private browser: PwBrowser | null = null;
  private context: Awaited<ReturnType<PwBrowser['newContext']>> | null = null;

  constructor(
    private readonly http: HttpFetcher,
    private readonly render: BrowserRenderOptions,
    private readonly log: Logger,
  ) {}

  private async page(): Promise<PwPage> {
    if (!this.context) {
      let pw: { chromium: { launch(opts: Record<string, unknown>): Promise<PwBrowser> } };
      try {
        pw = (await import('playwright' as string)) as typeof pw;
      } catch {
        throw new Error('render.mode="browser" requires Playwright: run `npm i playwright` and `npx playwright install chromium`.');
      }
      this.browser = await pw.chromium.launch({ headless: true });
      this.context = await this.browser.newContext({ userAgent: this.render.userAgent, viewport: { width: 1366, height: 900 } });
    }
    return this.context.newPage();
  }

  async fetchPage(url: string, accept?: string): Promise<FetchResult> {
    if (this.render.shouldRender && !this.render.shouldRender(url)) return this.http.fetchPage(url, accept);
    const { allowed } = await this.http.prepare(url);
    if (!allowed) {
      this.log.info({ url }, 'blocked by robots.txt; skipping');
      return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: Buffer.alloc(0), blockedByRobots: true };
    }
    const page = await this.page();
    try {
      const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: this.render.timeoutMs });
      const status = response?.status() ?? 0;
      if (status === 403 || status === 429) {
        throw new StopCrawlError(status === 403 ? 'forbidden' : 'rate_limited', `Browser navigation returned HTTP ${status}; stopping (no circumvention attempted)`);
      }
      if (this.render.waitForSelector) {
        try {
          await page.waitForSelector(this.render.waitForSelector, { timeout: this.render.timeoutMs });
        } catch {
          this.log.warn({ url, selector: this.render.waitForSelector }, 'waitForSelector timed out; reading whatever rendered');
        }
      }
      await page.waitForTimeout(this.render.waitMs);
      for (let i = 0; i < this.render.scrollRounds; i++) {
        const before = await page.evaluate<number>('document.body.scrollHeight');
        await page.evaluate('window.scrollTo(0, document.body.scrollHeight)');
        await page.waitForTimeout(this.render.waitMs);
        const after = await page.evaluate<number>('document.body.scrollHeight');
        if (after <= before) break;
      }
      if (this.render.loadMoreSelector) {
        for (let i = 0; i < this.render.loadMoreMaxClicks; i++) {
          const btn = await page.$(this.render.loadMoreSelector);
          if (!btn || !(await btn.isVisible())) break;
          await btn.click();
          await page.waitForTimeout(this.render.waitMs);
        }
      }
      const html = await page.content();
      return {
        requestUrl: url,
        finalUrl: response?.url() ?? url,
        status,
        ok: status >= 200 && status < 400,
        contentType: response?.headers()['content-type'] ?? 'text/html',
        headers: new Headers(),
        body: Buffer.from(html, 'utf8'),
        blockedByRobots: false,
      };
    } finally {
      await page.close();
    }
  }

  fetchBinary(url: string): Promise<FetchResult> {
    return this.http.fetchBinary(url);
  }

  stats(): FetchStats {
    return this.http.stats();
  }

  async close(): Promise<void> {
    await this.context?.close();
    await this.browser?.close();
    this.context = null;
    this.browser = null;
  }
}
