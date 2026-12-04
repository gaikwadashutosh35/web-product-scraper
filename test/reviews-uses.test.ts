// Reviews (1.12.0) for the seller's own store: a Judge.me import file (Shopify), a WooCommerce reviews file, and a
// review carousel to paste into any website. Every review says where it came from; no reviewer names exist to copy.
import { describe, expect, it } from 'vitest';
import { judgemeTable, reviewSource, reviewsWidget, storeTable, wooReviewsTable } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';
import type { ProductReview } from '../src/types.js';

const r = (stars: number | null, text: string | null, o: Partial<ProductReview> = {}): ProductReview => ({ stars, title: null, text, date: '2026-10-10', verified: null, ...o });
const item = (n: number, o: Partial<ScrapedItem> = {}): ScrapedItem => ({
  at: n, url: `https://www.amazon.in/dp/B0TEST0000${n}`, sourceWebsite: 'www.amazon.in', platform: 'generic', name: `Steel Bottle ${n}`, sku: `SKU-${n}`, externalId: null,
  price: 159, mrp: 279, currency: 'INR', category: null, brand: null, description: null, images: [], videos: [], detail: true, code: null,
  status: 'collected', error: null, ...o,
});
const list = [
  item(2, { reviews: [r(4, 'Leak proof.', { title: 'Good', verified: true, date: '2025-07' })] }),
  item(1, { reviews: [r(5, 'Great value.', { title: 'Best buy' }), r(null, 'No stars here.'), r(3, null, { title: 'Okay only', date: '2025' })] }),
];
const col = (t: { header: string[]; rows: unknown[][] }, row: number, h: string) => t.rows[row]![t.header.indexOf(h)];

describe('where a review came from', () => {
  it('the shop\'s name from its address', () => {
    expect(['www.amazon.in', 'www.flipkart.com', 'deodap.in', 'shop.example.co.uk'].map(reviewSource)).toEqual(['Amazon', 'Flipkart', 'Deodap', 'Shop']);
  });
});

describe('Judge.me import file (Shopify)', () => {
  it('Judge.me\'s columns; whole stars; dd/mm/yyyy dates (a month or a year alone: its first day); "Amazon customer"; published', () => {
    const t = judgemeTable(list);
    expect(t.header).toEqual(['title', 'body', 'rating', 'review_date', 'reviewer_name', 'reviewer_email', 'product_url', 'picture_urls', 'product_handle', 'curated']);
    expect(t.rows[0]).toEqual(['Best buy', 'Great value.', 5, '10/10/2026', 'Amazon customer', '', '', '', 'steel-bottle-1', 'ok']);
    expect([col(t, 1, 'body'), col(t, 1, 'review_date')]).toEqual(['Okay only', '01/01/2025']);   // no text: the title is the body
    expect(col(t, 2, 'review_date')).toBe('01/07/2025');
    expect(t.skipped).toBe(1);   // Judge.me needs stars
  });
  it('the product handle is the one the Shopify import file gives the same product', () => {
    const shop = storeTable('shopify', list);
    const handles = new Set(shop.rows.map((row) => row[shop.header.indexOf('URL handle')]));
    const t = judgemeTable(list);
    expect(t.rows.every((row) => handles.has(row[t.header.indexOf('product_handle')] as string))).toBe(true);
  });
});

describe('WooCommerce reviews file', () => {
  it('matched by the SKU the WooCommerce import file uses (your codes when set); title above the text; verified 1/0', () => {
    const t = wooReviewsTable(list, 'XX');
    expect(t.header).toEqual(['product_sku', 'comment_author', 'comment_author_email', 'comment_date', 'comment_content', 'rating', 'verified', 'comment_approved']);
    expect(t.rows[0]).toEqual(['XX-001', 'Amazon customer', '', '2026-10-10 00:00:00', 'Best buy\n\nGreat value.', 5, 0, 1]);
    expect(t.rows[2]).toEqual(['XX-002', 'Amazon customer', '', '2025-07-01 00:00:00', 'Good\n\nLeak proof.', 4, 1, 1]);
    expect(t.skipped).toBe(1);
  });
});

describe('review carousel for any website', () => {
  const html = reviewsWidget([item(1, { reviews: [r(5, 'Great <b>value</b> & "price"', { title: 'Best buy' }), r(3, 'Okay.', { date: '2025-07' })] })]);
  it('one block to paste: its own styles and a small script, each review a card that says where it came from', () => {
    expect(html.trim().startsWith('<div class="wps-reviews"')).toBe(true);
    expect(html).toContain('<style>');
    expect(html).toContain('<script>');
    expect((html.match(/class="wps-card"/g) ?? []).length).toBe(2);
    expect((html.match(/Review from Amazon/g) ?? []).length).toBe(2);
    expect(html).toContain('★★★★★');
  });
  it('review text is shown as text, never run as page code', () => {
    expect(html).toContain('Great &lt;b&gt;value&lt;/b&gt; &amp; &quot;price&quot;');
    expect(html).not.toContain('<b>value</b>');
  });
  it('no reviews: nothing to paste', () => {
    expect(reviewsWidget([item(1)])).toBe('');
  });
});
