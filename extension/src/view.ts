// What a table shows and what its exports contain: removed rows out, then search, column filters and sort,
// plus the optional price markup. Both tables (step 1 and the scraped list) and every export go through here,
// so what you see is what you get, codes included.
import type { ScrapedItem } from './types.js';

export type ColKind = 'text' | 'number';

/** Filterable / sortable columns, by the grid's column key. Thumbnails and the code column are not filterable. */
export const VIEW_COLS: Record<string, { kind: ColKind; get: (it: ScrapedItem) => string | number | null }> = {
  name: { kind: 'text', get: (it) => it.name },
  variant: { kind: 'text', get: (it) => it.variant ?? null },
  sku: { kind: 'text', get: (it) => it.sku },
  price: { kind: 'number', get: (it) => it.price },
  your_price: { kind: 'number', get: (it) => it.yourPrice ?? null },
  mrp: { kind: 'number', get: (it) => it.mrp ?? null },
  currency: { kind: 'text', get: (it) => it.currency },
  category: { kind: 'text', get: (it) => it.category },
  ai_category: { kind: 'text', get: (it) => (it.of ?? it).ai?.category || null },
  tags: { kind: 'text', get: (it) => (it.of ?? it).ai?.tags.join(', ') || null },
  brand: { kind: 'text', get: (it) => it.brand ?? null },
  stock: { kind: 'text', get: (it) => it.stock ?? null },
  rating: { kind: 'number', get: (it) => it.rating ?? null },
  reviews: { kind: 'number', get: (it) => it.reviewCount ?? null },
  reviews_read: { kind: 'number', get: (it) => (it.of ?? it).reviews?.length || null },
  description: { kind: 'text', get: (it) => it.description },
  image_count: { kind: 'number', get: (it) => it.images.length },
  videos: { kind: 'number', get: (it) => it.videos.length },
  url: { kind: 'text', get: (it) => it.url },
  website: { kind: 'text', get: (it) => it.sourceWebsite },
  platform: { kind: 'text', get: (it) => it.platform },
  external_id: { kind: 'text', get: (it) => it.externalId },
};

export interface Filter {
  /** text columns: the value contains this (any case) */
  contains?: string;
  /** text columns with a value list: the value is one of these (ticked in the list) */
  values?: string[];
  /** number columns: inclusive range; null = open */
  min?: number | null;
  max?: number | null;
  /** every column: any value, only rows with a value, only empty ones */
  presence?: 'any' | 'has' | 'empty';
}

export interface ViewState {
  search: string;
  filters: Record<string, Filter>;
  /** null = the table's own order */
  sort: { key: string; dir: 1 | -1 } | null;
}

export const emptyView = (): ViewState => ({ search: '', filters: {}, sort: null });

const isEmpty = (v: string | number | null) => v === null || v === undefined || v === '';

export function filterActive(f: Filter | undefined): boolean {
  if (!f) return false;
  return Boolean(f.contains?.trim()) || Boolean(f.values?.length) || (f.min !== null && f.min !== undefined) || (f.max !== null && f.max !== undefined) || (f.presence !== undefined && f.presence !== 'any');
}

/** How many columns have a filter on (search not counted). */
export const activeFilters = (v: ViewState) => Object.values(v.filters).filter(filterActive).length;

function matches(it: ScrapedItem, key: string, f: Filter): boolean {
  const col = VIEW_COLS[key];
  if (!col) return true;
  const v = col.get(it);
  if (f.presence === 'has' && isEmpty(v)) return false;
  if (f.presence === 'empty' && !isEmpty(v)) return false;
  if (col.kind === 'text' && f.values?.length && (isEmpty(v) || !f.values.includes(String(v)))) return false;
  if (col.kind === 'text' && f.contains?.trim()) {
    if (isEmpty(v) || !String(v).toLowerCase().includes(f.contains.trim().toLowerCase())) return false;
  }
  if (col.kind === 'number') {
    const hasMin = f.min !== null && f.min !== undefined, hasMax = f.max !== null && f.max !== undefined;
    if ((hasMin || hasMax) && typeof v !== 'number') return false;
    if (hasMin && (v as number) < (f.min as number)) return false;
    if (hasMax && (v as number) > (f.max as number)) return false;
  }
  return true;
}

function searchHit(it: ScrapedItem, q: string): boolean {
  return Object.values(VIEW_COLS).some((c) => { const v = c.get(it); return !isEmpty(v) && String(v).toLowerCase().includes(q); });
}

/**
 * The rows a table shows, in the order it shows them: removed products out, then the search, the column filters
 * and the sort. Sorting is stable; empty values always go last, whichever the direction.
 */
export function applyView(items: ScrapedItem[], removed: ReadonlySet<string>, v: ViewState): ScrapedItem[] {
  const q = v.search.trim().toLowerCase();
  const filters = Object.entries(v.filters).filter(([, f]) => filterActive(f));
  const out = items.filter((it) => !removed.has(it.url) && (!q || searchHit(it, q)) && filters.every(([k, f]) => matches(it, k, f)));
  const col = v.sort && VIEW_COLS[v.sort.key];
  if (!v.sort || !col) return out;
  const dir = v.sort.dir;
  return out
    .map((it, i) => ({ it, i, v: col.get(it) }))
    .sort((a, b) => {
      const ea = isEmpty(a.v), eb = isEmpty(b.v);
      if (ea || eb) return ea === eb ? a.i - b.i : ea ? 1 : -1;
      const c = col.kind === 'number' ? (a.v as number) - (b.v as number) : String(a.v).localeCompare(String(b.v), undefined, { sensitivity: 'base', numeric: true });
      return c ? c * dir : a.i - b.i;
    })
    .map((x) => x.it);
}

/** Columns whose values repeat by nature: they always get a value list (when not too many values). */
const LIST_COLS = new Set(['category', 'brand', 'website', 'currency', 'platform']);
export const MAX_LIST_VALUES = 50;

/**
 * The values to tick in a text column's filter, each with how many rows have it, or null when the column should
 * keep the "contains" box instead: more than MAX_LIST_VALUES values, or (outside LIST_COLS) values that hardly
 * repeat, like names or SKUs. Counted over the rows left by the search and the OTHER columns' filters, as in
 * Excel; values ticked earlier stay in the list (count 0) so they can be unticked. Most frequent first.
 */
export function valueOptions(items: ScrapedItem[], removed: ReadonlySet<string>, v: ViewState, key: string): Array<{ value: string; count: number }> | null {
  const col = VIEW_COLS[key];
  if (!col || col.kind !== 'text') return null;
  const kept = items.filter((it) => !removed.has(it.url));
  const all = kept.map((it) => col.get(it)).filter((x) => !isEmpty(x)).map(String);
  const distinct = new Set(all);
  if (!distinct.size || distinct.size > MAX_LIST_VALUES) return null;
  if (!LIST_COLS.has(key) && distinct.size > 0.6 * all.length) return null;
  const others: ViewState = { ...v, filters: Object.fromEntries(Object.entries(v.filters).filter(([k]) => k !== key)), sort: null };
  const counts = new Map<string, number>();
  for (const it of applyView(kept, new Set(), others)) { const x = col.get(it); if (!isEmpty(x)) counts.set(String(x), (counts.get(String(x)) ?? 0) + 1); }
  for (const picked of v.filters[key]?.values ?? []) if (!counts.has(picked)) counts.set(picked, 0);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/**
 * Rows in the order the files are written. The exports write their input reversed (the scraped list is kept
 * newest first and the files are oldest first), so this hands them the shown rows such that the file follows
 * the screen: always for the page table (step 1), and for the scraped list once it is sorted.
 */
export function forExport(shown: ScrapedItem[], opts: { pageTable: boolean; sorted: boolean }): ScrapedItem[] {
  return opts.pageTable || opts.sorted ? [...shown].reverse() : shown;
}

// ---- pages and ticked rows -----------------------------------------------------------------------------------
export const PAGE_SIZES = [10, 25, 50, 100];

/** The page of `total` rows to show: the asked page, clamped to the last one, and its rows [from, to). */
export function pageOf(total: number, page: number, size: number): { page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(0, page), pages - 1);
  return { page: p, pages, from: p * size, to: Math.min(total, (p + 1) * size) };
}

/** The shown rows that are ticked; when none of them is, every shown row (what the exports and codes take). */
export function exportRows(shown: ScrapedItem[], ticked: ReadonlySet<string>): ScrapedItem[] {
  const picked = shown.filter((it) => ticked.has(it.url));
  return picked.length ? picked : shown;
}

/** Step 4's rows (1.10.2): 'auto' = the ticked rows, or all when none is ticked; 'all' ignores the ticks;
 *  'changed' = the products whose price went up or down, or that are new since the last read. */
export type RowsPick = 'auto' | 'all' | 'changed';
export function pickRows(shown: ScrapedItem[], ticked: ReadonlySet<string>, pick: RowsPick): ScrapedItem[] {
  if (pick === 'all') return shown;
  if (pick === 'changed') return shown.filter((it) => it.change === 'up' || it.change === 'down' || it.change === 'new');
  return exportRows(shown, ticked);
}

// ---- price markup ------------------------------------------------------------------------------------------
export interface Markup { kind: 'off' | 'pct' | 'amt'; value: number }

/** The shop's price plus the markup, rounded up to a whole unit; null when there is no price or no markup. */
export function markupPrice(price: number | null, m: Markup): number | null {
  if (price === null || price === undefined || !Number.isFinite(price) || m.kind === 'off' || !(m.value > 0)) return null;
  const raw = m.kind === 'pct' ? price * (1 + m.value / 100) : price + m.value;
  return Math.ceil(Math.round(raw * 100) / 100); // 100 * 1.1 is 110.00000000000001: round the cents first
}

/** The items with `yourPrice` filled in (or cleared when the markup is off). */
export function withYourPrice(items: ScrapedItem[], m: Markup): ScrapedItem[] {
  return items.map((it) => ({ ...it, yourPrice: markupPrice(it.price, m) }));
}

export function parseMarkup(raw: unknown): Markup {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Partial<Markup>;
  const kind = o.kind === 'pct' || o.kind === 'amt' ? o.kind : 'off';
  const value = typeof o.value === 'number' && Number.isFinite(o.value) && o.value > 0 ? o.value : 0;
  return { kind, value };
}
