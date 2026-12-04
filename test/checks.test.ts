import { describe, expect, it } from 'vitest';
import { checkRows, checkSummary } from '../extension/src/checks.js';
import { variantRows } from '../extension/src/exports.js';
import { DEFAULT_FIELDS } from '../extension/src/record.js';
import type { ScrapedItem } from '../extension/src/types.js';

const item = (n: number, o: Partial<ScrapedItem> = {}): ScrapedItem => ({
  at: n, url: `https://shop.example/p/${n}`, sourceWebsite: 'shop.example', platform: 'generic', name: `Ring ${n}`, sku: `R-${n}`, externalId: null,
  price: 100 * n, mrp: null, currency: 'INR', category: null, brand: null, description: null, images: [`https://cdn.example/${n}.jpg`],
  videos: [], detail: true, code: null, status: 'collected', error: null, ...o,
});
const fields = [...DEFAULT_FIELDS];

describe('export check (1.8.0): rows worth a look before downloading', () => {
  it('passes a complete row', () => {
    expect(checkRows([item(1)], fields)).toEqual({ issues: [[]], noSku: 0 });
  });

  it('flags a row without a name, a price or a photo; a price of 0 is a price', () => {
    const c = checkRows([item(1, { name: null }), item(2, { price: null }), item(3, { images: [] }), item(4, { price: 0 })], fields);
    expect(c.issues).toEqual([['no name'], ['no price'], ['no photo'], []]);
  });

  it('flags the same SKU on different products, not on the size and colour rows of one product', () => {
    const c = checkRows([item(1, { sku: 'X-1' }), item(2, { sku: 'X-1' }), item(3)], fields);
    expect(c.issues).toEqual([['same SKU as another product'], ['same SKU as another product'], []]);
    const shirt = item(5, { sku: 'S-5', variants: [{ options: [{ name: 'Size', value: 'S' }], sku: null, price: null, mrp: null, stock: null, image: null }, { options: [{ name: 'Size', value: 'M' }], sku: null, price: null, mrp: null, stock: null, image: null }] } as Partial<ScrapedItem>);
    expect(checkRows(variantRows([shirt]), fields).issues).toEqual([[], []]);
  });

  it('only counts rows without a SKU, never flags them', () => {
    expect(checkRows([item(1, { sku: null }), item(2, { sku: '' }), item(3)], fields)).toEqual({ issues: [[], [], []], noSku: 2 });
  });

  it('adds the fields marked for review, without repeating a missing one', () => {
    const c = checkRows([item(1, { review: ['brand'], brand: 'Aurum' }), item(2, { review: ['price'], price: null }), item(3, { review: ['price', 'name'] })], [...fields, 'brand']);
    expect(c.issues).toEqual([['check brand'], ['no price'], ['check price, name']]);
  });

  it('leaves out the columns the user does not keep', () => {
    const keep = fields.filter((f) => f !== 'price' && f !== 'sku' && f !== 'brand');
    expect(checkRows([item(1, { price: null, sku: null, review: ['brand'] })], keep)).toEqual({ issues: [[]], noSku: 0 });
  });

  it('sums it up in one line', () => {
    expect(checkSummary(checkRows([item(1), item(2)], fields))).toBe('2 rows · none need a look.');
    expect(checkSummary(checkRows([item(1, { price: null, sku: null }), item(2, { sku: 'X' }), item(3, { sku: 'X', images: [] }), item(4)], fields)))
      .toBe('4 rows · 3 need a look: 1 without a price, 1 without a photo, 2 with the same SKU as another product · 1 without SKU.');
    expect(checkSummary(checkRows([item(1, { name: null, review: ['brand'], brand: 'A' })], [...fields, 'brand']))).toBe('1 row · 1 needs a look: 1 without a name, 1 with a value to check.');
  });
});
