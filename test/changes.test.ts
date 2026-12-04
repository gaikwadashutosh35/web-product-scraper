import { describe, expect, it } from 'vitest';
import { changeSummary, dropAlerts, withChange } from '../extension/src/changes.js';
import { columns, tableText } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';

const item = (price: number | null, o: Partial<ScrapedItem> = {}): ScrapedItem => ({
  at: 1, url: 'https://shop.example/p/1', sourceWebsite: 'shop.example', platform: 'shopify', name: 'Ring', sku: 'R-1', externalId: null,
  price, mrp: null, currency: 'INR', category: null, brand: null, description: null, images: [], videos: [], detail: false, code: null, status: 'collected', error: null, ...o,
});

describe('change detection', () => {
  it('marks a higher or lower price with the old one', () => {
    expect(withChange(item(150), item(120), true)).toMatchObject({ change: 'up', prevPrice: 120 });
    expect(withChange(item(99), item(120), true)).toMatchObject({ change: 'down', prevPrice: 120 });
  });
  it('an unchanged or unknown price is "same", with no old price', () => {
    expect(withChange(item(120), item(120), true)).toMatchObject({ change: 'same', prevPrice: null });
    expect(withChange(item(null), item(120), true)).toMatchObject({ change: 'same', prevPrice: null });
  });
  it('a product without an earlier row is new only on a shop already in the list', () => {
    expect(withChange(item(120), undefined, true).change).toBe('new');
    expect(withChange(item(120), undefined, false).change).toBeNull();
    expect(withChange(item(120), item(100, { status: 'failed' }), true).change).toBe('new');
  });
  it('a failed read is left alone', () => {
    expect(withChange(item(null, { status: 'failed' }), item(120), true).change).toBeUndefined();
  });
  it('summarises the run', () => {
    expect(changeSummary({ up: 2, down: 1, new: 3 })).toBe('2 prices up, 1 down, 3 new');
    expect(changeSummary({ up: 1, down: 0, new: 0 })).toBe('1 price up');
    expect(changeSummary({ up: 0, down: 0, new: 0 })).toBe('');
  });
  it('exports carry change and previous_price only when some row moved', () => {
    const moved = [withChange(item(150), item(120), true)];
    const still = [withChange(item(120), item(120), true)];
    const keys = (items: ScrapedItem[]) => columns(['name', 'price'], undefined, items).map((c) => c.key);
    expect(keys(moved)).toEqual(expect.arrayContaining(['change', 'previous_price']));
    expect(keys(still)).not.toContain('change');
  });
});

describe('copy table', () => {
  it('writes a header and one tab-separated row per product, tabs and line breaks inside cells flattened', () => {
    const t = tableText([item(120, { name: 'Ring\twith\ntab' })], ['name', 'price']);
    const lines = t.split('\n');
    expect(lines[0].split('\t')).toEqual(expect.arrayContaining(['name', 'price']));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('Ring with tab');
    expect(lines[1].split('\t')).toContain('120');
  });
});

describe('price-drop alert', () => {
  it('keeps drops of at least the percent, biggest first', () => {
    const d = [{ name: 'A', prev: 100, price: 95 }, { name: 'B', prev: 200, price: 150 }, { name: 'C', prev: 100, price: 90 }];
    expect(dropAlerts(d, 10).map((x) => [x.name, x.pct])).toEqual([['B', 25], ['C', 10]]);
    expect(dropAlerts(d, 30)).toEqual([]);
  });
});
