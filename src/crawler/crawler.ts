import * as cheerio from 'cheerio';
import type { ScraperConfig } from '../config/schema.js';
import type { DuplicateDetector } from '../dedupe/duplicateDetector.js';
import type { ImageDownloader } from '../download/downloader.js';
import { emptyPageKinds, type CrawlStats } from '../export/report.js';
import { StopCrawlError, type Fetcher } from '../http/fetcher.js';
import { extractLinks, findCrawlableLinks, findJsonLdItemListUrls, findNextPageUrls, findProductLinks, productPatterns } from '../parse/links.js';
import { parseProductPage } from '../parse/product.js';
import { parseSitemap, sitemapEntryMatches } from '../parse/sitemap.js';
import { extractJsonLd, extractOpenGraph, findJsonLdProducts, hasJsonLdItemList } from '../parse/structured.js';
import type { ImageRecord, ParsedProductFields, Platform, ProductRecord, SelectedImage } from '../types.js';
import { classifyPage, detectPlatform, isExcluded } from '../url/classify.js';
import { hostOf, isAllowedHost, matchesAny, normalizeUrl, productIdentityKey } from '../url/normalize.js';
import { IMAGE_ID_PREFIX, PRODUCT_ID_PREFIX, type IdGenerator } from '../util/ids.js';
import type { Logger } from '../util/logger.js';

interface QueueItem {
  url: string;
  depth: number;
  via: string | null;
}

export interface CrawlerDeps {
  fetcher: Fetcher;
  log: Logger;
  idGen: IdGenerator;
  dedupe: DuplicateDetector;
  downloader: ImageDownloader | null;
  /** Called after every N products and at the end so partial results are always on disk. */
  onCheckpoint?: (products: ProductRecord[]) => Promise<void>;
}

export interface CrawlResult {
  products: ProductRecord[];
  stats: CrawlStats;
  startedAt: Date;
  finishedAt: Date;
}

/**
 * Breadth-first crawler. Only product detail pages create product records; listing /
 * category / collection / homepage pages are used for discovery and pagination.
 * Pagination links do not consume depth so long listings are followed to the end
 * (bounded by MAX_PAGES / MAX_REQUESTS).
 */
export class Crawler {
  private queue: QueueItem[] = [];
  private queued = new Set<string>();
  private visited = new Set<string>();
  private productKeys = new Set<string>();
  private queuedProductKeys = new Set<string>();
  private products: ProductRecord[] = [];
  private stopRequested = false;
  private stats: CrawlStats = {
    pagesDiscovered: 0,
    pagesFetched: 0,
    pagesByKind: emptyPageKinds(),
    productsDiscovered: 0,
    duplicateProductsSkipped: 0,
    robotsBlocked: 0,
    stoppedReason: null,
  };
  private readonly allowedHosts: string[];
  private readonly sourceWebsite: string;
  private sinceCheckpoint = 0;

  constructor(
    private readonly config: ScraperConfig,
    private readonly deps: CrawlerDeps,
  ) {
    const seeds = [...config.site.startUrls, ...config.site.sitemapUrls];
    const hosts = config.site.allowedHosts ?? seeds.map((u) => hostOf(u)).filter((h): h is string => Boolean(h));
    this.allowedHosts = [...new Set(hosts)];
    this.sourceWebsite = (hostOf(seeds[0] ?? '') ?? config.site.name ?? 'unknown').replace(/^www\./, '');
  }

  /**
   * Append mode: seed the crawler with products from a previous run so they are neither
   * re-fetched nor re-downloaded. Ids continue after the highest existing number and images
   * already on disk take part in duplicate detection (hard-linked when seen again).
   */
  seedExisting(existing: ProductRecord[]): void {
    let maxProduct = 0;
    let maxImage = 0;
    for (const p of existing) {
      this.products.push(p);
      maxProduct = Math.max(maxProduct, Number(p.product_id.split('-').pop()) || 0);
      for (const key of [p.product_url, p.canonical_url]) {
        if (key) this.productKeys.add(productIdentityKey(key, this.config.site.productIdentityIgnoredParams));
      }
      for (const img of p.images) {
        maxImage = Math.max(maxImage, Number(img.image_id.split('-').pop()) || 0);
        if (img.status !== 'downloaded' || !img.local_file) continue;
        const known = { image_id: img.image_id, local_file: img.local_file };
        this.deps.dedupe.registerUrl(img.original_url, known);
        this.deps.dedupe.registerUrl(img.image_url, known);
        if (img.content_hash) this.deps.dedupe.registerContent(img.content_hash, known);
      }
    }
    this.queuedProductKeys = new Set(this.productKeys);
    this.deps.idGen.seed(PRODUCT_ID_PREFIX, maxProduct);
    this.deps.idGen.seed(IMAGE_ID_PREFIX, maxImage);
    this.deps.log.info({ existingProducts: existing.length, nextProductNumber: maxProduct + 1 }, 'append mode: seeded with previous run');
  }

  /**
   * Sitemap discovery: fetch each configured sitemap (following one level of sitemap index,
   * optionally filtered by `sitemapChildFilter`), and queue entries whose URL or image titles match
   * `sitemapFilter` as product pages. Sitemaps are what sites publish for crawlers, so this avoids
   * rendering JavaScript listings entirely.
   */
  private async discoverFromSitemaps(): Promise<void> {
    const site = this.config.site;
    if (site.sitemapUrls.length === 0) return;
    const { log, fetcher } = this.deps;
    const childFilter = site.sitemapChildFilter ? new RegExp(site.sitemapChildFilter, 'i') : null;
    const entryFilter = site.sitemapFilter ? new RegExp(site.sitemapFilter, 'i') : null;
    const platform: Platform = site.platform === 'auto' ? 'generic' : site.platform;
    const productRe = productPatterns(site, platform);
    const pending = [...site.sitemapUrls];
    const seen = new Set<string>();
    let fetched = 0;
    let matched = 0;
    let total = 0;
    while (pending.length > 0) {
      const url = pending.shift()!;
      if (seen.has(url)) continue;
      seen.add(url);
      if (fetched >= site.sitemapMaxChildren + site.sitemapUrls.length) break;
      const res = await fetcher.fetchPage(url, 'application/xml,text/xml;q=0.9,*/*;q=0.8');
      fetched++;
      if (res.blockedByRobots) {
        this.stats.robotsBlocked++;
        continue;
      }
      if (!res.ok) {
        log.warn({ url, status: res.status }, 'sitemap fetch failed');
        continue;
      }
      const parsed = parseSitemap(res.body.toString('utf8'));
      if (parsed.kind === 'index') {
        const children = parsed.children.filter((c) => !childFilter || childFilter.test(c));
        log.info({ url, children: children.length, ofTotal: parsed.children.length }, 'sitemap index');
        pending.push(...children);
        continue;
      }
      total += parsed.entries.length;
      let hits = 0;
      for (const entry of parsed.entries) {
        if (!sitemapEntryMatches(entry, entryFilter)) continue;
        if (productRe.length && !matchesAny(entry.loc, productRe)) continue;
        hits++;
        this.enqueue(entry.loc, 1, url, platform);
      }
      matched += hits;
      log.info({ url, entries: parsed.entries.length, matched: hits }, 'sitemap');
    }
    this.stats.sitemapUrlsMatched = matched;
    log.info({ sitemapsFetched: fetched, entriesSeen: total, matched, queued: this.queue.length }, 'sitemap discovery finished');
  }

  /** Ask the crawler to finish after the current page (e.g. on Ctrl+C). */
  stop(reason = 'user_requested'): void {
    this.stopRequested = true;
    this.stats.stoppedReason ??= reason;
  }

  async run(): Promise<CrawlResult> {
    const startedAt = new Date();
    const { log } = this.deps;
    for (const url of this.config.site.startUrls) this.enqueue(url, 0, null);

    try {
      await this.discoverFromSitemaps();
      while (this.queue.length > 0) {
        if (this.stopRequested) break;
        if (this.stats.pagesFetched >= this.config.limits.maxPages) {
          this.stats.stoppedReason = 'max_pages';
          break;
        }
        if (this.products.length >= this.config.limits.maxProducts) {
          this.stats.stoppedReason = 'max_products';
          break;
        }
        const item = this.queue.shift()!;
        if (this.visited.has(item.url)) continue;
        this.visited.add(item.url);
        await this.processPage(item);
      }
    } catch (err) {
      if (err instanceof StopCrawlError) {
        this.stats.stoppedReason = err.reason;
        log.warn({ reason: err.reason }, err.message);
      } else {
        throw err;
      }
    }
    if (!this.stats.stoppedReason && this.queue.length === 0) this.stats.stoppedReason = 'exhausted';
    try {
      await this.deps.onCheckpoint?.(this.products);
    } finally {
      // Always release the browser / sockets, even when writing outputs fails (e.g. a locked CSV).
      await this.deps.fetcher.close();
    }
    return { products: this.products, stats: this.stats, startedAt, finishedAt: new Date() };
  }

  /**
   * Add a URL to the queue. When the URL looks like a product page (per configured / platform
   * patterns) and a URL for the same product (e.g. another `?variant=`) is already queued, it is
   * skipped so each product is fetched once.
   */
  private enqueue(raw: string, depth: number, via: string | null, platform: Platform | null = null): void {
    const url = normalizeUrl(raw, undefined, { extraTrackingParams: this.config.site.extraTrackingParams, keepParams: this.config.site.keepParams });
    if (!url || this.queued.has(url) || !isAllowedHost(url, this.allowedHosts) || isExcluded(url, this.config.site)) return;
    if (platform && matchesAny(url, productPatterns(this.config.site, platform))) {
      const key = productIdentityKey(url, this.config.site.productIdentityIgnoredParams);
      if (this.queuedProductKeys.has(key)) {
        this.stats.duplicateProductsSkipped++;
        return;
      }
      this.queuedProductKeys.add(key);
    }
    this.queued.add(url);
    this.queue.push({ url, depth, via });
    this.stats.pagesDiscovered++;
  }

  private async processPage(item: QueueItem): Promise<void> {
    const { log, fetcher } = this.deps;
    const site = this.config.site;
    const looksLikeProduct = (platform: Platform): boolean => matchesAny(item.url, productPatterns(site, platform));

    let res;
    try {
      res = await fetcher.fetchPage(item.url);
    } catch (err) {
      if (err instanceof StopCrawlError) throw err;
      log.warn({ url: item.url, err: (err as Error).message }, 'page fetch failed');
      if (looksLikeProduct(site.platform === 'auto' ? 'generic' : site.platform)) this.recordFailedProduct(item.url, 'generic', (err as Error).message);
      return;
    }
    if (res.blockedByRobots) {
      this.stats.robotsBlocked++;
      return;
    }
    this.stats.pagesFetched++;
    if (!res.ok) {
      log.warn({ url: item.url, status: res.status }, 'page returned error status');
      if (looksLikeProduct(site.platform === 'auto' ? 'shopify' : site.platform) || looksLikeProduct('woocommerce')) {
        this.recordFailedProduct(item.url, 'generic', `HTTP ${res.status}`);
      }
      return;
    }
    const contentType = res.contentType ?? '';
    if (contentType && !/html|xml|text\/plain/i.test(contentType)) {
      log.debug({ url: item.url, contentType }, 'skipping non-HTML response');
      return;
    }

    const html = res.body.toString('utf8');
    if (looksLikeBotChallenge(html)) {
      // Anti-bot interstitial (e.g. Cloudflare "Just a moment"). Never attempt to solve or bypass it.
      throw new StopCrawlError('bot_challenge', `Anti-bot challenge page served for ${item.url}; stopping. Increase politeness.requestDelayMs and retry later.`);
    }
    const $ = cheerio.load(html);
    const platform = detectPlatform(html, $, site.platform);
    const links = extractLinks($, res.finalUrl, site, this.allowedHosts);
    const jsonLd = extractJsonLd($);
    const productLinks = [...new Set([...findJsonLdItemListUrls(jsonLd, res.finalUrl, site, this.allowedHosts), ...findProductLinks($, res.finalUrl, links, site, platform, this.allowedHosts)])];
    const og = extractOpenGraph($);
    const kind = classifyPage({
      url: res.finalUrl,
      site,
      platform,
      ogType: og.type,
      jsonLdProductCount: findJsonLdProducts(jsonLd).length,
      jsonLdHasItemList: hasJsonLdItemList(jsonLd),
      productLinkCount: productLinks.length,
    });
    this.stats.pagesByKind[kind]++;
    log.info({ url: item.url, kind, platform, depth: item.depth, productLinks: productLinks.length }, 'page');

    if (kind === 'product') {
      await this.handleProductPage(item, res.finalUrl, html, $, platform);
      // Related products on a detail page are still worth discovering.
      if (item.depth < this.config.limits.maxDepth) for (const u of productLinks) this.enqueue(u, item.depth + 1, item.url, platform);
      return;
    }

    for (const u of productLinks) this.enqueue(u, item.depth + 1, item.url, platform);
    // Pagination keeps the same depth so long listings are followed to the end.
    for (const u of findNextPageUrls($, res.finalUrl, links, site)) this.enqueue(u, item.depth, item.url);
    if (item.depth < this.config.limits.maxDepth) {
      for (const u of findCrawlableLinks(links, site, platform)) this.enqueue(u, item.depth + 1, item.url);
    }
  }

  private async handleProductPage(item: QueueItem, finalUrl: string, html: string, $: cheerio.CheerioAPI, platform: Platform): Promise<void> {
    const { log } = this.deps;
    const site = this.config.site;
    const identity = productIdentityKey(finalUrl, site.productIdentityIgnoredParams);
    if (this.productKeys.has(identity)) {
      this.stats.duplicateProductsSkipped++;
      return;
    }
    this.productKeys.add(identity);
    this.stats.productsDiscovered++;
    if (this.products.length >= this.config.limits.maxProducts) return;

    const scrapedAt = new Date().toISOString();
    const productId = this.deps.idGen.next(PRODUCT_ID_PREFIX);
    let record: ProductRecord;
    try {
      const parsed = await parseProductPage({ url: finalUrl, html, $, config: this.config, platform, fetcher: this.deps.fetcher, log });
      if (parsed.fields.canonical_url) {
        const canonicalKey = productIdentityKey(parsed.fields.canonical_url, site.productIdentityIgnoredParams);
        if (canonicalKey !== identity && this.productKeys.has(canonicalKey)) {
          this.stats.duplicateProductsSkipped++;
          this.stats.productsDiscovered--;
          return;
        }
        this.productKeys.add(canonicalKey);
      }
      record = this.buildRecord(productId, item.url, parsed.fields, parsed.images, platform, scrapedAt);
      log.info({ product: productId, name: record.name, images: record.image_count, sources: parsed.sources }, 'product parsed');
    } catch (err) {
      if (err instanceof StopCrawlError) throw err;
      record = this.failedRecord(productId, item.url, platform, scrapedAt, `parse error: ${(err as Error).message}`);
      log.error({ product: productId, url: item.url, err: (err as Error).message }, 'product parse failed');
      this.products.push(record);
      return;
    }

    if (this.deps.downloader && this.config.images.download) {
      record.status = 'processing';
      await this.deps.downloader.downloadForProduct(record);
    } else {
      for (const img of record.images) img.status = 'skipped';
    }
    finaliseStatus(record, this.config.images.download);
    this.products.push(record);
    this.sinceCheckpoint++;
    if (this.deps.onCheckpoint && this.sinceCheckpoint >= this.config.output.checkpointEvery) {
      this.sinceCheckpoint = 0;
      await this.deps.onCheckpoint(this.products);
    }
  }

  private buildRecord(productId: string, url: string, fields: ParsedProductFields, images: SelectedImage[], platform: Platform, scrapedAt: string): ProductRecord {
    const imageRecords: ImageRecord[] = images.map((img, idx) => ({
      image_id: this.deps.idGen.next(IMAGE_ID_PREFIX),
      product_id: productId,
      image_url: img.url,
      original_url: img.original_url,
      image_type: img.image_type,
      position: idx + 1,
      alt_text: img.alt,
      source: img.source,
      width_hint: img.width,
      upgrade_candidate: img.upgrade_candidate,
      scraped_at: scrapedAt,
      local_file: null,
      content_hash: null,
      duplicate_of: null,
      status: 'pending',
      error: null,
    }));
    return {
      product_id: productId,
      sku: fields.sku,
      external_id: fields.external_id,
      handle: fields.handle,
      name: fields.name,
      category: fields.category,
      brand: fields.brand,
      price: fields.price,
      mrp: fields.mrp,
      currency: fields.currency,
      description: fields.description,
      product_url: url,
      canonical_url: fields.canonical_url,
      image_count: imageRecords.length,
      main_image_url: imageRecords[0]?.image_url ?? null,
      images: imageRecords,
      source_website: this.sourceWebsite,
      platform,
      scraped_at: scrapedAt,
      status: 'discovered',
      error: null,
      retry_count: 0,
    };
  }

  private failedRecord(productId: string, url: string, platform: Platform, scrapedAt: string, error: string): ProductRecord {
    return {
      product_id: productId,
      sku: null,
      external_id: null,
      handle: null,
      name: null,
      category: null,
      brand: null,
      price: null,
      mrp: null,
      currency: null,
      description: null,
      product_url: url,
      canonical_url: null,
      image_count: 0,
      main_image_url: null,
      images: [],
      source_website: this.sourceWebsite,
      platform,
      scraped_at: scrapedAt,
      status: 'failed',
      error,
      retry_count: 0,
    };
  }

  private recordFailedProduct(url: string, platform: Platform, error: string): void {
    const identity = productIdentityKey(url, this.config.site.productIdentityIgnoredParams);
    if (this.productKeys.has(identity)) return;
    this.productKeys.add(identity);
    this.stats.productsDiscovered++;
    this.products.push(this.failedRecord(this.deps.idGen.next(PRODUCT_ID_PREFIX), url, platform, new Date().toISOString(), error));
  }
}

/** Detect anti-bot interstitials so the crawler stops instead of recording garbage or hammering the site. */
export function looksLikeBotChallenge(html: string): boolean {
  const head = html.slice(0, 20_000);
  return (
    /<title>\s*(?:just a moment|attention required|access denied|please wait|security check|verify you are human)/i.test(head) ||
    /cf-challenge|cf_chl_opt|challenge-platform|__cf_chl|turnstile|captcha-delivery|px-captcha|distil_r_captcha/i.test(head)
  );
}

/** Status rules from the specification: info + all images ok → completed; info but an image failed → partial. */
export function finaliseStatus(record: ProductRecord, downloadsEnabled: boolean): void {
  const hasInfo = Boolean(record.name || record.sku || record.images.length);
  if (!hasInfo) {
    record.status = 'failed';
    record.error = record.error ?? 'no product information found on page';
    return;
  }
  if (record.images.length === 0) {
    record.status = 'partial';
    record.error = 'no product images found';
    return;
  }
  if (!downloadsEnabled) {
    record.status = 'completed';
    return;
  }
  const failed = record.images.filter((i) => i.status === 'failed' || i.status === 'skipped');
  if (failed.length === 0) {
    record.status = 'completed';
  } else if (failed.length === record.images.length) {
    record.status = 'partial';
    record.error = `all ${failed.length} image downloads failed`;
  } else {
    record.status = 'partial';
    record.error = `${failed.length} of ${record.images.length} image downloads failed`;
  }
}
