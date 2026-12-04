import type { ScraperConfig } from '../config/schema.js';

/**
 * Generates a sitemap for the "Web Scraper" Chrome extension (webscraper.io) from the
 * site configuration, following the workflow in the specification:
 *
 *   START → CATEGORY / COLLECTION → PRODUCT LIST → PRODUCT DETAIL → PRODUCT DATA → PRODUCT IMAGES
 *
 * Selectors that have not been determined by inspecting the website are emitted as
 * `TODO_INSPECT_SITE` placeholders and listed in `warnings`; never guess them.
 */

export const TODO_SELECTOR = 'TODO_INSPECT_SITE';

export interface WebScraperSelector {
  id: string;
  type: 'SelectorLink' | 'SelectorText' | 'SelectorImage' | 'SelectorElement' | 'SelectorHTML' | 'SelectorElementAttribute';
  parentSelectors: string[];
  selector: string;
  multiple: boolean;
  regex?: string;
  delay?: number;
  extractAttribute?: string;
}

export interface WebScraperSitemap {
  _id: string;
  startUrl: string[];
  selectors: WebScraperSelector[];
}

export interface SitemapResult {
  sitemap: WebScraperSitemap;
  warnings: string[];
}

export function buildWebScraperSitemap(config: ScraperConfig, id?: string): SitemapResult {
  const s = config.site.selectors;
  const warnings: string[] = [];
  const need = (name: string, value: string | undefined): string => {
    if (value) return value;
    warnings.push(`selector "${name}" is not set – inspect the website and fill it in before running the sitemap`);
    return TODO_SELECTOR;
  };

  const selectors: WebScraperSelector[] = [];
  let listingParent = '_root';

  if (s.categoryLinks) {
    selectors.push({ id: 'category_links', type: 'SelectorLink', parentSelectors: ['_root'], selector: s.categoryLinks, multiple: true });
    listingParent = 'category_links';
  }

  const productListParent = listingParent;
  if (s.productList) {
    selectors.push({ id: 'product_list', type: 'SelectorElement', parentSelectors: [productListParent, 'next_page'], selector: s.productList, multiple: true });
    selectors.push({ id: 'product_links', type: 'SelectorLink', parentSelectors: ['product_list'], selector: need('productLinks', s.productLinks), multiple: false });
  } else {
    selectors.push({ id: 'product_links', type: 'SelectorLink', parentSelectors: [productListParent, 'next_page'], selector: need('productLinks', s.productLinks), multiple: true });
  }
  selectors.push({ id: 'next_page', type: 'SelectorLink', parentSelectors: [productListParent, 'next_page'], selector: need('nextPage', s.nextPage), multiple: false });

  selectors.push({ id: 'product_name', type: 'SelectorText', parentSelectors: ['product_links'], selector: need('name', s.name), multiple: false });
  selectors.push({ id: 'product_sku', type: 'SelectorText', parentSelectors: ['product_links'], selector: s.sku ?? TODO_SELECTOR, multiple: false });
  selectors.push({ id: 'product_price', type: 'SelectorText', parentSelectors: ['product_links'], selector: need('price', s.price), multiple: false });
  if (s.category) selectors.push({ id: 'product_category', type: 'SelectorText', parentSelectors: ['product_links'], selector: s.category, multiple: false });
  selectors.push({ id: 'product_description', type: 'SelectorText', parentSelectors: ['product_links'], selector: s.description ?? TODO_SELECTOR, multiple: false });
  selectors.push({
    id: 'product_images',
    type: 'SelectorImage',
    parentSelectors: ['product_links'],
    selector: need('galleryImages', s.galleryImages ?? (s.gallery ? `${s.gallery} img` : undefined)),
    multiple: true,
  });
  selectors.push({ id: 'product_url', type: 'SelectorElementAttribute', parentSelectors: ['product_links'], selector: 'link[rel="canonical"]', multiple: false, extractAttribute: 'href' });
  if (!s.sku) warnings.push('selector "sku" is not set – SKU will be empty unless the site exposes it (JSON-LD / Shopify JSON are read by the CLI crawler instead)');

  return {
    sitemap: { _id: id ?? config.site.name ?? 'jewellery-site', startUrl: config.site.startUrls, selectors },
    warnings,
  };
}
