import type { ImageRecord, ProductRecord } from '../types.js';
import { writeJson } from '../util/fs.js';

/**
 * products.json — the contract consumed by the Jewellery Image Generator import.
 * Shape follows the specification example (section 12) with additional, clearly named fields.
 */
export interface ProductJsonEntry {
  product_id: string;
  sku: string | null;
  external_id: string | null;
  handle: string | null;
  name: string | null;
  category: string | null;
  brand?: string | null;
  price: number | null;
  mrp?: number | null;
  currency: string | null;
  description: string | null;
  product_url: string;
  canonical_url: string | null;
  image_count: number;
  main_image_url: string | null;
  images: Array<{
    image_id: string;
    position: number;
    url: string;
    original_url: string;
    local_file: string | null;
    image_type: ImageRecord['image_type'];
    alt_text: string | null;
    source: ImageRecord['source'];
    status: ImageRecord['status'];
    duplicate_of: string | null;
    content_hash: string | null;
    error: string | null;
  }>;
  source_website: string;
  platform: ProductRecord['platform'];
  scraped_at: string;
  status: ProductRecord['status'];
  error: string | null;
  retry_count: number;
}

export function toProductJson(p: ProductRecord): ProductJsonEntry {
  return {
    product_id: p.product_id,
    sku: p.sku,
    external_id: p.external_id,
    handle: p.handle,
    name: p.name,
    category: p.category,
    brand: p.brand,
    price: p.price,
    mrp: p.mrp,
    currency: p.currency,
    description: p.description,
    product_url: p.product_url,
    canonical_url: p.canonical_url,
    image_count: p.image_count,
    main_image_url: p.main_image_url,
    images: p.images.map((i) => ({
      image_id: i.image_id,
      position: i.position,
      url: i.image_url,
      original_url: i.original_url,
      local_file: i.local_file,
      image_type: i.image_type,
      alt_text: i.alt_text,
      source: i.source,
      status: i.status,
      duplicate_of: i.duplicate_of,
      content_hash: i.content_hash,
      error: i.error,
    })),
    source_website: p.source_website,
    platform: p.platform,
    scraped_at: p.scraped_at,
    status: p.status,
    error: p.error,
    retry_count: p.retry_count,
  };
}

/** Inverse of toProductJson, used by append mode to reload a previous run. */
export function productsFromJson(data: unknown): ProductRecord[] {
  if (!Array.isArray(data)) throw new Error('products.json must contain an array');
  return data.map((raw) => {
    const e = raw as ProductJsonEntry;
    if (typeof e.product_id !== 'string' || typeof e.product_url !== 'string') throw new Error('products.json entry is missing product_id / product_url');
    return {
      product_id: e.product_id,
      sku: e.sku ?? null,
      external_id: e.external_id ?? null,
      handle: e.handle ?? null,
      name: e.name ?? null,
      category: e.category ?? null,
      brand: e.brand ?? null,
      price: e.price ?? null,
      mrp: e.mrp ?? null,
      currency: e.currency ?? null,
      description: e.description ?? null,
      product_url: e.product_url,
      canonical_url: e.canonical_url ?? null,
      image_count: e.image_count ?? (e.images ?? []).length,
      main_image_url: e.main_image_url ?? null,
      images: (e.images ?? []).map((i) => ({
        image_id: i.image_id,
        product_id: e.product_id,
        image_url: i.url,
        original_url: i.original_url ?? i.url,
        image_type: i.image_type ?? 'unknown',
        position: i.position,
        alt_text: i.alt_text ?? null,
        source: i.source ?? 'other',
        width_hint: null,
        upgrade_candidate: null,
        scraped_at: e.scraped_at,
        local_file: i.local_file ?? null,
        content_hash: i.content_hash ?? null,
        duplicate_of: i.duplicate_of ?? null,
        status: i.status ?? 'downloaded',
        error: i.error ?? null,
      })),
      source_website: e.source_website,
      platform: e.platform ?? 'generic',
      scraped_at: e.scraped_at,
      status: e.status ?? 'completed',
      error: e.error ?? null,
      retry_count: e.retry_count ?? 0,
    };
  });
}

export async function exportProductsJson(products: ReadonlyArray<ProductRecord>, file: string): Promise<string> {
  return writeJson(file, products.map(toProductJson));
}

/** images.json — flat per-image metadata (specification section 8). */
export async function exportImagesJson(products: ReadonlyArray<ProductRecord>, file: string): Promise<string> {
  const images = products.flatMap((p) => p.images);
  return writeJson(file, images);
}
