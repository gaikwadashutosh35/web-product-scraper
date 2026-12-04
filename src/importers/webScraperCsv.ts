import { readFile } from 'node:fs/promises';
import type { ScraperConfig } from '../config/schema.js';
import { selectProductImages } from '../parse/images.js';
import { parsePrice, cleanText } from '../parse/text.js';
import type { ImageCandidate, ImageRecord, Platform, ProductRecord } from '../types.js';
import { hostOf, normalizeUrl, productIdentityKey } from '../url/normalize.js';
import { isShopifyCdn } from '../images/resolution.js';
import { parseCsv } from '../util/csv.js';
import { IMAGE_ID_PREFIX, PRODUCT_ID_PREFIX, type IdGenerator } from '../util/ids.js';

/**
 * Converts a CSV exported by the Web Scraper Chrome extension into the scraper's clean
 * product format. The extension flattens data into loosely named columns (`image`, `image2`,
 * `image_1`, `price_1`, …); this importer groups rows by product URL, merges the image columns,
 * collapses size variants and produces the same products.json / products.csv as a crawl.
 */

export interface ColumnMapping {
  url: string[];
  name: string[];
  sku: string[];
  price: string[];
  currency: string[];
  description: string[];
  category: string[];
  /** Regex matched against column names to find image URL columns. */
  imageColumnPattern: string;
}

export const DEFAULT_COLUMN_MAPPING: ColumnMapping = {
  url: ['item_page_link', 'product_url', 'product-link', 'product_link', 'url', 'link', 'web-scraper-start-url'],
  name: ['product_name', 'title', 'name', 'name_1', 'data'],
  sku: ['sku', 'product_sku', 'dsin'],
  price: ['product_price', 'price', 'price_1', 'sale_price'],
  currency: ['currency'],
  description: ['product_description', 'description'],
  category: ['product_category', 'category', 'breadcrumbs', 'collection'],
  imageColumnPattern: '^(?:product_)?image(?:s)?[_-]?\\d*$',
};

export function parseMappingOverrides(spec: string | undefined): Partial<ColumnMapping> {
  if (!spec) return {};
  const out: Partial<ColumnMapping> = {};
  for (const pair of spec.split(',')) {
    const [key, value] = pair.split('=').map((s) => s.trim());
    if (!key || !value) continue;
    if (key === 'imageColumnPattern') out.imageColumnPattern = value;
    else if (key in DEFAULT_COLUMN_MAPPING) (out as Record<string, string[]>)[key] = value.split('|').map((v) => v.trim());
  }
  return out;
}

function pick(row: Record<string, string>, columns: string[]): string | null {
  for (const c of columns) {
    const v = cleanText(row[c]);
    if (v) return v;
  }
  return null;
}

export interface ImportResult {
  products: ProductRecord[];
  rows: number;
  skippedRows: number;
}

export async function importWebScraperCsv(file: string, config: ScraperConfig, idGen: IdGenerator, mappingOverrides: Partial<ColumnMapping> = {}): Promise<ImportResult> {
  const mapping: ColumnMapping = { ...DEFAULT_COLUMN_MAPPING, ...mappingOverrides };
  const rows = parseCsv(await readFile(file, 'utf8'));
  const imagePattern = new RegExp(mapping.imageColumnPattern, 'i');
  const headers = rows[0] ? Object.keys(rows[0]) : [];
  const imageColumns = headers.filter((h) => imagePattern.test(h));

  const byKey = new Map<string, { url: string; rows: Record<string, string>[] }>();
  let skipped = 0;
  for (const row of rows) {
    const rawUrl = pick(row, mapping.url);
    const url = rawUrl ? normalizeUrl(rawUrl, undefined, { extraTrackingParams: config.site.extraTrackingParams, keepParams: config.site.keepParams }) : null;
    if (!url) {
      skipped++;
      continue;
    }
    const key = productIdentityKey(url, config.site.productIdentityIgnoredParams);
    const group = byKey.get(key);
    if (group) group.rows.push(row);
    else byKey.set(key, { url, rows: [row] });
  }

  const sourceWebsite = (hostOf(config.site.startUrls[0]!) ?? 'unknown').replace(/^www\./, '');
  const products: ProductRecord[] = [];
  for (const { url, rows: group } of byKey.values()) {
    const scrapedAt = new Date().toISOString();
    const productId = idGen.next(PRODUCT_ID_PREFIX);
    const merged = (cols: string[]): string | null => {
      for (const r of group) {
        const v = pick(r, cols);
        if (v) return v;
      }
      return null;
    };
    const candidates: ImageCandidate[] = [];
    let order = 0;
    for (const r of group) {
      for (const col of imageColumns) {
        const value = r[col];
        if (!value) continue;
        for (const piece of value.split(/[\s,;|]+/)) {
          const u = piece.trim();
          if (!/^https?:\/\//i.test(u)) continue;
          candidates.push({ url: u, alt: null, source: 'selector', width: null, order: order++, gallery: true });
        }
      }
    }
    const platform: Platform = config.site.platform !== 'auto' ? config.site.platform : candidates.some((c) => isShopifyCdn(c.url)) ? 'shopify' : 'generic';
    const images = selectProductImages(candidates, { platform, maxImages: config.limits.maxImagesPerProduct, upgradeThumbnails: config.images.upgradeThumbnails });
    const priceParsed = parsePrice(merged(mapping.price));
    const imageRecords: ImageRecord[] = images.map((img, idx) => ({
      image_id: idGen.next(IMAGE_ID_PREFIX),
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
    products.push({
      product_id: productId,
      sku: merged(mapping.sku),
      external_id: null,
      handle: handleFromUrl(url),
      name: merged(mapping.name),
      category: merged(mapping.category),
      brand: null,
      price: priceParsed.price,
      mrp: null,
      currency: merged(mapping.currency) ?? priceParsed.currency,
      description: merged(mapping.description),
      product_url: url,
      canonical_url: null,
      image_count: imageRecords.length,
      main_image_url: imageRecords[0]?.image_url ?? null,
      images: imageRecords,
      source_website: sourceWebsite,
      platform,
      scraped_at: scrapedAt,
      status: 'discovered',
      error: null,
      retry_count: 0,
    });
  }
  return { products, rows: rows.length, skippedRows: skipped };
}

function handleFromUrl(url: string): string | null {
  try {
    const segs = new URL(url).pathname.split('/').filter(Boolean);
    return segs.length ? decodeURIComponent(segs[segs.length - 1]!) : null;
  } catch {
    return null;
  }
}
