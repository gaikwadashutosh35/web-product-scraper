import type { CheerioAPI } from 'cheerio';
import type { SiteConfig } from '../config/schema.js';
import type { Platform } from '../types.js';
import { compilePatterns, isAllowedHost, looksLikeNonHtmlResource, matchesAny, normalizeUrl } from '../url/normalize.js';
import { cleanText } from './text.js';

export interface PageLink {
  url: string;
  text: string | null;
  rel: string | null;
  ariaLabel: string | null;
  className: string | null;
}

const NEXT_TEXT = /^(?:next|next page|older|more|load more|show more|›|»|→|>|>>)$/i;

export const PLATFORM_PRODUCT_PATTERNS: Record<Platform, string[]> = {
  shopify: ['/products/[^/?#]+(?:[?#].*)?$'],
  woocommerce: ['/product/[^/?#]+/?(?:[?#].*)?$'],
  // Magento and BigCommerce product URLs are free-form (/name.html, /name/): product pages are recognised from their
  // own signals (JSON-LD, the platform's product markup), not from the URL
  magento: [],
  bigcommerce: [],
  // Myntra product pages end in /<id>/buy
  myntra: ['/\d+/buy(?:[?#].*)?$'],
  // Flipkart's /p/itm… addresses are in its bundled config; Nykaa and Meesho pages are recognised from their own signals
  flipkart: [],
  nykaa: [],
  meesho: [],
  nykaafashion: [],
  // OpenCart 4 addresses: /<lang>/product/<path>/<keyword>, or index.php?route=product/product&product_id=…
  opencart: ['/product/[^?#]+(?:[?#].*)?$', '[?&]route=product/product(?:&|$)'],
  prestashop: [],
  hikashop: [],
  virtuemart: [],
  generic: [],
};

export const PLATFORM_LISTING_PATTERNS: Record<Platform, string[]> = {
  shopify: ['/collections(?:/|$)', '/search(?:\\?|$)', '/pages/search'],
  woocommerce: ['/product-category/', '/shop(?:/|\\?|$)', '/page/\\d+'],
  magento: ['/catalogsearch/', '[?&]p=\\d+'],
  bigcommerce: ['/search\\.php', '[?&]page=\\d+'],
  myntra: [],
  flipkart: [],
  nykaa: [],
  meesho: [],
  nykaafashion: [],
  opencart: [],
  prestashop: [],
  hikashop: [],
  virtuemart: [],
  generic: [],
};

export function extractLinks($: CheerioAPI, baseUrl: string, site: SiteConfig, allowedHosts: ReadonlyArray<string>): PageLink[] {
  const seen = new Map<string, PageLink>();
  const links: PageLink[] = [];
  const add = (href: string | undefined, el?: Parameters<CheerioAPI>[0]): void => {
    if (!href) return;
    const url = normalizeUrl(href, baseUrl, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams });
    if (!url) return;
    const $el = el ? $(el) : null;
    const rel = $el ? cleanText($el.attr('rel')) : null;
    // the head's <link rel="next"> often repeats the pager's "2" link: that address keeps the rel
    const had = seen.get(url);
    if (had) { if (rel && !had.rel?.includes(rel)) had.rel = had.rel ? `${had.rel} ${rel}` : rel; return; }
    if (!isAllowedHost(url, allowedHosts) || looksLikeNonHtmlResource(url)) return;
    const link: PageLink = {
      url,
      text: $el ? cleanText($el.text()) : null,
      rel,
      ariaLabel: $el ? cleanText($el.attr('aria-label')) : null,
      className: $el ? cleanText($el.attr('class')) : null,
    };
    seen.set(url, link);
    links.push(link);
  };
  $('a[href]').each((_, el) => add($(el).attr('href'), el));
  $('link[rel="next"]').each((_, el) => add($(el).attr('href'), el));
  return links;
}

export function productPatterns(site: SiteConfig, platform: Platform): RegExp[] {
  const configured = site.productUrlPatterns.length ? site.productUrlPatterns : PLATFORM_PRODUCT_PATTERNS[platform];
  return compilePatterns(configured);
}

export function listingPatterns(site: SiteConfig, platform: Platform): RegExp[] {
  const configured = site.listingUrlPatterns.length ? site.listingUrlPatterns : PLATFORM_LISTING_PATTERNS[platform];
  return compilePatterns(configured);
}

/**
 * Product links on a page. A configured `selectors.productLinks` is authoritative (it scopes
 * discovery to the real listing grid and keeps header / drawer / "recently viewed" cards out) as
 * long as it finds something; a page it does not fit (a search page, a landing page, a redesign)
 * falls back to the product URL patterns, minus the links in menus and drawers.
 */
export function findProductLinks($: CheerioAPI, baseUrl: string, links: PageLink[], site: SiteConfig, platform: Platform, allowedHosts: ReadonlyArray<string>): string[] {
  const out = new Set<string>();
  if (site.selectors.productLinks) {
    $(site.selectors.productLinks).each((_, el) => {
      const href = $(el).is('a') ? $(el).attr('href') : $(el).find('a[href]').first().attr('href');
      const url = href ? normalizeUrl(href, baseUrl, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams }) : null;
      if (url && isAllowedHost(url, allowedHosts)) out.add(url);
    });
    if (out.size) return [...out];
  }
  const patterns = productPatterns(site, platform);
  if (patterns.length) {
    for (const l of links) if (matchesAny(l.url, patterns)) out.add(l.url);
  }
  // Menus, drawers, headers and footers often carry a few "new launch" / "trending" product cards (deodap.in's
  // mobile menu has six on every page). When the page has product links outside them, those are the listing.
  if (out.size) {
    const inChrome = new Set<string>(), outside = new Set<string>();
    $('a[href]').each((_, el) => {
      const url = normalizeUrl($(el).attr('href') ?? '', baseUrl, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams });
      if (!url || !out.has(url)) return;
      ($(el).closest(PAGE_CHROME).length ? inChrome : outside).add(url);
    });
    if (outside.size) for (const u of inChrome) if (!outside.has(u)) out.delete(u);
  }
  return [...out];
}

/** Containers that are page furniture, not the listing: navigation, header, footer, drawers and menus. */
export const PAGE_CHROME = 'nav, header, footer, [role="navigation"], [role="dialog"], [class*="drawer"], [class*="menu-"], [class*="megamenu"], [class*="mega-menu"], [id*="menu"]:not([id*="_menu_"])';

export function findNextPageUrls($: CheerioAPI, baseUrl: string, links: PageLink[], site: SiteConfig): string[] {
  const out = new Set<string>();
  const norm = (href: string | undefined): string | null =>
    href ? normalizeUrl(href, baseUrl, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams }) : null;
  if (site.selectors.nextPage) {
    $(site.selectors.nextPage).each((_, el) => {
      const href = $(el).is('a') ? $(el).attr('href') : $(el).find('a[href]').first().attr('href');
      const u = norm(href);
      if (u) out.add(u);
    });
  }
  for (const l of links) {
    const relNext = l.rel?.split(/\s+/).includes('next');
    const textNext = (l.text && NEXT_TEXT.test(l.text)) || (l.ariaLabel && /next/i.test(l.ariaLabel));
    const classNext = l.className && /\b(?:next|pagination__next|pagination-next|page-next)\b/i.test(l.className);
    if (relNext || textNext || classNext) out.add(l.url);
  }
  return [...out];
}

/**
 * Product URLs declared by a JSON-LD `ItemList` on a listing page. This is the most precise
 * discovery source on Shopify collections: it lists exactly the collection's products and
 * excludes "recently viewed" / "featured" cards from headers and drawers.
 */
export function findJsonLdItemListUrls(nodes: Array<Record<string, unknown>>, baseUrl: string, site: SiteConfig, allowedHosts: ReadonlyArray<string>): string[] {
  const out = new Set<string>();
  for (const node of nodes) {
    const type = node['@type'];
    const types = Array.isArray(type) ? type : [type];
    if (!types.includes('ItemList')) continue;
    const items = Array.isArray(node.itemListElement) ? node.itemListElement : [];
    for (const it of items) {
      if (typeof it !== 'object' || it === null) continue;
      const entry = it as Record<string, unknown>;
      const item = typeof entry.item === 'object' && entry.item !== null ? (entry.item as Record<string, unknown>) : null;
      const href = [entry.url, item?.url, item?.['@id']].find((v): v is string => typeof v === 'string' && v.length > 0);
      if (!href) continue;
      const url = normalizeUrl(href, baseUrl, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams });
      if (url && isAllowedHost(url, allowedHosts) && !looksLikeNonHtmlResource(url)) out.add(url);
    }
  }
  return [...out];
}

export function findCrawlableLinks(links: PageLink[], site: SiteConfig, platform: Platform): string[] {
  const listing = listingPatterns(site, platform);
  const exclude = compilePatterns(site.excludeUrlPatterns);
  return links.filter((l) => !matchesAny(l.url, exclude) && (listing.length === 0 || matchesAny(l.url, listing))).map((l) => l.url);
}
