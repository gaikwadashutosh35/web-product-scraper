/**
 * Shared domain types for the scraper.
 *
 * The output shapes (ProductRecord / ImageRecord) are the contract consumed by the
 * Jewellery Image Generator import step, so keep them stable and additive.
 */

export type ProductStatus = 'discovered' | 'processing' | 'completed' | 'partial' | 'failed';

export type ImageType = 'main' | 'gallery' | 'thumbnail' | 'lifestyle' | 'unknown';

export type ImageStatus = 'pending' | 'downloaded' | 'duplicate' | 'failed' | 'skipped';

/** Where an image URL was discovered. Ordered roughly by trust in the resolution it offers. */
export type ImageSource =
  | 'shopify-json'
  | 'json-ld'
  | 'woocommerce'
  | 'magento'
  | 'bigcommerce'
  | 'myntra'
  | 'nykaafashion'
  | 'selector'
  | 'srcset'
  | 'data-srcset'
  | 'src'
  | 'data-src'
  | 'data-lazy-src'
  | 'data-original'
  | 'data-zoom-image'
  | 'data-large_image'
  | 'og:image'
  | 'link'
  | 'css-background'
  | 'other';

export type PageKind = 'homepage' | 'category' | 'collection' | 'listing' | 'product' | 'other';

export type Platform = 'shopify' | 'woocommerce' | 'magento' | 'bigcommerce' | 'myntra' | 'flipkart' | 'nykaa' | 'meesho' | 'nykaafashion' | 'opencart' | 'prestashop' | 'hikashop' | 'virtuemart' | 'generic';

export interface ImageRecord {
  image_id: string;
  product_id: string;
  /** URL that was (or will be) downloaded – possibly the upgraded high-resolution version. */
  image_url: string;
  /** URL exactly as discovered on the page before any resolution upgrade. */
  original_url: string;
  image_type: ImageType;
  position: number;
  alt_text: string | null;
  source: ImageSource;
  /** Width hint parsed from srcset / structured data / URL. Null when unknown. */
  width_hint: number | null;
  /** One deterministic higher-resolution URL to try before `image_url` (verified, never brute-forced). */
  upgrade_candidate: string | null;
  scraped_at: string;
  local_file: string | null;
  content_hash: string | null;
  /** image_id of the first image that had identical bytes / URL, when this one is a duplicate. */
  duplicate_of: string | null;
  status: ImageStatus;
  error: string | null;
}

export interface ProductRecord {
  product_id: string;
  sku: string | null;
  /** Site-provided identifiers stored separately from our stable internal id. */
  external_id: string | null;
  handle: string | null;
  name: string | null;
  category: string | null;
  brand: string | null;
  price: number | null;
  /** List / MRP / compare-at price, kept apart from the current price. */
  mrp: number | null;
  currency: string | null;
  description: string | null;
  product_url: string;
  canonical_url: string | null;
  image_count: number;
  main_image_url: string | null;
  images: ImageRecord[];
  source_website: string;
  platform: Platform;
  scraped_at: string;
  status: ProductStatus;
  error: string | null;
  retry_count: number;
}

/** A raw image URL found on a page, before grouping / de-duplication / resolution selection. */
export interface ImageCandidate {
  url: string;
  alt: string | null;
  source: ImageSource;
  width: number | null;
  /** Discovery order on the page; lower comes first. */
  order: number;
  /** True when found in a source that describes the product gallery (structured data, gallery selector). */
  gallery: boolean;
  /** Declared height, when the markup gives one. */
  height?: number | null;
}

export interface SelectedImage {
  url: string;
  original_url: string;
  alt: string | null;
  source: ImageSource;
  width: number | null;
  image_type: ImageType;
  /** A single deterministic higher-resolution URL to try first (never brute-forced). */
  upgrade_candidate: string | null;
  /** How strongly this image is tied to the product (gallery membership, source, URL/alt relation, size). */
  score?: number;
  /** Why it scored as it did, for the panel's tooltip and for tests. */
  reasons?: string[];
}

export interface ParsedProductFields {
  name: string | null;
  sku: string | null;
  external_id: string | null;
  handle: string | null;
  category: string | null;
  brand: string | null;
  /** Current selling price. */
  price: number | null;
  /** List / MRP / compare-at price when the page shows one (a struck-out amount); never mixed into `price`. */
  mrp: number | null;
  currency: string | null;
  description: string | null;
  canonical_url: string | null;
  /** Stock as the shop publishes it (schema.org availability, Shopify available flags): 'in stock', 'out of stock', … */
  stock?: string | null;
  /** Average rating on a 5-point scale and how many reviews / ratings it is based on. */
  rating?: number | null;
  review_count?: number | null;
}

/** Where a field value came from. */
export type FieldSource =
  | 'selector'
  | 'shopify'
  | 'woocommerce'
  | 'magento'
  | 'bigcommerce'
  | 'myntra'
  | 'flipkart'
  | 'nykaa'
  | 'meesho'
  | 'nykaafashion'
  | 'opencart'
  | 'prestashop'
  | 'hikashop'
  | 'virtuemart'
  | 'json-ld'
  | 'og'
  | 'microdata'
  | 'semantic'
  | 'label'
  | 'url'
  | 'title'
  | 'breadcrumb'
  | 'canonical';

/** One field's chosen value with its provenance: the page never has to be re-read to see why a cell says what it says. */
export interface FieldEvidence {
  value: string | number | null;
  source: FieldSource;
  /** 0–1. Below CONFIDENCE_REVIEW the field is listed in `needsReview`. */
  confidence: number;
  /** Selector, JSON path or attribute the value was read from, when known. */
  evidence: string | null;
}

/** Fields whose best candidate scored below this are shown to the user as "needs review". */
export const CONFIDENCE_REVIEW = 0.6;

export type EvidenceMap = Partial<Record<keyof ParsedProductFields, FieldEvidence>>;

/** One size / colour / … of a product, as the shop's data lists it; a missing value means "as the product". */
export interface ProductVariant {
  /** e.g. [{ name: 'Size', value: 'M' }, { name: 'Colour', value: 'Red' }] */
  options: Array<{ name: string; value: string }>;
  sku: string | null;
  price: number | null;
  mrp: number | null;
  stock: string | null;
  image: string | null;
}

/** One customer review as the product page shows it (1.12.0). The reviewer's name is never read. */
export interface ProductReview {
  /** Out of 5. */
  stars: number | null;
  title: string | null;
  text: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  /** The shop marks it as a verified purchase (true), says it is not (false), or does not say (null). */
  verified: boolean | null;
  /** Links of the photos the customer added (1.13.0); absent when there are none. Links only, never downloaded unasked. */
  photos?: string[];
}

export interface ParsedProduct {
  fields: ParsedProductFields;
  /** Two or more variants when the shop's data lists them (Shopify, schema.org ProductGroup, WooCommerce); else empty. */
  variants?: ProductVariant[];
  /** The reviews the page shows (at most 50), from its structured data or its own review cards. */
  reviews?: ProductReview[];
  /** Where more of its reviews are (Flipkart's review pages, Judge.me, WooCommerce's next pages), for Reviews runs. */
  reviewPages?: import('./parse/reviews.js').ReviewPages | null;
  images: SelectedImage[];
  platform: Platform;
  /** Which extractors contributed data, for debugging selector quality. */
  sources: string[];
  /** Provenance and confidence per field (only fields that have a value). */
  evidence: EvidenceMap;
  /** Fields with no value or a low-confidence value that a person should check. */
  needsReview: Array<keyof ParsedProductFields>;
}

/** What kind of page this is, with the reasons, so the decision can be shown and tested. */
export type PageClassKind = 'product' | 'listing' | 'search' | 'category' | 'collection' | 'homepage' | 'cart' | 'account' | 'other';

export interface PageClass {
  kind: PageClassKind;
  /** 0–1 */
  confidence: number;
  reasons: string[];
}

export interface ScrapeReport {
  source_website: string;
  started_at: string;
  finished_at: string;
  total_execution_ms: number;
  pages_discovered: number;
  pages_fetched: number;
  pages_by_kind: Record<PageKind, number>;
  products_discovered: number;
  products_scraped: number;
  products_partial: number;
  products_failed: number;
  duplicate_products_skipped: number;
  images_discovered: number;
  images_downloaded: number;
  duplicate_images: number;
  failed_image_downloads: number;
  requests: number;
  retries: number;
  status_counts: Record<string, number>;
  robots_blocked: number;
  stopped_reason: string | null;
  limits: { max_products: number; max_pages: number; max_depth: number; max_requests: number };
}
