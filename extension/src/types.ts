import type { Pagination } from '../../src/parse/pagination.js';
import type { EvidenceMap, PageClass, ParsedProductFields, Platform, ProductReview, ProductVariant } from '../../src/types.js';

export interface ExtractedImage {
  position: number;
  url: string;
  /** Deterministic higher-resolution URL to try first (Shopify originals etc.), or null. */
  upgradeUrl: string | null;
  alt: string | null;
  width: number | null;
  type: string;
  /** How clearly the image belongs to this product, and why (shown in the photo tooltip). */
  score?: number;
  reasons?: string[];
}

export interface ExtractedProduct {
  url: string;
  title: string;
  platform: Platform;
  /** What kind of page this is, how sure, and why (shown in the panel's banner). */
  page: PageClass;
  /** The page is a product detail page (`page.kind === 'product'`). */
  isProductPage: boolean;
  sources: string[];
  fields: ParsedProductFields;
  /** Per-field provenance and confidence, for tooltips and the "needs review" marker. */
  evidence: EvidenceMap;
  needsReview: Array<keyof ParsedProductFields>;
  images: ExtractedImage[];
  /** Product videos: direct files (mp4/webm) and YouTube / Vimeo page URLs. */
  videos: string[];
  /** Sizes / colours with their own price, SKU and stock (two or more), when the shop's data lists them. */
  variants?: ProductVariant[];
  /** The reviews the product page shows (1.12.0, Full runs with "Read reviews"): never the reviewer's name. */
  reviews?: ProductReview[];
  /** Where more of its reviews are (Reviews runs follow it). */
  reviewPages?: import('../../src/parse/reviews.js').ReviewPages | null;
}

/** Product links and next-page links found on a listing / collection page. */
export interface ExtractedListing {
  url: string;
  platform: Platform;
  productUrls: string[];
  nextPages: string[];
  /** The page carries a "load more" button, so scrolling alone will not reveal the rest. */
  loadMore: boolean;
  /** How the listing's pages are reached, the current page and the last page when known (since 1.1.0). */
  pagination?: Pagination;
}

/** A listing page read as records: what the page itself says about each product, without visiting it. */
export interface ExtractedRecords extends ExtractedListing {
  records: ScrapedItem[];
  /** Where the records came from: the shop's collection JSON (complete), the product cards (name + image), or nothing but links. */
  source: 'shopify-collection-json' | 'cards' | 'links-only';
}

/** Body of POST /api/import/product on the image generator. */
export interface ImportProductBody {
  url: string;
  name: string | null;
  sku: string | null;
  price: number | null;
  currency: string | null;
  category: string | null;
  sourceWebsite: string | null;
  images: Array<{ url: string; fallbackUrl: string | null; position: number }>;
}

/** Data the user chose to keep (ticked in the sidebar); everything else is dropped from the record and the exports. */
export type FieldKey = 'name' | 'sku' | 'price' | 'mrp' | 'currency' | 'category' | 'brand' | 'stock' | 'rating' | 'variants' | 'description' | 'url' | 'sourceWebsite' | 'platform' | 'externalId' | 'images' | 'videos';

export interface CrawlStart {
  type: 'crawl-start';
  fields: FieldKey[];
  /** Platform of the listing page: on Shopify, product details come from the product feed instead of tabs. */
  platform: string;
  /** Product pages read at the same time (1-10); each worker keeps the pause between its own page loads. */
  concurrency: number;
  /** Auto speed (1.10.0): ignore concurrency / delayMs; start at this website's remembered speed and slow down on failures. */
  autoSpeed?: boolean;
  /** Leave out products already in the list (same URL). */
  skipExisting: boolean;
  /** Image generator address; empty = collect only, nothing is sent. */
  api: string;
  startUrl: string;
  /** true = open every product page for full details; false = keep what the listing pages say. */
  follow: boolean;
  /** 1.12.0 Reviews runs: up to this many reviews per product (0 or absent: a products run, no reviews kept) */
  reviews?: number;
  /** Records already read from the first listing page (used when `follow` is false). */
  records: ScrapedItem[];
  productUrls: string[];
  nextPages: string[];
  /** Pause between page loads (ms); jitter of up to 50% is added. */
  delayMs: number;
  /** Extra wait after a page reports loaded, for scripts that fill the gallery late. */
  loadWaitMs: number;
  maxProducts: number;
  maxPages: number;
  /** The listing pages to read, inclusive ("pages 5 to 12"); the page open in the tab is read only when inside it. */
  pageFrom: number;
  pageTo: number;
  /** The listing's pagination as the panel read it; decides whether pages are opened by address, by next link or by pressing the shop's buttons. */
  pagination: Pagination | null;
  /** Scroll-to-bottom rounds on each further listing page (infinite scroll). */
  scrollRounds: number;
  /** "Load more" presses on each further listing page. */
  loadMoreClicks: number;
  /** Product range by position in the listing ("products 201 to 300"): position = (page - 1) × perPage + place on the page. */
  productFrom?: number;
  productTo?: number;
  perPage?: number;
  /** The tab the run was started from (1.10.2): its product cards are marked while their pages are read. */
  tabId?: number;
}

/** Everything scraped for one product: the sidebar table row and the export record. */
export interface ScrapedItem {
  at: number;
  url: string;
  sourceWebsite: string;
  platform: string;
  name: string | null;
  sku: string | null;
  externalId: string | null;
  price: number | null;
  /** List / MRP / compare-at price, kept apart from the current price. */
  mrp: number | null;
  /** The price plus the user's markup (Settings), filled in for display and exports only; never stored. */
  yourPrice?: number | null;
  currency: string | null;
  category: string | null;
  brand: string | null;
  /** 'in stock', 'out of stock', 'pre-order', 'backorder' or 'discontinued', as the shop's data says. */
  stock?: string | null;
  /** Average rating out of 5, and the number of reviews behind it. */
  rating?: number | null;
  reviewCount?: number | null;
  /** The product's variants, kept whatever is ticked (the Variants tick only changes how the rows are shown and exported). */
  variants?: ProductVariant[];
  /** 1.12.0: the reviews its product page showed, when "Read reviews" was ticked (never the reviewer's name). */
  reviews?: ProductReview[];
  /** On a variant row only (shown and exported, never stored): "Size: M / Colour: Red", its options, its photo and the product it belongs to. */
  variant?: string | null;
  variantOptions?: ProductVariant['options'];
  variantImage?: string | null;
  of?: ScrapedItem;
  description: string | null;
  /** Best URL per image (original where known). */
  images: string[];
  videos: string[];
  /** true when read from the product page itself, false when taken from a listing page. */
  detail: boolean;
  /** Where each value came from and how sure (product pages only). */
  evidence?: Record<string, { source: string; confidence: number; evidence: string | null }>;
  /** Fields a person should check: missing essentials or values read from weak markup. */
  review?: string[];
  /** Code given by the image generator, when it was sent there. */
  code: string | null;
  /** Catalogue website (1.10.0): its collection (top level on the home page), and left off the website when hidden. */
  collection?: string | null;
  hidden?: boolean;
  /** Values the user changed in Edit (1.10.0): applied again when the product is scraped again. */
  edits?: Partial<Pick<ScrapedItem, 'name' | 'price' | 'mrp' | 'category' | 'description' | 'images' | 'collection'>>;
  /** Website-only changes (1.10.0): its own price and the photos left off the site; the list and other downloads keep theirs. */
  site?: { price?: number | null; photosOff?: string[] };
  /** AI tags (1.11.0): a category, tags and SEO keywords suggested by Claude on request; kept when scraped again. */
  ai?: { category: string; tags: string[]; seo: string[] };
  /** AI descriptions (1.14.0): a short description written by Claude on request; kept beside the shop's and when scraped again. */
  aiDescription?: string;
  /** collected = kept in the sidebar only (no image generator configured). */
  status: 'collected' | 'imported' | 'skipped' | 'failed';
  error: string | null;
  /** Read again since it was first listed: how its price moved (`new` = first seen on a shop already in the list). */
  change?: 'new' | 'up' | 'down' | 'same' | null;
  /** The price before this read, when it changed. */
  prevPrice?: number | null;
}

export interface CrawlState {
  running: boolean;
  startUrl: string | null;
  total: number;
  done: number;
  imported: number;
  skipped: number;
  failed: Array<{ url: string; error: string }>;
  current: string | null;
  pages: number;
  message: string;
  /** Newest first, capped. */
  items: ScrapedItem[];
  /** URLs of products the user removed: hidden and skipped by later runs until the list is cleared. */
  removed?: string[];
  /** Set when the run ended because it reached "stop after N products": where a next run can pick up. */
  limit?: { max: number; lastPage: number; pageTo: number; startUrl: string } | null;
  /** Set when the run read a product range ("products 201 to 300"): the next range follows it. */
  range?: { from: number; to: number; startUrl: string } | null;
}

/** A run over a pasted list of links: each is read as a product page, or as a category whose products are taken. */
export interface ListStart {
  type: 'list-start';
  urls: string[];
  fields: FieldKey[];
  api: string;
  /** true = a category's products are read from their own pages; false = from the category's cards. */
  follow: boolean;
  /** 1.12.0 Reviews runs: up to this many reviews per product (0 or absent: no reviews kept) */
  reviews?: number;
  skipExisting: boolean;
  maxProducts: number;
  concurrency: number;
  delayMs: number;
  loadWaitMs: number;
}

export type PopupMessage =
  | { type: 'send'; api: string; record: ScrapedItem; body: ImportProductBody }
  | CrawlStart
  | ListStart
  | { type: 'crawl-status' }
  | { type: 'crawl-stop' }
  | { type: 'items-clear' }
  /** remove a product from the list and keep it out of later runs; answers with the removed row and its index */
  | { type: 'items-remove'; url: string }
  | { type: 'items-upsert'; item: ScrapedItem }
  /** 1.12.0: the reviews of one product page, following its site's review pages up to `max` */
  | { type: 'reviews-more'; product: ExtractedProduct; max: number; delayMs: number }
  /** AI tags (1.11.0): store the suggestions for these products in one write */
  | { type: 'items-ai'; results: Array<{ url: string; ai: NonNullable<ScrapedItem['ai']> }> }
  | { type: 'items-aid'; results: Array<{ url: string; description: string }> }
  /** undo a removal: put the row back where it was */
  | { type: 'items-restore'; url: string; item: ScrapedItem | null; index: number }
  | { type: 'site-allowed' }
  /** repeat this collection run every day or week: a new watch, or an update of the one on the same listing page */
  | { type: 'schedule-set'; start: CrawlStart; every: 'day' | 'week'; dropPct: number | null }
  | { type: 'schedule-off'; id: string }
  | { type: 'schedule-get' };

/** A saved repeating run (a "watch"), with the time of its next run (ms). */
export interface Watch {
  id: string;
  start: CrawlStart;
  every: 'day' | 'week';
  /** Notify only when a price falls by at least this many percent (null = a notification after every repeat run). */
  dropPct?: number | null;
  next: number | null;
}

export interface SendResult {
  ok: boolean;
  status: number;
  data: any;
}
