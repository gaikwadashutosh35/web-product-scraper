// AI tags (1.11.0): where the suggested category, tags and SEO keywords end up in the files.
import { describe, expect, it } from 'vitest';
import { columns, storeTable, variantRows } from '../extension/src/exports.js';
import type { FieldKey, ScrapedItem } from '../extension/src/types.js';

const item = (o: Partial<ScrapedItem>): ScrapedItem => ({
  at: 1, url: 'https://shop.example/p/tote', sourceWebsite: 'shop.example', platform: 'shopify', name: 'Tan Leather Tote', sku: 'TT-1', externalId: null,
  price: 3299, mrp: 4499, currency: 'INR', category: 'Women, Bags', brand: null, description: 'Soft leather', images: ['https://cdn.example/1.jpg'],
  videos: [], detail: true, code: null, status: 'collected', error: null, ...o,
});
const ai = { category: 'Bags > Tote bags', tags: ['leather', 'tan'], seo: ['tan leather tote', 'leather tote bag'] };
const FIELDS: FieldKey[] = ['name', 'price', 'category'];
const cell = (t: { header: string[]; rows: unknown[][] }, r: number, h: string) => t.rows[r]![t.header.indexOf(h)];

describe('AI tags in the spreadsheet columns', () => {
  it('adds ai_category, tags and seo_keywords next to the shop\'s own category', () => {
    const cols = columns(FIELDS, undefined, [item({ ai })]);
    const keys = cols.map((c) => c.key);
    expect(keys.slice(keys.indexOf('category'), keys.indexOf('category') + 4)).toEqual(['category', 'ai_category', 'tags', 'seo_keywords']);
    const row = Object.fromEntries(cols.map((c) => [c.key, c.get(item({ ai }))]));
    expect(row).toMatchObject({ category: 'Women, Bags', ai_category: 'Bags > Tote bags', tags: 'leather, tan', seo_keywords: 'tan leather tote, leather tote bag' });
  });
  it('leaves the columns out until something was suggested, and with the Category column off', () => {
    expect(columns(FIELDS, undefined, [item({})]).map((c) => c.key)).not.toContain('tags');
    expect(columns(['name', 'price'], undefined, [item({ ai })]).map((c) => c.key)).not.toContain('ai_category');
  });
  it('a variant row shows its product\'s tags', () => {
    const v = (size: string) => ({ options: [{ name: 'Size', value: size }], sku: `TT-${size}`, price: 3299, mrp: null, stock: null, image: null });
    const rows = variantRows([item({ ai, variants: [v('S'), v('M')] })]);
    expect(rows.map((r) => r.variant)).toEqual(['Size: S', 'Size: M']);
    const tags = columns(FIELDS, undefined, rows).find((c) => c.key === 'tags')!;
    expect(rows.every((r) => tags.get(r) === 'leather, tan')).toBe(true);
  });
});

describe('AI tags in the shop import files', () => {
  it('Shopify: Type is the AI category and Tags the AI tags', () => {
    const t = storeTable('shopify', [item({ ai })]);
    expect([cell(t, 0, 'Type'), cell(t, 0, 'Tags')]).toEqual(['Bags > Tote bags', 'leather, tan']);
  });
  it('Shopify without suggestions: the shop\'s category as before, no tags', () => {
    const t = storeTable('shopify', [item({})]);
    expect([cell(t, 0, 'Type'), cell(t, 0, 'Tags')]).toEqual(['Women, Bags', null]);
  });
  it('WooCommerce: Categories is the AI category (its ">" kept as WooCommerce\'s own levels) and a Tags column', () => {
    const t = storeTable('woocommerce', [item({ ai })]);
    expect(t.header.slice(t.header.indexOf('Categories'), t.header.indexOf('Categories') + 3)).toEqual(['Categories', 'Tags', 'Images']);
    expect([cell(t, 0, 'Categories'), cell(t, 0, 'Tags'), cell(t, 0, 'Images')]).toEqual(['Bags > Tote bags', 'leather, tan', 'https://cdn.example/1.jpg']);
  });
});
