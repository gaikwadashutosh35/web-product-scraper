import path from 'node:path';
import type { ScraperConfig } from './config/schema.js';
import { websiteName } from './config/load.js';
import { DuplicateDetector } from './dedupe/duplicateDetector.js';
import { ImageDownloader } from './download/downloader.js';
import { BrowserFetcher } from './http/browserFetcher.js';
import { HttpFetcher, type Fetcher } from './http/fetcher.js';
import { exportProductsCsv } from './export/csv.js';
import { exportImagesJson, exportProductsJson } from './export/json.js';
import type { ProductRecord } from './types.js';
import { compilePatterns, matchesAny, normalizeUrl } from './url/normalize.js';
import { IdGenerator } from './util/ids.js';
import type { Logger } from './util/logger.js';

export interface Runtime {
  config: ScraperConfig;
  siteName: string;
  siteDir: string;
  fetcher: Fetcher;
  http: HttpFetcher;
  dedupe: DuplicateDetector;
  downloader: ImageDownloader | null;
  idGen: IdGenerator;
  log: Logger;
  writeOutputs(products: ProductRecord[]): Promise<void>;
}

/** Wire the concrete implementations from configuration; everything else depends on interfaces. */
export function createRuntime(config: ScraperConfig, log: Logger): Runtime {
  const http = new HttpFetcher({
    userAgent: config.politeness.userAgent,
    timeoutMs: config.politeness.timeoutMs,
    requestDelayMs: config.politeness.requestDelayMs,
    jitterMs: config.politeness.jitterMs,
    concurrency: config.politeness.concurrency,
    maxRequests: config.limits.maxRequests,
    respectRobots: config.politeness.respectRobots,
    retry: config.retry,
    log,
  });
  const startKeys = new Set(config.site.startUrls.map((u) => normalizeUrl(u) ?? u));
  const listing = compilePatterns(config.site.listingUrlPatterns);
  const shouldRender = (url: string): boolean => config.render.scope === 'all' || startKeys.has(url) || matchesAny(url, listing);
  const fetcher: Fetcher =
    config.render.mode === 'browser'
      ? new BrowserFetcher(
          http,
          {
            waitMs: config.render.waitMs,
            scrollRounds: config.render.scrollRounds,
            loadMoreSelector: config.render.loadMoreSelector,
            loadMoreMaxClicks: config.render.loadMoreMaxClicks,
            waitForSelector: config.render.waitForSelector,
            userAgent: config.politeness.userAgent,
            timeoutMs: config.politeness.timeoutMs,
            shouldRender,
          },
          log,
        )
      : http;
  const siteName = websiteName(config);
  const siteDir = path.resolve(config.output.dir, siteName);
  const dedupe = new DuplicateDetector();
  const downloader = config.images.download ? new ImageDownloader({ fetcher, dedupe, siteDir, minBytes: config.images.minBytes, log }) : null;
  return {
    config,
    siteName,
    siteDir,
    fetcher,
    http,
    dedupe,
    downloader,
    idGen: new IdGenerator(),
    log,
    async writeOutputs(products) {
      const written = await Promise.all([
        exportProductsJson(products, path.join(siteDir, 'products.json')),
        exportProductsCsv(products, path.join(siteDir, 'products.csv')),
        exportImagesJson(products, path.join(siteDir, 'images.json')),
      ]);
      for (const file of written) {
        if (file.endsWith('.new')) log.warn({ file }, 'target file is locked by another program (close it, e.g. Excel); wrote a .new copy instead');
      }
    },
  };
}
