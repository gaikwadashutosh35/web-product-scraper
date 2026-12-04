// Records built from an extracted product: the sidebar / export row and the image generator's import body.
// Kept free of parser imports so the sidebar and background bundles stay small.
import type { ExtractedProduct, FieldKey, ImportProductBody, ScrapedItem } from './types.js';
import { normalizeUrl } from '../../src/url/normalize.js';

export const FIELD_DEFS: Array<{ key: FieldKey; label: string }> = [
  { key: 'name', label: 'Name' },
  { key: 'sku', label: 'SKU' },
  { key: 'price', label: 'Price' },
  { key: 'mrp', label: 'MRP' },
  { key: 'currency', label: 'Currency' },
  { key: 'category', label: 'Category' },
  { key: 'brand', label: 'Brand' },
  { key: 'stock', label: 'Stock' },
  { key: 'rating', label: 'Rating & reviews' },
  { key: 'variants', label: 'Variants (a row each)' },
  { key: 'description', label: 'Description' },
  { key: 'images', label: 'Images' },
  { key: 'videos', label: 'Videos' },
  { key: 'url', label: 'Product URL' },
  { key: 'sourceWebsite', label: 'Website' },
  { key: 'platform', label: 'Platform' },
  { key: 'externalId', label: 'Shop product id' },
];
export const ALL_FIELDS: FieldKey[] = FIELD_DEFS.map((f) => f.key);
/** Fields added after the ticked list was first saved (1.6.0): on for everyone who saved a list before they existed. */
export const ADDED_IN_1_6: FieldKey[] = ['stock', 'rating'];
/** Ticked for a new install: everything but one row per variant (one row per product is the usual table). */
export const DEFAULT_FIELDS: FieldKey[] = ALL_FIELDS.filter((f) => f !== 'variants');

/** The sidebar / export record for a product page; `images` may be a user selection (defaults to all). */
export function recordFor(p: ExtractedProduct, images: ExtractedProduct['images'] = p.images, overrides: Partial<Pick<ScrapedItem, 'name' | 'sku' | 'price' | 'mrp' | 'category' | 'brand'>> = {}): ScrapedItem {
  const evidence: NonNullable<ScrapedItem['evidence']> = {};
  for (const [k, e] of Object.entries(p.evidence ?? {})) if (e) evidence[k] = { source: e.source, confidence: e.confidence, evidence: e.evidence };
  // a value the user typed is theirs, not the page's
  for (const k of Object.keys(overrides) as Array<keyof typeof overrides>) if (overrides[k] !== undefined && overrides[k] !== (p.fields as unknown as Record<string, unknown>)[k]) evidence[k] = { source: 'user', confidence: 1, evidence: 'edited in the panel' };
  const review = (p.needsReview ?? []).filter((k) => overrides[k as keyof typeof overrides] === undefined);
  return {
    at: Date.now(),
    // the address the listing gives the product's card (no trailing slash, hash or tracking parameters), so a Full
    // run and a Quick run keep the same row and its price change is marked (1.10.2)
    url: normalizeUrl(p.fields.canonical_url ?? p.url) ?? p.fields.canonical_url ?? p.url,
    sourceWebsite: new URL(p.url).hostname,
    platform: p.platform,
    name: overrides.name !== undefined ? overrides.name : p.fields.name,
    sku: overrides.sku !== undefined ? overrides.sku : p.fields.sku,
    externalId: p.fields.external_id,
    price: overrides.price !== undefined ? overrides.price : p.fields.price,
    mrp: overrides.mrp !== undefined ? overrides.mrp : p.fields.mrp ?? null,
    currency: p.fields.currency,
    category: overrides.category !== undefined ? overrides.category : p.fields.category,
    brand: overrides.brand !== undefined ? overrides.brand : p.fields.brand ?? null,
    stock: p.fields.stock ?? null,
    rating: p.fields.rating ?? null,
    reviewCount: p.fields.review_count ?? null,
    variants: p.variants ?? [],
    reviews: p.reviews ?? [],
    description: p.fields.description,
    images: images.map((img) => img.upgradeUrl ?? img.url),
    videos: p.videos,
    detail: true,
    code: null,
    status: 'collected',
    error: null,
    evidence,
    review: review.map(String),
  };
}

/** Drop everything the user did not tick. The product URL is always kept internally (it identifies the row). */
export function applyFields(r: ScrapedItem, fields: FieldKey[]): ScrapedItem {
  const keep = new Set(fields);
  return {
    ...r,
    name: keep.has('name') ? r.name : null,
    sku: keep.has('sku') ? r.sku : null,
    price: keep.has('price') ? r.price : null,
    mrp: keep.has('mrp') ? r.mrp ?? null : null,
    currency: keep.has('currency') ? r.currency : null,
    category: keep.has('category') ? r.category : null,
    brand: keep.has('brand') ? r.brand ?? null : null,
    stock: keep.has('stock') ? r.stock ?? null : null,
    rating: keep.has('rating') ? r.rating ?? null : null,
    reviewCount: keep.has('rating') ? r.reviewCount ?? null : null,
    description: keep.has('description') ? r.description : null,
    sourceWebsite: keep.has('sourceWebsite') ? r.sourceWebsite : '',
    platform: keep.has('platform') ? r.platform : '',
    externalId: keep.has('externalId') ? r.externalId : null,
    images: keep.has('images') ? r.images : [],
    videos: keep.has('videos') ? r.videos : [],
  };
}

/** What the image generator's import endpoint needs, from a record (image URLs as stored: best first, no fallback). */
/** Meesho product pages are titled with what the seller typed ("plen_blue"); its listing cards show the catalogue name
 *  customers see. A Meesho product read from a listing keeps the card's name. */
export function withCardName(r: ScrapedItem, listing: ScrapedItem | null | undefined): ScrapedItem {
  return r.platform === 'meesho' && listing?.name ? { ...r, name: listing.name } : r;
}

export function bodyFromRecord(r: ScrapedItem): ImportProductBody {
  return {
    url: r.url,
    name: r.name,
    sku: r.sku,
    price: r.price,
    currency: r.currency,
    category: r.category,
    sourceWebsite: r.sourceWebsite || new URL(r.url).hostname,
    images: r.images.map((url, position) => ({ url, fallbackUrl: null, position })),
  };
}

/** Same, from a product page read with its image candidates (original first, page image as fallback). */
export function bodyFor(r: ScrapedItem, images: ExtractedProduct['images']): ImportProductBody {
  return { ...bodyFromRecord(r), images: images.map((img, position) => ({ url: img.upgradeUrl ?? img.url, fallbackUrl: img.upgradeUrl ? img.url : null, position })) };
}
