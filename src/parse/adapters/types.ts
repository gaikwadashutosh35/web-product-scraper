import type { CheerioAPI } from 'cheerio';
import type { FieldSource, ImageCandidate, Platform, ProductVariant } from '../../types.js';

/** What a platform adapter can read from a product page, all optional: a missing field falls through to JSON-LD / OpenGraph / generic markup. */
export interface AdapterProduct {
  name?: string | null;
  sku?: string | null;
  externalId?: string | null;
  handle?: string | null;
  brand?: string | null;
  category?: string | null;
  description?: string | null;
  price?: number | null;
  /** Struck-out list / compare-at / regular price, only when above `price`. */
  mrp?: number | null;
  currency?: string | null;
  /** 'in stock' / 'out of stock' / … when the platform's data says. */
  stock?: string | null;
  /** Average stars out of 5 and how many ratings, when the platform's data says. */
  rating?: number | null;
  reviewCount?: number | null;
  /** Sizes / colours with their own price, SKU and stock (two or more), when the platform's data lists them. */
  variants?: ProductVariant[];
  /** Gallery images in the shop's order, already normalised to absolute URLs. */
  images: ImageCandidate[];
  /** Where in the platform the data came from, for evidence strings (e.g. "embedded-json", "product-json-endpoint"). */
  source: string;
}

export interface AdapterContext {
  url: string;
  html: string;
  $: CheerioAPI;
}

/**
 * A platform adapter supplements the generic engine: it knows where a platform keeps product data and which
 * URLs are products or listings. It never replaces the generic layers — when it returns null or throws, the
 * page is read like any other.
 */
export interface PlatformAdapter {
  id: Exclude<Platform, 'generic'>;
  /** The field-evidence label for values this adapter provides. */
  fieldSource: FieldSource;
  /** Is this page served by the platform? Cheap: markers in the HTML. */
  detect(html: string, $: CheerioAPI): boolean;
  /** Read the product from the page's own markup / embedded JSON. */
  extractProduct(ctx: AdapterContext): AdapterProduct | null;
  /** A public JSON endpoint for this product, when the platform has one (Shopify `/products/<handle>.json`). */
  nativeProductEndpoint?(url: string): string | null;
  /** Parse that endpoint's body. */
  parseNativeProduct?(body: string): AdapterProduct | null;
  /** The shop's currency when the page states it outside the product data. */
  currency?(html: string, $: CheerioAPI): string | null;
  /** Product links and next-page links on a listing, when the platform's markup is more reliable than the generic scan. */
  extractListing?(ctx: AdapterContext): { productUrls: string[]; nextPages: string[] } | null;
}
