import { describe, expect, it } from 'vitest';
import { applyView, emptyView, exportRows, pickRows, forExport, markupPrice, pageOf, parseMarkup, withYourPrice, activeFilters, valueOptions } from '../extension/src/view.js';
import { assignCodes, columns, rows } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';

const item = (n: number, o: Partial<ScrapedItem> = {}): ScrapedItem => ({
  at: n, url: `https://shop.example/p/${n}`, sourceWebsite: 'shop.example', platform: 'shopify', name: `Ring ${n}`, sku: `R-${n}`, externalId: null,
  price: n * 100, mrp: null, currency: 'INR', category: 'Rings', brand: null, description: null, images: [], videos: [], detail: false, code: null, status: 'collected', error: null, ...o,
});

describe('table view (1.3)', () => {
  const items = [item(1, { name: 'Gold Ring', brand: 'Aurum' }), item(2, { name: 'Silver Ring' }), item(3, { name: 'Gold Necklace', price: null }), item(4, { name: 'Pearl Ring', brand: 'Oceana' })];

  it('hides removed products', () => {
    expect(applyView(items, new Set([items[1].url]), emptyView()).map((i) => i.sku)).toEqual(['R-1', 'R-3', 'R-4']);
  });

  it('searches every column, any case', () => {
    expect(applyView(items, new Set(), { ...emptyView(), search: 'GOLD' }).map((i) => i.sku)).toEqual(['R-1', 'R-3']);
    expect(applyView(items, new Set(), { ...emptyView(), search: 'oceana' }).map((i) => i.sku)).toEqual(['R-4']);
  });

  it('filters text by "contains", numbers by a range, and any column by has-value / empty', () => {
    const v = (filters: Record<string, object>) => ({ ...emptyView(), filters });
    expect(applyView(items, new Set(), v({ name: { contains: 'ring' } })).map((i) => i.sku)).toEqual(['R-1', 'R-2', 'R-4']);
    expect(applyView(items, new Set(), v({ price: { min: 150, max: 400 } })).map((i) => i.sku)).toEqual(['R-2', 'R-4']); // no price: out
    expect(applyView(items, new Set(), v({ brand: { presence: 'has' } })).map((i) => i.sku)).toEqual(['R-1', 'R-4']);
    expect(applyView(items, new Set(), v({ brand: { presence: 'empty' } })).map((i) => i.sku)).toEqual(['R-2', 'R-3']);
    expect(applyView(items, new Set(), v({ name: { contains: 'ring' }, brand: { presence: 'has' } })).map((i) => i.sku)).toEqual(['R-1', 'R-4']);
    expect(activeFilters(v({ name: { contains: '  ' }, price: { min: null, max: null, presence: 'any' } }))).toBe(0);
  });

  it('sorts up and down, keeping empty values last either way', () => {
    const asc = applyView(items, new Set(), { ...emptyView(), sort: { key: 'price', dir: 1 } }).map((i) => i.sku);
    const desc = applyView(items, new Set(), { ...emptyView(), sort: { key: 'price', dir: -1 } }).map((i) => i.sku);
    expect(asc).toEqual(['R-1', 'R-2', 'R-4', 'R-3']);
    expect(desc).toEqual(['R-4', 'R-2', 'R-1', 'R-3']);
    expect(applyView(items, new Set(), { ...emptyView(), sort: { key: 'name', dir: 1 } }).map((i) => i.name)).toEqual(['Gold Necklace', 'Gold Ring', 'Pearl Ring', 'Silver Ring']);
  });

  it('numbers codes over the shown rows without gaps, in the order the file is written', () => {
    const shown = applyView(items, new Set([items[1].url]), { ...emptyView(), sort: { key: 'price', dir: -1 } });
    // page table and sorted list: the file follows the screen
    const input = forExport(shown, { pageTable: false, sorted: true });
    const codes = assignCodes(input, 'XX')!;
    expect(shown.map((it) => codes.get(it.url))).toEqual(['XX-001', 'XX-002', 'XX-003']);
    const cols = columns(['name', 'price'], codes, input);
    expect(rows(input, cols).map((r) => r[0])).toEqual(['XX-001', 'XX-002', 'XX-003']);
    expect(rows(input, cols).map((r) => r[1])).toEqual(['Pearl Ring', 'Gold Ring', 'Gold Necklace']);
    // the unsorted scraped list keeps its oldest-first files
    expect(forExport(shown, { pageTable: false, sorted: false })).toBe(shown);
  });
});

describe('price markup (1.3)', () => {
  it('adds a percentage or an amount and rounds up to a whole unit', () => {
    expect(markupPrice(100, { kind: 'pct', value: 10 })).toBe(110); // not 111: 100 * 1.1 = 110.00000000000001
    expect(markupPrice(99, { kind: 'pct', value: 30 })).toBe(129); // 128.7
    expect(markupPrice(40, { kind: 'amt', value: 50 })).toBe(90);
    expect(markupPrice(38.5, { kind: 'amt', value: 10 })).toBe(49);
    expect(markupPrice(null, { kind: 'pct', value: 30 })).toBeNull();
    expect(markupPrice(100, { kind: 'off', value: 30 })).toBeNull();
  });

  it('reads saved settings safely', () => {
    expect(parseMarkup({ kind: 'pct', value: 25 })).toEqual({ kind: 'pct', value: 25 });
    expect(parseMarkup({ kind: 'pct', value: -5 })).toEqual({ kind: 'pct', value: 0 });
    expect(parseMarkup('nonsense')).toEqual({ kind: 'off', value: 0 });
  });

  it('adds a your_price column to the exports only when a markup is set', () => {
    const list = [item(1), item(2)];
    expect(columns(['name', 'price'], undefined, withYourPrice(list, { kind: 'off', value: 0 })).map((c) => c.key)).not.toContain('your_price');
    const marked = withYourPrice(list, { kind: 'pct', value: 30 });
    const cols = columns(['name', 'price'], undefined, marked);
    expect(cols.map((c) => c.key).slice(0, 3)).toEqual(['name', 'price', 'your_price']);
    expect(rows(marked, cols).map((r) => r[2])).toEqual([260, 130]); // files are oldest first
  });
});

describe('value lists in the filters (1.3)', () => {
  const list = [
    item(1, { brand: 'Aurum', category: 'Rings' }), item(2, { brand: 'Aurum', category: 'Chains' }), item(3, { brand: 'Oceana', category: 'Rings' }),
    item(4, { brand: 'Oceana', category: 'Rings', price: 900 }), item(5, { brand: null, category: 'Bangles' }),
  ];

  it('ticking several values keeps rows with any of them', () => {
    const v = { ...emptyView(), filters: { category: { values: ['Rings', 'Bangles'] } } };
    expect(applyView(list, new Set(), v).map((i) => i.sku)).toEqual(['R-1', 'R-3', 'R-4', 'R-5']);
    expect(activeFilters(v)).toBe(1);
  });

  it('lists each value with its count, most frequent first, over the rows the other filters leave', () => {
    expect(valueOptions(list, new Set(), emptyView(), 'category')).toEqual([{ value: 'Rings', count: 3 }, { value: 'Bangles', count: 1 }, { value: 'Chains', count: 1 }]);
    // price under 500 leaves out item 4: Rings drops to 2
    const cheap = { ...emptyView(), filters: { price: { max: 500 } } };
    expect(valueOptions(list, new Set(), cheap, 'category')).toEqual([{ value: 'Rings', count: 2 }, { value: 'Bangles', count: 1 }, { value: 'Chains', count: 1 }]);
    // its own ticks do not narrow its own list; a ticked value that no row has any more stays, with 0
    const own = { ...emptyView(), filters: { brand: { values: ['Aurum', 'Gone'] } } };
    expect(valueOptions(list, new Set(), own, 'brand')).toEqual([{ value: 'Aurum', count: 2 }, { value: 'Oceana', count: 2 }, { value: 'Gone', count: 0 }]);
    // removed products are not counted
    expect(valueOptions(list, new Set([list[0].url]), emptyView(), 'brand')).toEqual([{ value: 'Oceana', count: 2 }, { value: 'Aurum', count: 1 }]);
  });

  it('keeps the "contains" box for columns whose values hardly repeat, and for very long lists', () => {
    expect(valueOptions(list, new Set(), emptyView(), 'name')).toBeNull(); // five different names
    expect(valueOptions(list, new Set(), emptyView(), 'price')).toBeNull(); // numbers keep min-max
    const many = Array.from({ length: 60 }, (_, i) => item(i + 1, { brand: `Brand ${i}` }));
    expect(valueOptions(many, new Set(), emptyView(), 'brand')).toBeNull(); // more than 50 brands
    expect(valueOptions(list, new Set(), emptyView(), 'website')).toEqual([{ value: 'shop.example', count: 5 }]); // always a list
  });
});

describe('table pages and ticked rows (1.4)', () => {
  it('cuts the rows into pages and keeps the asked page inside them', () => {
    expect(pageOf(60, 0, 25)).toEqual({ page: 0, pages: 3, from: 0, to: 25 });
    expect(pageOf(60, 2, 25)).toEqual({ page: 2, pages: 3, from: 50, to: 60 });
    expect(pageOf(60, 9, 25)).toEqual({ page: 2, pages: 3, from: 50, to: 60 }); // rows went away: last page
    expect(pageOf(0, 3, 10)).toEqual({ page: 0, pages: 1, from: 0, to: 0 });
  });

  it('exports the ticked rows that are shown, or every shown row when none is ticked', () => {
    const shown = [item(1), item(2), item(3)];
    expect(exportRows(shown, new Set()).map((i) => i.sku)).toEqual(['R-1', 'R-2', 'R-3']);
    expect(exportRows(shown, new Set([shown[2].url, shown[0].url])).map((i) => i.sku)).toEqual(['R-1', 'R-3']); // in the shown order
    expect(exportRows(shown, new Set(['https://shop.example/p/99'])).map((i) => i.sku)).toEqual(['R-1', 'R-2', 'R-3']); // ticked row filtered out
  });

  it('step 4 picks the rows: the ticked ones (else all), all of them, or only the changed ones', () => {
    const shown = [{ ...item(1), change: 'down' as const }, { ...item(2), change: 'same' as const }, { ...item(3), change: 'new' as const }, { ...item(4), change: 'up' as const }, item(5)];
    const ticked = new Set([shown[1].url]);
    expect(pickRows(shown, ticked, 'auto').map((i) => i.sku)).toEqual(['R-2']);
    expect(pickRows(shown, new Set(), 'auto').map((i) => i.sku)).toEqual(['R-1', 'R-2', 'R-3', 'R-4', 'R-5']);
    expect(pickRows(shown, ticked, 'all').map((i) => i.sku)).toEqual(['R-1', 'R-2', 'R-3', 'R-4', 'R-5']);
    expect(pickRows(shown, ticked, 'changed').map((i) => i.sku)).toEqual(['R-1', 'R-3', 'R-4']);
  });
});
