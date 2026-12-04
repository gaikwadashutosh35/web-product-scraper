// Product reviews (1.12.0): the Reviews download (one row per review) and the reviews_read column.
import { describe, expect, it } from 'vitest';
import { columns, reviewTable, variantRows } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';
import type { ProductReview } from '../src/types.js';

const r = (stars: number, text: string, o: Partial<ProductReview> = {}): ProductReview => ({ stars, title: null, text, date: '2026-10-01', verified: null, ...o });
const item = (n: number, o: Partial<ScrapedItem> = {}): ScrapedItem => ({
  at: n, url: `https://shop.example/p/${n}`, sourceWebsite: 'shop.example', platform: 'shopify', name: `Product ${n}`, sku: null, externalId: null,
  price: 100, mrp: null, currency: 'INR', category: null, brand: null, description: null, images: [], videos: [], detail: true, code: null,
  status: 'collected', error: null, ...o,
});
// the list is newest first; files are oldest first
const list = [
  item(2, { reviews: [r(2, 'Strap broke', { verified: false })] }),
  item(1, { reviews: [r(5, 'Lovely', { title: 'Great', verified: true }), r(4, 'Good')] }),
  item(3),
];

describe('Reviews download', () => {
  it('one row per review, oldest product first, with its code, name and link', () => {
    const t = reviewTable(list, 'XX');
    expect(t.header).toEqual(['code', 'product', 'product_url', 'stars', 'title', 'text', 'date', 'verified']);
    expect(t.rows).toEqual([
      // codes as in the product files: numbered over the whole list, oldest first (Product 3 is XX-001)
      ['XX-002', 'Product 1', 'https://shop.example/p/1', 5, 'Great', 'Lovely', '2026-10-01', 'yes'],
      ['XX-002', 'Product 1', 'https://shop.example/p/1', 4, null, 'Good', '2026-10-01', null],
      ['XX-003', 'Product 2', 'https://shop.example/p/2', 2, null, 'Strap broke', '2026-10-01', 'no'],
    ]);
    expect([t.products, t.rows.length]).toEqual([2, 3]);
  });
  it('a product shown as size rows still gives its reviews once', () => {
    const v = (size: string) => ({ options: [{ name: 'Size', value: size }], sku: null, price: 100, mrp: null, stock: null, image: null });
    const rows = variantRows([item(1, { reviews: [r(5, 'Lovely')], variants: [v('S'), v('M')] })]);
    expect(rows).toHaveLength(2);
    expect(reviewTable(rows).rows).toHaveLength(1);
  });
  it('no reviews read: an empty table', () => {
    expect(reviewTable([item(1)]).rows).toEqual([]);
  });
});

describe('reviews_read column', () => {
  it('counts the reviews read per product, next to the rating, only once some were read', () => {
    const keys = (items: ScrapedItem[]) => columns(['name', 'price', 'rating'], undefined, items).map((c) => c.key);
    expect(keys(list)).toContain('reviews_read');
    expect(keys([item(1)])).not.toContain('reviews_read');
    const col = columns(['name', 'price', 'rating'], undefined, list).find((c) => c.key === 'reviews_read')!;
    expect(list.map((it) => col.get(it))).toEqual([1, 2, null]);
  });
});
