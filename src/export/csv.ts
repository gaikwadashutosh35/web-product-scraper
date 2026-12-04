import type { ProductRecord } from '../types.js';
import { toCsv } from '../util/csv.js';
import { writeText } from '../util/fs.js';

/** Column order is fixed by the specification (section 11). */
export const PRODUCT_CSV_COLUMNS = [
  'product_id',
  'sku',
  'name',
  'category',
  'brand',
  'price',
  'mrp',
  'currency',
  'product_url',
  'image_count',
  'main_image_url',
  'description',
  'source_website',
  'scraped_at',
] as const;

export function productsToCsv(products: ReadonlyArray<ProductRecord>): string {
  const rows = products.map((p) => ({
    product_id: p.product_id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    brand: p.brand,
    price: p.price,
    mrp: p.mrp,
    currency: p.currency,
    product_url: p.product_url,
    image_count: p.image_count,
    main_image_url: p.main_image_url,
    description: p.description,
    source_website: p.source_website,
    scraped_at: p.scraped_at,
  }));
  return toCsv(rows, PRODUCT_CSV_COLUMNS);
}

export async function exportProductsCsv(products: ReadonlyArray<ProductRecord>, file: string): Promise<string> {
  return writeText(file, productsToCsv(products));
}
