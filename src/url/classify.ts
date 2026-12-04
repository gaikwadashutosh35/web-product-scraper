import type { CheerioAPI } from 'cheerio';
import type { SiteConfig } from '../config/schema.js';
import type { PageKind, Platform } from '../types.js';
import { detectAdapter } from '../parse/adapters/index.js';
import { listingPatterns, productPatterns } from '../parse/links.js';
import { compilePatterns, matchesAny } from './normalize.js';

/** The platform behind a page: a forced config value, else the first adapter whose markers are present, else generic. */
export function detectPlatform(html: string, $: CheerioAPI, forced: SiteConfig['platform']): Platform {
  if (forced !== 'auto') return forced;
  return detectAdapter(html, $)?.id ?? 'generic';
}

export interface ClassifyInput {
  url: string;
  site: SiteConfig;
  platform: Platform;
  ogType: string | null;
  jsonLdProductCount: number;
  jsonLdHasItemList: boolean;
  productLinkCount: number;
}

/**
 * Decide what kind of page this is. Product records are only created for `product` pages.
 * URL patterns (configured or platform defaults) are the strongest signal, then structured data.
 */
export function classifyPage(input: ClassifyInput): PageKind {
  const { url, site, platform } = input;
  let pathname = '/';
  try {
    pathname = new URL(url).pathname;
  } catch {
    /* keep default */
  }

  // a URL the config declares as a listing is never a product page, whatever the page embeds
  const listing = listingPatterns(site, platform);
  if (site.listingUrlPatterns.length && matchesAny(url, listing)) return kindForListingPath(pathname, url);

  if (matchesAny(url, productPatterns(site, platform))) return 'product';
  if (listing.length && matchesAny(url, listing)) return kindForListingPath(pathname, url);

  if (input.ogType && /^product/i.test(input.ogType) && !input.jsonLdHasItemList) return 'product';
  // a JSON-LD Product only counts at the top level; Products nested in an ItemList are a listing's cards
  if (input.jsonLdProductCount === 1 && !input.jsonLdHasItemList && input.productLinkCount < 3) return 'product';

  if (pathname === '/' || pathname === '') return 'homepage';
  if (/\/(?:collections?|category|categories|product-category|shop|catalog|catalogue|search)(?:\/|$|\?)/i.test(pathname + '?')) return kindForListingPath(pathname, url);
  if (input.productLinkCount >= 3 || input.jsonLdHasItemList) return 'listing';
  return 'other';
}

function kindForListingPath(pathname: string, url: string): PageKind {
  if (/\/collections?(?:\/|$)/i.test(pathname)) return 'collection';
  if (/\/(?:category|categories|product-category)(?:\/|$)/i.test(pathname)) return 'category';
  if (/[?&](?:page|p|pg)=\d+/i.test(url) || /\/page\/\d+/i.test(pathname)) return 'listing';
  return 'listing';
}

export function isExcluded(url: string, site: SiteConfig): boolean {
  return matchesAny(url, compilePatterns(site.excludeUrlPatterns));
}
