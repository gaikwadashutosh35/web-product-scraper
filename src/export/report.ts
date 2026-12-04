import type { PageKind, ProductRecord, ScrapeReport } from '../types.js';
import type { ScraperConfig } from '../config/schema.js';
import { writeJson } from '../util/fs.js';

export interface CrawlStats {
  pagesDiscovered: number;
  pagesFetched: number;
  pagesByKind: Record<PageKind, number>;
  productsDiscovered: number;
  duplicateProductsSkipped: number;
  robotsBlocked: number;
  stoppedReason: string | null;
  /** Product URLs queued from sitemaps (0 when sitemap discovery is not configured). */
  sitemapUrlsMatched?: number;
}

export interface FetchStats {
  requests: number;
  retries: number;
  statusCounts: Record<string, number>;
}

export function emptyPageKinds(): Record<PageKind, number> {
  return { homepage: 0, category: 0, collection: 0, listing: 0, product: 0, other: 0 };
}

export function buildReport(
  config: ScraperConfig,
  sourceWebsite: string,
  products: ReadonlyArray<ProductRecord>,
  crawl: CrawlStats,
  fetch: FetchStats,
  duplicateImages: number,
  startedAt: Date,
  finishedAt: Date,
): ScrapeReport {
  const images = products.flatMap((p) => p.images);
  return {
    source_website: sourceWebsite,
    started_at: startedAt.toISOString(),
    finished_at: finishedAt.toISOString(),
    total_execution_ms: finishedAt.getTime() - startedAt.getTime(),
    pages_discovered: crawl.pagesDiscovered,
    pages_fetched: crawl.pagesFetched,
    pages_by_kind: crawl.pagesByKind,
    products_discovered: crawl.productsDiscovered,
    products_scraped: products.filter((p) => p.status === 'completed').length,
    products_partial: products.filter((p) => p.status === 'partial').length,
    products_failed: products.filter((p) => p.status === 'failed').length,
    duplicate_products_skipped: crawl.duplicateProductsSkipped,
    images_discovered: images.length,
    images_downloaded: images.filter((i) => i.status === 'downloaded').length,
    duplicate_images: duplicateImages,
    failed_image_downloads: images.filter((i) => i.status === 'failed').length,
    requests: fetch.requests,
    retries: fetch.retries,
    status_counts: fetch.statusCounts,
    robots_blocked: crawl.robotsBlocked,
    stopped_reason: crawl.stoppedReason,
    limits: {
      max_products: config.limits.maxProducts,
      max_pages: config.limits.maxPages,
      max_depth: config.limits.maxDepth,
      max_requests: config.limits.maxRequests,
    },
  };
}

export async function exportReport(report: ScrapeReport, file: string): Promise<void> {
  await writeJson(file, report);
}
