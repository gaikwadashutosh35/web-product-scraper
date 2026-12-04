import * as cheerio from 'cheerio';
import type { ScraperConfig } from '../config/schema.js';
import { scraperConfigSchema } from '../config/schema.js';
import type { Fetcher } from '../http/fetcher.js';
import { collectHtmlImages } from '../parse/html.js';
import { selectProductImages } from '../parse/images.js';
import { extractLinks, findNextPageUrls, findProductLinks } from '../parse/links.js';
import { extractEmbeddedShopifyProduct, shopifyProductJsonUrl } from '../parse/shopify.js';
import { extractCanonical, extractJsonLd, extractOpenGraph, findJsonLdProducts, hasJsonLdItemList, jsonLdProductInfo } from '../parse/structured.js';
import type { PageKind, Platform } from '../types.js';
import { classifyPage, detectPlatform } from '../url/classify.js';
import { hostOf } from '../url/normalize.js';
import type { Logger } from '../util/logger.js';

/**
 * `jewellery-scraper inspect <url>` — the mandatory "look before you scrape" step.
 * Reports where product data and images live on a page so selectors are derived from
 * evidence rather than guessed. Fetches only the given page (one request).
 */

export interface InspectionReport {
  url: string;
  final_url: string;
  status: number;
  platform: Platform;
  page_kind: PageKind;
  canonical: string | null;
  title: string | null;
  json_ld_types: string[];
  json_ld_products: Array<{ name: string | null; sku: string | null; price: number | null; currency: string | null; images: number }>;
  open_graph: { type: string | null; images: string[]; price: number | null; currency: string | null };
  shopify: { embedded_product_json: boolean; product_json_url: string | null } | null;
  image_attributes: Record<string, number>;
  images_found: number;
  image_samples: Array<{ url: string; source: string; width: number | null; type: string; upgrade: string | null }>;
  gallery_containers: string[];
  product_links: string[];
  product_link_path_prefixes: Array<{ prefix: string; count: number }>;
  next_page_links: string[];
  pagination_hint: string | null;
  script_json_blocks: number;
  suggested_config: Record<string, unknown>;
  notes: string[];
}

export async function inspectUrl(url: string, fetcher: Fetcher, log: Logger, baseConfig?: ScraperConfig): Promise<InspectionReport> {
  const config = baseConfig ?? scraperConfigSchema.parse({ site: { startUrls: [url] } });
  const res = await fetcher.fetchPage(url);
  if (res.blockedByRobots) throw new Error(`robots.txt disallows fetching ${url}; inspection aborted`);
  const html = res.body.toString('utf8');
  const $ = cheerio.load(html);
  const platform = detectPlatform(html, $, config.site.platform);
  const host = hostOf(res.finalUrl) ?? hostOf(url) ?? '';
  const links = extractLinks($, res.finalUrl, config.site, [host]);
  const productLinks = findProductLinks($, res.finalUrl, links, config.site, platform, [host]);
  const jsonLd = extractJsonLd($);
  const ldProducts = findJsonLdProducts(jsonLd).map(jsonLdProductInfo);
  const og = extractOpenGraph($);
  const kind = classifyPage({
    url: res.finalUrl,
    site: config.site,
    platform,
    ogType: og.type,
    jsonLdProductCount: ldProducts.length,
    jsonLdHasItemList: hasJsonLdItemList(jsonLd),
    productLinkCount: productLinks.length,
  });

  const attrCounts: Record<string, number> = {};
  for (const attr of ['src', 'srcset', 'data-src', 'data-srcset', 'data-lazy-src', 'data-original', 'data-zoom-image', 'data-large_image']) {
    const n = $(`img[${attr}]`).length;
    if (n) attrCounts[attr] = n;
  }
  const candidates = collectHtmlImages($, res.finalUrl);
  const shopify = platform === 'shopify' ? extractEmbeddedShopifyProduct($, html) : null;
  if (shopify) for (const img of shopify.images) candidates.push({ url: img.url, alt: img.alt, source: 'shopify-json', width: img.width, order: -1000 + img.position, gallery: true });
  for (const p of ldProducts) for (const img of p.images) candidates.push({ url: img.url, alt: img.alt, source: 'json-ld', width: img.width, order: -500, gallery: true });
  for (const img of og.images) candidates.push({ url: img, alt: null, source: 'og:image', width: null, order: -100, gallery: true });
  const selected = selectProductImages(candidates, { platform, maxImages: 12, upgradeThumbnails: true });

  const galleryContainers = new Set<string>();
  $('[class*="gallery" i], [class*="product__media" i], [class*="product-media" i], [class*="slider" i], [class*="carousel" i], [class*="thumbnail" i], [class*="product-image" i], [class*="product__image" i]').each((_, el) => {
    if (galleryContainers.size >= 12) return;
    const cls = ($(el).attr('class') ?? '').split(/\s+/).filter(Boolean).slice(0, 3);
    if (cls.length && $(el).find('img').length) galleryContainers.add(`${(el as { tagName?: string }).tagName ?? 'div'}.${cls.join('.')}`);
  });

  const prefixCounts = new Map<string, number>();
  for (const l of links) {
    try {
      const segs = new URL(l.url).pathname.split('/').filter(Boolean);
      if (segs.length >= 2) {
        const prefix = `/${segs.slice(0, -1).join('/')}/`;
        prefixCounts.set(prefix, (prefixCounts.get(prefix) ?? 0) + 1);
      }
    } catch {
      /* ignore */
    }
  }
  const prefixes = [...prefixCounts.entries()]
    .map(([prefix, count]) => ({ prefix, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const nextLinks = findNextPageUrls($, res.finalUrl, links, config.site);
  let paginationHint: string | null = null;
  if (nextLinks.length) paginationHint = `next-page link(s) found: ${nextLinks.join(', ')}`;
  else if (/[?&](?:page|p)=\d+/.test(links.map((l) => l.url).join(' '))) paginationHint = 'links with ?page=N found; pagination is query based';
  else if ($('[class*="load-more" i], [class*="loadmore" i], button[data-load-more]').length) paginationHint = 'a "load more" button exists; use render.mode=browser with render.loadMoreSelector';
  else if ($('[class*="infinite" i], [data-infinite-scroll]').length) paginationHint = 'infinite scroll markup detected; use render.mode=browser with render.scrollRounds';
  else if (kind === 'product') paginationHint = 'n/a (product page)';
  else paginationHint = 'no pagination markup detected in raw HTML; if the listing is JS-rendered, re-run with --render';

  const notes: string[] = [];
  if (platform === 'shopify') notes.push('Shopify detected: /products/<handle>.json and embedded product JSON expose original full-size image URLs (cdn.shopify.com, no _WxH suffix).');
  if (platform === 'woocommerce') notes.push('WooCommerce detected: full-size images are in .woocommerce-product-gallery__image a[href] and img[data-large_image].');
  if (ldProducts.length === 1) notes.push('JSON-LD Product present: name / sku / price / images can be read without CSS selectors.');
  if (ldProducts.length > 1) notes.push(`JSON-LD lists ${ldProducts.length} products: this looks like a listing page.`);
  if (kind !== 'product' && productLinks.length === 0) notes.push('No product links recognised: set site.productUrlPatterns or selectors.productLinks after inspecting the HTML, or the page may be JS-rendered (try --render).');
  if (Object.keys(attrCounts).some((a) => a.startsWith('data-'))) notes.push('Lazy-loading attributes present; the crawler reads them, but the Chrome extension needs the image selector to target the loaded <img>.');

  const suggested: Record<string, unknown> = {
    site: {
      name: host.replace(/^www\./, ''),
      startUrls: [url],
      platform,
      productUrlPatterns: platform === 'shopify' ? ['/products/[^/?#]+'] : platform === 'woocommerce' ? ['/product/[^/?#]+/?$'] : prefixes[0] ? [escapeRegex(prefixes[0].prefix) + '[^/?#]+'] : [],
      listingUrlPatterns: platform === 'shopify' ? ['/collections(?:/|$)', '/search', '/pages/search'] : platform === 'woocommerce' ? ['/product-category/', '/shop', '/page/\\d+'] : [],
      selectors: {
        productLinks: platform === 'shopify' ? 'a[href*="/products/"]' : platform === 'woocommerce' ? 'a.woocommerce-LoopProduct-link, a[href*="/product/"]' : TODO,
        nextPage: nextLinks.length ? 'a[rel="next"], link[rel="next"]' : TODO,
        name: $('h1').length ? 'h1' : TODO,
        price: $('[itemprop="price"]').length ? '[itemprop="price"]' : $('.price').length ? '.price' : TODO,
        sku: $('[itemprop="sku"]').length ? '[itemprop="sku"]' : $('.sku').length ? '.sku' : TODO,
        description: $('[itemprop="description"]').length ? '[itemprop="description"]' : TODO,
        gallery: galleryContainers.size ? [...galleryContainers][0] : TODO,
      },
    },
  };

  return {
    url,
    final_url: res.finalUrl,
    status: res.status,
    platform,
    page_kind: kind,
    canonical: extractCanonical($, res.finalUrl),
    title: $('title').first().text().trim() || null,
    json_ld_types: [...new Set(jsonLd.flatMap((n) => (Array.isArray(n['@type']) ? (n['@type'] as string[]) : typeof n['@type'] === 'string' ? [n['@type'] as string] : [])))],
    json_ld_products: ldProducts.map((p) => ({ name: p.name, sku: p.sku, price: p.price, currency: p.currency, images: p.images.length })),
    open_graph: { type: og.type, images: og.images, price: og.priceAmount, currency: og.priceCurrency },
    shopify: platform === 'shopify' ? { embedded_product_json: Boolean(shopify && shopify.images.length), product_json_url: shopifyProductJsonUrl(res.finalUrl) } : null,
    image_attributes: attrCounts,
    images_found: candidates.length,
    image_samples: selected.map((i) => ({ url: i.url, source: i.source, width: i.width, type: i.image_type, upgrade: i.upgrade_candidate })),
    gallery_containers: [...galleryContainers],
    product_links: productLinks.slice(0, 25),
    product_link_path_prefixes: prefixes,
    next_page_links: nextLinks,
    pagination_hint: paginationHint,
    script_json_blocks: $('script[type="application/json"]').length,
    suggested_config: suggested,
    notes,
  };
}

const TODO = 'TODO_INSPECT_SITE';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function formatInspection(r: InspectionReport): string {
  const lines: string[] = [];
  lines.push(`URL            : ${r.url}`);
  if (r.final_url !== r.url) lines.push(`Final URL      : ${r.final_url}`);
  lines.push(`HTTP status    : ${r.status}`);
  lines.push(`Platform       : ${r.platform}`);
  lines.push(`Page kind      : ${r.page_kind}`);
  lines.push(`Title          : ${r.title ?? '-'}`);
  lines.push(`Canonical      : ${r.canonical ?? '-'}`);
  lines.push(`JSON-LD types  : ${r.json_ld_types.join(', ') || '-'}`);
  for (const p of r.json_ld_products) lines.push(`  product      : ${p.name ?? '-'} | sku=${p.sku ?? '-'} | ${p.price ?? '-'} ${p.currency ?? ''} | ${p.images} image(s)`);
  lines.push(`OpenGraph      : type=${r.open_graph.type ?? '-'} images=${r.open_graph.images.length} price=${r.open_graph.price ?? '-'} ${r.open_graph.currency ?? ''}`);
  if (r.shopify) lines.push(`Shopify        : embedded product JSON=${r.shopify.embedded_product_json} | ${r.shopify.product_json_url ?? '-'}`);
  lines.push(`Image attrs    : ${Object.entries(r.image_attributes).map(([k, v]) => `${k}=${v}`).join(' ') || '-'}`);
  lines.push(`Images         : ${r.images_found} candidate(s), best per physical image:`);
  for (const s of r.image_samples) lines.push(`  [${s.type}] (${s.source}${s.width ? `, ~${s.width}px` : ''}) ${s.url}${s.upgrade ? `\n      ↑ upgrade candidate: ${s.upgrade}` : ''}`);
  lines.push(`Gallery blocks : ${r.gallery_containers.join(' | ') || '-'}`);
  lines.push(`Product links  : ${r.product_links.length}${r.product_links.length ? '\n  ' + r.product_links.slice(0, 8).join('\n  ') : ''}`);
  lines.push(`Link prefixes  : ${r.product_link_path_prefixes.map((p) => `${p.prefix} (${p.count})`).join(', ') || '-'}`);
  lines.push(`Pagination     : ${r.pagination_hint ?? '-'}`);
  lines.push(`JSON <script>  : ${r.script_json_blocks}`);
  if (r.notes.length) {
    lines.push('Notes:');
    for (const n of r.notes) lines.push(`  - ${n}`);
  }
  lines.push('Suggested config (verify every TODO by inspecting the HTML):');
  lines.push(JSON.stringify(r.suggested_config, null, 2));
  return lines.join('\n');
}
