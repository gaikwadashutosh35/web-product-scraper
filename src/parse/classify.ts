import type { CheerioAPI } from 'cheerio';
import type { SiteConfig } from '../config/schema.js';
import type { PageClass, PageClassKind, Platform } from '../types.js';
import { matchesAny } from '../url/normalize.js';
import { listingPatterns, productPatterns } from './links.js';
import { extractEmbeddedShopifyProduct } from './shopify.js';
import { extractJsonLd, hasJsonLdItemList } from './structured.js';

export interface ClassifyPageInput {
  url: string;
  html: string;
  $: CheerioAPI;
  site: SiteConfig;
  platform: Platform;
  /** Product links found on the page (configured selector / ItemList / URL patterns). Optional: computed from the DOM when omitted. */
  productLinkCount?: number;
}

/** Is there a JSON-LD Product declared at the top level (or as the page's main entity)? Products nested inside an ItemList are a listing's cards. */
export function hasTopLevelJsonLdProduct(nodes: Array<Record<string, unknown>>): boolean {
  const isProduct = (n: unknown): boolean => {
    if (!n || typeof n !== 'object') return false;
    const t = (n as Record<string, unknown>)['@type'];
    const types = Array.isArray(t) ? t : [t];
    return types.some((x) => typeof x === 'string' && /^(?:https?:\/\/schema\.org\/)?Product(?:Group)?$/i.test(x));
  };
  for (const n of nodes) {
    if (isProduct(n)) return true;
    const graph = n['@graph'];
    if (Array.isArray(graph) && graph.some(isProduct)) return true;
    if (isProduct(n['mainEntity'])) return true;
  }
  return false;
}

/**
 * One decision for both the CLI and the extension: what kind of page is this, how sure, and why.
 *
 * Order of evidence: the site config's URL patterns (a declared listing is never a product page, whatever it
 * embeds) → the page's own product signals (top-level JSON-LD Product, embedded platform product, og:type
 * product) → product URL pattern → listing signals (ItemList, several product links, listing-like URL) → the URL.
 */
export function classifyPage(input: ClassifyPageInput): PageClass {
  const { url, html, $, site, platform } = input;
  const reasons: string[] = [];
  let pathname = '/';
  let search = '';
  try {
    const u = new URL(url);
    pathname = u.pathname;
    search = u.search;
  } catch {
    /* keep defaults */
  }
  const listingKindForUrl = (): PageClassKind => {
    if (/\/collections?(?:\/|$)/i.test(pathname)) return 'collection';
    if (/\/(?:category|categories|product-category|c)(?:\/|$)/i.test(pathname)) return 'category';
    if (/\/(?:search|s)(?:\/|$)/i.test(pathname) || /[?&](?:q|k|query|search|s)=/i.test(search)) return 'search';
    return 'listing';
  };

  if (/\/(?:cart|checkout|basket)(?:\/|$)/i.test(pathname)) return { kind: 'cart', confidence: 0.95, reasons: ['cart/checkout URL'] };
  if (/\/(?:account|login|signin|register|wishlist)(?:\/|$)/i.test(pathname)) return { kind: 'account', confidence: 0.95, reasons: ['account URL'] };

  const listing = listingPatterns(site, platform);
  if (site.listingUrlPatterns.length && matchesAny(url, listing)) {
    return { kind: listingKindForUrl(), confidence: 0.97, reasons: ['URL matches the site config listing pattern'] };
  }

  const nodes = extractJsonLd($);
  const itemList = hasJsonLdItemList(nodes);
  const productLinks = input.productLinkCount ?? countProductLinks($, url, site, platform);

  if (hasTopLevelJsonLdProduct(nodes)) return { kind: 'product', confidence: 0.98, reasons: ['top-level JSON-LD Product'] };
  if (platform === 'shopify' && extractEmbeddedShopifyProduct($, html)) return { kind: 'product', confidence: 0.96, reasons: ['embedded Shopify product JSON'] };
  const ogType = $('meta[property="og:type"]').attr('content') ?? '';
  if (/product/i.test(ogType) && !/group/i.test(ogType) && !itemList) return { kind: 'product', confidence: 0.9, reasons: [`og:type ${ogType}`] };
  if (matchesAny(url, productPatterns(site, platform))) {
    reasons.push('URL matches the product pattern');
    return { kind: 'product', confidence: productLinks >= 8 ? 0.7 : 0.9, reasons: productLinks >= 8 ? [...reasons, `${productLinks} product links on the page`] : reasons };
  }

  if (itemList) reasons.push('JSON-LD ItemList');
  if (productLinks >= 2) reasons.push(`${productLinks} product links`);
  if (itemList || productLinks >= 2) {
    const kind = listingKindForUrl();
    return { kind, confidence: itemList && productLinks >= 2 ? 0.95 : productLinks >= 6 ? 0.9 : 0.75, reasons };
  }

  if (pathname === '/' || pathname === '') return { kind: 'homepage', confidence: 0.9, reasons: ['root URL'] };
  if (/\/(?:collections?|category|categories|product-category|shop|catalog|catalogue|search)(?:\/|$|\?)/i.test(pathname + '?')) {
    return { kind: listingKindForUrl(), confidence: 0.6, reasons: ['listing-like URL, no product cards found'] };
  }
  return { kind: 'other', confidence: 0.5, reasons: reasons.length ? reasons : ['no product or listing signals'] };
}

function countProductLinks($: CheerioAPI, url: string, site: SiteConfig, platform: Platform): number {
  const patterns = productPatterns(site, platform);
  const seen = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href) return;
    try {
      const abs = new URL(href, url).toString();
      if (matchesAny(abs, patterns)) seen.add(abs.split('#')[0]!);
    } catch {
      /* ignore bad hrefs */
    }
  });
  return seen.size;
}
