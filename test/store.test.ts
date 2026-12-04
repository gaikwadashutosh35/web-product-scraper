import { describe, expect, it } from 'vitest';
import { mediaJobs, storeTable } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';

const item = (o: Partial<ScrapedItem>): ScrapedItem => ({
  at: 1, url: 'https://shop.example/p/ring', sourceWebsite: 'shop.example', platform: 'shopify', name: 'Gold Ring', sku: 'GR-1', externalId: null,
  price: 900, mrp: 1200, currency: 'INR', category: 'Rings, Gold', brand: 'Aurum', description: 'Line one\nline two\n\n<b>Second</b> para', images: ['https://cdn.example/1.jpg', 'https://cdn.example/2.jpg'],
  videos: [], detail: true, code: null, status: 'collected', error: null, stock: 'out of stock', ...o,
});
// the list is newest first; files are written oldest first
const list = [item({ url: 'https://shop.example/p/ring-2' }), item({}), item({ name: null, url: 'https://shop.example/p/x' })];

describe('shop import files', () => {
  it('Shopify: one row per product plus one per extra photo, unique handles, drafts, MRP as compare-at', () => {
    const t = storeTable('shopify', list);
    const col = (r: number, h: string) => t.rows[r]![t.header.indexOf(h)];
    expect(t.header.slice(0, 2)).toEqual(['Title', 'URL handle']);
    expect(t.rows).toHaveLength(4);
    expect(t.skipped).toBe(1);
    expect([col(0, 'URL handle'), col(2, 'URL handle')]).toEqual(['gold-ring', 'gold-ring-2']);
    expect([col(0, 'Price'), col(0, 'Compare-at price'), col(0, 'Status'), col(0, 'Published on online store')]).toEqual([900, 1200, 'draft', 'FALSE']);
    expect(col(0, 'Description')).toBe('<p>Line one<br>line two</p><p>&lt;b&gt;Second&lt;/b&gt; para</p>');
    // the extra photo row carries only the handle and the image
    expect(t.rows[1]!.filter((v) => v !== null)).toEqual(['gold-ring', 'https://cdn.example/2.jpg', 2]);
  });
  it('your price replaces the price; an MRP below it is not a compare-at price', () => {
    const t = storeTable('shopify', [item({ yourPrice: 1300 })]);
    expect([t.rows[0]![t.header.indexOf('Price')], t.rows[0]![t.header.indexOf('Compare-at price')]]).toEqual([1300, null]);
  });
  it('WooCommerce: regular = MRP and sale = price, stock 0/1, images comma-separated, commas out of categories', () => {
    const t = storeTable('woocommerce', [item({})]);
    const row = Object.fromEntries(t.header.map((h, i) => [h, t.rows[0]![i]]));
    expect(row).toMatchObject({ Type: 'simple', SKU: 'GR-1', Name: 'Gold Ring', Published: -1, 'In stock?': 0, 'Regular price': 1200, 'Sale price': 900, Categories: 'Rings  Gold', Images: 'https://cdn.example/1.jpg, https://cdn.example/2.jpg' });
    const plain = storeTable('woocommerce', [item({ mrp: null, stock: null })]);
    expect(['In stock?', 'Regular price', 'Sale price'].map((h) => plain.rows[0]![plain.header.indexOf(h)])).toEqual([null, 900, null]);
  });
});

describe('photo file names in the ZIP', () => {
  const two = [item({ url: 'https://shop.example/p/b', name: 'Silver Ring', sku: null }), item({})];
  const names = (by: Parameters<typeof mediaJobs>[1]) => mediaJobs(two, by, 'XX').map((j) => j.path.split('/').pop());
  it('by product name (default), by code, by SKU with the name when there is none', () => {
    expect(names('name')).toEqual(['Gold Ring-1.jpg', 'Gold Ring-2.jpg', 'Silver Ring-1.jpg', 'Silver Ring-2.jpg']);
    expect(names('code')).toEqual(['XX-001-1.jpg', 'XX-001-2.jpg', 'XX-002-1.jpg', 'XX-002-2.jpg']);
    expect(names('sku')).toEqual(['GR-1-1.jpg', 'GR-1-2.jpg', 'Silver Ring-1.jpg', 'Silver Ring-2.jpg']);
  });
});
