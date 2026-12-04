// AI descriptions (1.14.0): Claude's text is kept beside the shop's; the user's own edit wins, then Claude's, then the shop's.
import { describe, expect, it } from 'vitest';
import { columns, descriptionOf, storeTable, variantRows } from '../extension/src/exports.js';
import { siteProducts } from '../extension/src/website.js';
import type { ScrapedItem } from '../extension/src/types.js';

const item = (o: Partial<ScrapedItem> = {}): ScrapedItem => ({
  at: 1, url: 'https://shop.example/p/1', sourceWebsite: 'shop.example', platform: 'shopify', name: 'Tote', sku: null, externalId: null,
  price: 100, mrp: null, currency: 'INR', category: null, brand: null, description: 'Shop text', images: ['https://cdn/x.jpg'],
  videos: [], detail: true, code: null, status: 'collected', error: null, ...o,
});

describe('which description is used', () => {
  it('the user\'s edit, then Claude\'s, then the shop\'s', () => {
    expect(descriptionOf(item())).toBe('Shop text');
    expect(descriptionOf(item({ aiDescription: 'AI text' }))).toBe('AI text');
    expect(descriptionOf(item({ aiDescription: 'AI text', description: 'My text', edits: { description: 'My text' } }))).toBe('My text');
  });
  it('a variant row uses its product\'s', () => {
    const [row] = variantRows([item({ aiDescription: 'AI text', variants: [{ options: [{ name: 'Size', value: 'M' }], price: 90, mrp: null, sku: 'M', stock: null, image: null }] })]);
    expect(descriptionOf(row!)).toBe('AI text');
  });
});

describe('files', () => {
  it('CSV / Excel: the shop\'s text stays in description, Claude\'s goes in ai_description (only when there is one)', () => {
    const cols = columns(['name', 'description'], undefined, [item({ aiDescription: 'AI text' })]);
    const get = (k: string) => cols.find((c) => c.key === k)!.get(item({ aiDescription: 'AI text' }));
    expect([get('description'), get('ai_description')]).toEqual(['Shop text', 'AI text']);
    expect(columns(['name', 'description'], undefined, [item()]).map((c) => c.key)).not.toContain('ai_description');
  });
  it('Shopify and WooCommerce files carry the chosen description', () => {
    const it1 = item({ aiDescription: 'AI text' });
    expect(storeTable('shopify', [it1]).rows[0]![2]).toContain('AI text');
    expect(storeTable('woocommerce', [it1]).rows[0]![5]).toContain('AI text');
  });
  it('the catalogue website shows the chosen description', () => {
    expect(siteProducts([item({ aiDescription: 'AI text' })], '', 'Your Shop')[0]!.product.description).toBe('AI text');
  });
});
