// Export of the scraped list: columns follow the ticked fields; files go through Chrome's download manager.
import type { FieldKey, ScrapedItem } from './types.js';
import { csv, xlsx, zipStored, type Cell } from './xlsx.js';
import { MAX_REVIEWS } from './aitags.js';

export const MAX_IMAGE_COLUMNS = 12;
export const MAX_VIDEO_COLUMNS = 4;

export interface Column { key: string; label: string; get: (it: ScrapedItem) => Cell }

/** AI descriptions (1.14.0): the user's own edit first, then Claude's, then the shop's (a variant row: its product's). */
export const descriptionOf = (it: ScrapedItem): string | null => {
  const p = it.of ?? it;
  return p.edits?.description !== undefined ? p.description : p.aiDescription || p.description;
};

/**
 * Optional codes for the list: `<PREFIX>-001`, `-002`, … numbered from the oldest record (the order of the files),
 * or in the given order when `inOrder` is set (the Data Setup grid shows the page's order). Empty prefix = no codes.
 */
export function assignCodes(items: ScrapedItem[], prefix: string, inOrder = false): Map<string, string> | undefined {
  const p = prefix.trim().toUpperCase();
  if (!p) return undefined;
  const ordered = inOrder ? items : chronological(items);
  return new Map(ordered.map((it, i) => [it.url, `${p}-${String(i + 1).padStart(3, '0')}`]));
}

/** Spreadsheet columns for the ticked fields: the optional code first, then the fields in sidebar order, then bookkeeping. */
/** Columns that are always written when their field is ticked; every other column appears only when at least one row has data for it. */
const ALWAYS = new Set(['code', 'name', 'price', 'product_url', 'scraped_at', 'status']);

/**
 * The header follows the data: a field's column is included only when the user kept it AND some row on this
 * site actually has a value (Amazon has no brand, Flipkart cards have no MRP, most shops have no videos), and
 * there are exactly as many image / video columns as the widest row needs. Given no rows (an empty list), the
 * full header for the kept fields is written.
 */
export function columns(fields: FieldKey[], codes?: Map<string, string>, items?: ScrapedItem[]): Column[] {
  const keep = new Set(fields);
  const has = (get: (it: ScrapedItem) => Cell) => !items || items.length === 0 || items.some((it) => { const v = get(it); return v !== null && v !== undefined && v !== ''; });
  const cols: Column[] = codes ? [{ key: 'code', label: 'code', get: (it) => codes.get(it.url) ?? null }] : [];
  const add = (key: string, get: (it: ScrapedItem) => Cell) => { if (ALWAYS.has(key) || has(get)) cols.push({ key, label: key, get }); };
  if (keep.has('name')) add('name', (it) => it.name);
  if (keep.has('variants')) add('variant', (it) => it.variant ?? null);
  if (keep.has('sku')) add('sku', (it) => it.sku);
  if (keep.has('price')) add('price', (it) => it.price);
  if (keep.has('price')) add('your_price', (it) => it.yourPrice ?? null); // only when a markup is set (Settings)
  if (keep.has('price')) add('change', (it) => it.change && it.change !== 'same' ? it.change : null); // after a re-run: up / down / new
  if (keep.has('price')) add('previous_price', (it) => it.prevPrice ?? null);
  if (keep.has('mrp')) add('mrp', (it) => it.mrp ?? null);
  if (keep.has('currency')) add('currency', (it) => it.currency);
  if (keep.has('category')) add('category', (it) => it.category);
  // AI tags (1.11.0): only when suggested, so the columns stay away until then
  if (keep.has('category')) add('ai_category', (it) => (it.of ?? it).ai?.category || null);
  if (keep.has('category')) add('tags', (it) => (it.of ?? it).ai?.tags.join(', ') || null);
  if (keep.has('category')) add('seo_keywords', (it) => (it.of ?? it).ai?.seo.join(', ') || null);
  if (keep.has('brand')) add('brand', (it) => it.brand ?? null);
  if (keep.has('stock')) add('stock', (it) => it.stock ?? null);
  if (keep.has('rating')) add('rating', (it) => it.rating ?? null);
  if (keep.has('rating')) add('reviews', (it) => it.reviewCount ?? null);
  if (keep.has('rating')) add('reviews_read', (it) => (it.of ?? it).reviews?.length || null); // 1.12.0: reviews read from the page
  if (keep.has('description')) add('description', (it) => it.description);
  if (keep.has('description')) add('ai_description', (it) => (it.of ?? it).aiDescription || null);
  if (keep.has('images')) {
    const n = items?.length ? Math.min(MAX_IMAGE_COLUMNS, Math.max(0, ...items.map((it) => it.images.length))) : MAX_IMAGE_COLUMNS;
    if (!items?.length || n > 0) cols.push({ key: 'image_count', label: 'image_count', get: (it) => it.images.length });
    for (let i = 0; i < n; i++) cols.push({ key: `image_${i + 1}`, label: `image_${i + 1}`, get: (it) => it.images[i] ?? '' });
  }
  if (keep.has('videos')) {
    const n = items?.length ? Math.min(MAX_VIDEO_COLUMNS, Math.max(0, ...items.map((it) => it.videos.length))) : MAX_VIDEO_COLUMNS;
    if (!items?.length || n > 0) cols.push({ key: 'video_count', label: 'video_count', get: (it) => it.videos.length });
    for (let i = 0; i < n; i++) cols.push({ key: `video_${i + 1}`, label: `video_${i + 1}`, get: (it) => it.videos[i] ?? '' });
  }
  if (keep.has('url')) add('product_url', (it) => it.url);
  if (keep.has('sourceWebsite')) add('source_website', (it) => it.sourceWebsite);
  if (keep.has('platform')) add('platform', (it) => it.platform);
  if (keep.has('externalId')) add('external_id', (it) => it.externalId);
  add('scraped_at', (it) => new Date(it.at).toISOString());
  add('status', (it) => it.status);
  add('needs_review', (it) => (it.review?.length ? it.review.join(' ') : ''));
  add('error', (it) => it.error);
  return cols;
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

export async function download(bytes: Uint8Array | string, type: string, filename: string): Promise<void> {
  const part = typeof bytes === 'string' ? bytes : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const url = URL.createObjectURL(new Blob([part], { type }));
  try {
    await chrome.downloads.download({ url, filename, saveAs: true, conflictAction: 'uniquify' });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

/** Oldest first in the files (the sidebar shows newest first). */
/** Oldest first (the list is newest first); a product's variant rows keep their own order. */
export const chronological = (items: ScrapedItem[]) => {
  const groups: ScrapedItem[][] = [];
  for (const it of items) { const g = groups[groups.length - 1]; if (g && it.of && g[0]!.url === it.url) g.push(it); else groups.push([it]); }
  return groups.reverse().flat();
};

export const rows = (items: ScrapedItem[], cols: Column[]): Cell[][] => chronological(items).map((it) => cols.map((c) => c.get(it)));

export function exportXlsx(items: ScrapedItem[], fields: FieldKey[], codePrefix = ''): Promise<void> {
  const cols = columns(fields, assignCodes(items, codePrefix), items);
  return download(xlsx('Products', cols.map((c) => c.label), rows(items, cols)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `scraped-products-${stamp()}.xlsx`);
}

export function exportCsv(items: ScrapedItem[], fields: FieldKey[], codePrefix = ''): Promise<void> {
  const cols = columns(fields, assignCodes(items, codePrefix), items);
  return download(csv(cols.map((c) => c.label), rows(items, cols)), 'text/csv;charset=utf-8', `scraped-products-${stamp()}.csv`);
}

// ---- store import: a file Shopify or WooCommerce imports as products ---------------------------------------
export type StoreKind = 'shopify' | 'woocommerce';
const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Plain text to simple HTML: blank lines make paragraphs, single line breaks stay. */
const toHtml = (s: string | null) => (s ? s.split(/\n\s*\n/).map((p) => `<p>${escHtml(p.trim()).replace(/\n/g, '<br>')}</p>`).join('') : '');
const slug = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

/**
 * Rows in the shop's own import format (Shopify's current product CSV headers; WooCommerce's built-in importer
 * columns). Every product goes in as a draft, at the price shown here (your price when a markup is on), with
 * the list price as compare-at / regular price only when it is above that. Products without a name are left out.
 */
export function storeTable(kind: StoreKind, items: ScrapedItem[], codePrefix = ''): { header: string[]; rows: Cell[][]; skipped: number; products: number } {
  const codes = assignCodes(items, codePrefix);
  const usable = chronological(items).filter((it) => it.name && it.status !== 'failed');
  // a product's variant rows (one row per variant, see variantRows) stay together as one product
  const groups: ScrapedItem[][] = [];
  for (const it of usable) { const g = groups[groups.length - 1]; if (g && it.of && g[0]!.url === it.url) g.push(it); else groups.push([it]); }
  const skipped = productsOf(items).length - groups.length;
  const sell = (it: ScrapedItem) => it.yourPrice ?? it.price;
  const listPrice = (it: ScrapedItem) => (it.mrp !== null && it.mrp !== undefined && sell(it) !== null && it.mrp > sell(it)! ? it.mrp : null);
  const sku = (it: ScrapedItem) => (it.of ? it.sku : codes?.get(it.url) ?? it.sku);
  // option names in the product's own order (at most 3, the limit of both shops)
  const optionNames = (g: ScrapedItem[]) => [...new Set(g.flatMap((it) => (it.variantOptions ?? []).map((o) => o.name)))].slice(0, 3);
  const optionValue = (it: ScrapedItem, name: string) => it.variantOptions?.find((o) => o.name === name)?.value ?? null;
  const base = (it: ScrapedItem) => it.of ?? it;
  // AI tags (1.11.0): the suggested category, when there is one, is what the shop files the product under
  const categoryOf = (it: ScrapedItem) => base(it).ai?.category || it.category;
  const tagsOf = (it: ScrapedItem) => base(it).ai?.tags.join(', ') || null;
  if (kind === 'woocommerce') {
    const header = ['Type', 'SKU', 'Parent', 'Name', 'Published', 'Description', 'In stock?', 'Regular price', 'Sale price', 'Categories', 'Tags', 'Images',
      'Attribute 1 name', 'Attribute 1 value(s)', 'Attribute 1 visible', 'Attribute 1 global', 'Attribute 2 name', 'Attribute 2 value(s)', 'Attribute 2 visible', 'Attribute 2 global', 'Attribute 3 name', 'Attribute 3 value(s)', 'Attribute 3 visible', 'Attribute 3 global'];
    const stockOf = (it: ScrapedItem) => (it.stock === 'out of stock' || it.stock === 'discontinued' ? 0 : it.stock === 'in stock' ? 1 : null);
    const prices = (it: ScrapedItem): Cell[] => { const list = listPrice(it); return [list ?? sell(it), list !== null ? sell(it) : null]; };
    const attrs = (names: string[], values: (n: string) => string | null, parent: boolean): Cell[] =>
      [0, 1, 2].flatMap((i) => (names[i] ? [names[i]!, values(names[i]!), parent ? 1 : null, parent ? 0 : null] : [null, null, null, null]));
    const rows: Cell[][] = [];
    for (const g of groups) {
      const p = base(g[0]!);
      const names = g[0]!.of ? optionNames(g) : [];
      if (!names.length) {
        const it = g[0]!;
        rows.push(['simple', sku(it), null, it.name, -1, descriptionOf(it) ? escHtml(descriptionOf(it)!) : null, stockOf(it), ...prices(it), categoryOf(it)?.replace(/,/g, ' ') ?? null, tagsOf(it), it.images.join(', '), ...attrs([], () => null, false)]);
        continue;
      }
      // a variable product, then one variation row per variant pointing at it through its SKU
      const parentSku = codes?.get(p.url) ?? p.sku ?? slug(p.name!);
      rows.push(['variable', parentSku, null, p.name, -1, descriptionOf(p) ? escHtml(descriptionOf(p)!) : null, null, null, null, categoryOf(p)?.replace(/,/g, ' ') ?? null, tagsOf(p), p.images.join(', '),
        ...attrs(names, (n) => [...new Set(g.map((it) => optionValue(it, n)).filter(Boolean))].join(', '), true)]);
      for (const it of g) rows.push(['variation', it.sku && it.sku !== parentSku ? it.sku : null, parentSku, `${p.name} - ${names.map((n) => optionValue(it, n)).filter(Boolean).join(', ')}`, 1, null, stockOf(it), ...prices(it), null, null, it.variantImage ?? null, ...attrs(names, (n) => optionValue(it, n), false)]);
    }
    return { header, rows, skipped, products: groups.length };
  }
  const header = ['Title', 'URL handle', 'Description', 'Vendor', 'Type', 'Tags', 'Published on online store', 'Status', 'SKU', 'Option1 name', 'Option1 value', 'Option2 name', 'Option2 value', 'Option3 name', 'Option3 value', 'Price', 'Compare-at price', 'Product image URL', 'Image position', 'Image alt text', 'Variant image URL'];
  const handles = shopifyHandles(items);
  const rows: Cell[][] = [];
  for (const g of groups) {
    const p = base(g[0]!);
    const handle = handles.get(p.url)!;
    const names = g[0]!.of ? optionNames(g) : [];
    // option name/value pairs: names on the first row only, values on every variant row
    const opts = (it: ScrapedItem, first: boolean): Cell[] => (names.length
      ? [0, 1, 2].flatMap((i) => (names[i] ? [first ? names[i]! : null, optionValue(it, names[i]!) ?? 'Any'] : [null, null]))
      : [first ? 'Title' : null, 'Default Title', null, null, null, null]);
    g.forEach((it, k) => {
      const first = k === 0;
      rows.push([first ? p.name : null, handle, first ? toHtml(descriptionOf(p)) : null, first ? p.brand ?? null : null, first ? categoryOf(p) : null, first ? tagsOf(p) : null, first ? 'FALSE' : null, first ? 'draft' : null,
        sku(it), ...opts(it, first), sell(it), listPrice(it), first ? p.images[0] ?? null : null, first && p.images.length ? 1 : null, first && p.images.length ? p.name : null, it.of ? it.variantImage ?? null : null]);
    });
    // further photos: one row each with only the handle and the image
    p.images.slice(1).forEach((u, i) => rows.push([null, handle, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, u, i + 2, null, null]));
  }
  return { header, rows, skipped, products: groups.length };
}

// ---- variants: one row per size / colour when "Variants" is ticked -----------------------------------------
/** "Size: M / Colour: Red" */
export const variantTitle = (options: Array<{ name: string; value: string }>) => options.map((o) => `${o.name}: ${o.value}`).join(' / ');

/**
 * Each product with variants becomes one row per variant: its own price, list price, SKU, stock and photo first,
 * everything else from the product. The row keeps the product in `of`, so the photo ZIP and the catalogue can
 * work per product (productsOf). Products without variants pass through unchanged.
 */
export function variantRows(items: ScrapedItem[]): ScrapedItem[] {
  return items.flatMap((it) => (it.variants?.length
    ? it.variants.map((v): ScrapedItem => ({
        ...it,
        variant: variantTitle(v.options) || null,
        variantOptions: v.options,
        variantImage: v.image,
        sku: v.sku ?? it.sku,
        price: v.price ?? it.price,
        mrp: v.price !== null ? v.mrp : it.mrp,
        stock: v.stock ?? it.stock ?? null,
        images: v.image ? [v.image, ...it.images.filter((u) => u !== v.image)] : it.images,
        of: it,
      }))
    : [it]));
}

/** One entry per product again (the product itself for variant rows), in the same order. */
export function productsOf(items: ScrapedItem[]): ScrapedItem[] {
  const seen = new Set<string>();
  const out: ScrapedItem[] = [];
  for (const it of items) { if (seen.has(it.url)) continue; seen.add(it.url); out.push(it.of ?? it); }
  return out;
}

export function exportStoreCsv(kind: StoreKind, items: ScrapedItem[], codePrefix = ''): Promise<void> {
  const t = storeTable(kind, items, codePrefix);
  return download(csv(t.header, t.rows), 'text/csv;charset=utf-8', `${kind}-import-${stamp()}.csv`);
}

/** Tab-separated rows with a header: what Google Sheets and Excel fill into cells when it is pasted. */
export function tableText(items: ScrapedItem[], fields: FieldKey[], codePrefix = ''): string {
  const cols = columns(fields, assignCodes(items, codePrefix), items);
  const cell = (v: Cell) => (v === null || v === undefined ? '' : String(v).replace(/[\t\r\n]+/g, ' '));
  return [cols.map((c) => c.label), ...rows(items, cols)].map((r) => r.map(cell).join('\t')).join('\n');
}

/** JSON: one object per product with the ticked fields only; images and videos as arrays. */
export function jsonRecords(items: ScrapedItem[], fields: FieldKey[], codePrefix = '', codes = assignCodes(items, codePrefix)): Array<Record<string, Cell | string[]>> {
  const cols = columns(fields, codes, items).filter((c) => !/^(?:image|video)_(?:\d+|count)$/.test(c.key));
  return chronological(items).map((it) => {
    const o: Record<string, Cell | string[]> = {};
    for (const c of cols) o[c.key] = c.get(it);
    if (fields.includes('images')) o.images = it.images;
    if (fields.includes('videos')) o.videos = it.videos;
    return o;
  });
}

// ---- reviews (1.12.0): one row per review read, with its product's code, name and link -----------------------
export const REVIEW_HEADER = ['code', 'product', 'product_url', 'stars', 'title', 'text', 'date', 'verified'];

export function reviewTable(items: ScrapedItem[], codePrefix = ''): { header: string[]; rows: Cell[][]; products: number } {
  const codes = assignCodes(items, codePrefix);
  const seen = new Set<string>();
  const out: Cell[][] = [];
  for (const it of chronological(items)) {
    const p = it.of ?? it;   // a product shown as size / colour rows: its reviews once
    if (seen.has(p.url) || !p.reviews?.length) continue;
    seen.add(p.url);
    for (const r of p.reviews) out.push([codes?.get(p.url) ?? null, p.name, p.url, r.stars, r.title, r.text, r.date, r.verified === null ? null : r.verified ? 'yes' : 'no', ...(r.photos ?? [])]);
  }
  // customer photos (1.13.0): photo_1 … as many columns as the review with the most, none when no review has one
  const n = out.reduce((m, row) => Math.max(m, row.length - REVIEW_HEADER.length), 0);
  for (const row of out) while (row.length < REVIEW_HEADER.length + n) row.push(null);
  return { header: [...REVIEW_HEADER, ...Array.from({ length: n }, (_, i) => `photo_${i + 1}`)], rows: out, products: seen.size };
}

/** AI review summaries (plan step 2): one row per summarised product. Reviews read and average stars are counted here, never by the AI. */
export function summaryTable(items: ScrapedItem[], sums: Array<{ url: string; summary: string; pros: string[]; cons: string[] }>, codePrefix = ''): { header: string[]; rows: Cell[][] } {
  const codes = assignCodes(items, codePrefix);
  const byUrl = new Map(items.map((it) => it.of ?? it).map((p) => [p.url, p]));
  const rows = sums.flatMap((s) => {
    const p = byUrl.get(s.url);
    if (!p) return [];
    const stars = (p.reviews ?? []).flatMap((r) => (r.stars === null ? [] : [r.stars]));
    const avg = stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : null;
    const used = Math.min(MAX_REVIEWS, (p.reviews ?? []).filter((r) => r.text?.trim()).length);   // what summaryBatches sent
    return [[codes?.get(p.url) ?? null, p.name, p.url, p.reviews?.length ?? 0, used, avg, s.summary, s.pros.join('; '), s.cons.join('; ')]];
  });
  return { header: ['code', 'product', 'product_url', 'reviews_read', 'reviews_summarised', 'average_stars', 'summary', 'pros', 'cons'], rows };
}

export function exportReviewSummary(items: ScrapedItem[], sums: Parameters<typeof summaryTable>[1], codePrefix = ''): Promise<void> {
  const t = summaryTable(items, sums, codePrefix);
  return download(xlsx('Review summary', t.header, t.rows), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `review-summary-${stamp()}.xlsx`);
}

/** Each product's Shopify handle, as the Shopify import file gives it (the name as a slug, -2, -3 … when taken), oldest first. */
export function shopifyHandles(items: ScrapedItem[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const it of chronological(items)) {
    const p = it.of ?? it;
    if (out.has(p.url) || !p.name || p.status === 'failed') continue;
    const root = slug(p.name) || slug(new URL(p.url).pathname.split('/').filter(Boolean).pop() ?? '') || 'product';
    let handle = root;
    for (let n = 2; used.has(handle); n++) handle = `${root}-${n}`;
    used.add(handle);
    out.set(p.url, handle);
  }
  return out;
}

/** The shop a review came from, as people say it: www.amazon.in → Amazon, deodap.in → Deodap. */
export function reviewSource(host: string): string {
  const name = host.replace(/^www\./i, '').split('.')[0] ?? host;
  return name ? name[0]!.toUpperCase() + name.slice(1) : host;
}

/** Every review of the list with its product, oldest product first, each product once. */
function eachReview(items: ScrapedItem[]): Array<{ p: ScrapedItem; r: NonNullable<ScrapedItem['reviews']>[number] }> {
  const seen = new Set<string>();
  const out: Array<{ p: ScrapedItem; r: NonNullable<ScrapedItem['reviews']>[number] }> = [];
  for (const it of chronological(items)) {
    const p = it.of ?? it;
    if (seen.has(p.url) || !p.reviews?.length) continue;
    seen.add(p.url);
    for (const r of p.reviews) out.push({ p, r });
  }
  return out;
}

/** YYYY-MM-DD, YYYY-MM or YYYY as [year, month, day]; a month or a year alone starts on its first day. */
const dateParts = (d: string | null): [string, string, string] | null => {
  const m = d?.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?$/);
  return m ? [m[1]!, m[2] ?? '01', m[3] ?? '01'] : null;
};

/** Judge.me's own import template (Shopify): the product by the handle the Shopify import file gives it. Reviews without stars are left out (Judge.me needs them). */
export function judgemeTable(items: ScrapedItem[]): { header: string[]; rows: Cell[][]; skipped: number } {
  const handles = shopifyHandles(items);
  const rows: Cell[][] = [];
  let skipped = 0;
  for (const { p, r } of eachReview(items)) {
    const body = r.text ?? r.title;
    if (r.stars === null || !body) { skipped++; continue; }
    const d = dateParts(r.date);
    rows.push([r.text ? r.title : null, body, Math.min(5, Math.max(1, Math.round(r.stars))), d ? `${d[2]}/${d[1]}/${d[0]}` : '',
      `${reviewSource(p.sourceWebsite)} customer`, '', '', (r.photos ?? []).join(','), handles.get(p.url) ?? '', 'ok']);
  }
  return { header: ['title', 'body', 'rating', 'review_date', 'reviewer_name', 'reviewer_email', 'product_url', 'picture_urls', 'product_handle', 'curated'], rows, skipped };
}

/** WooCommerce product reviews, matched by the SKU the WooCommerce import file gives the product (your code when set). */
export function wooReviewsTable(items: ScrapedItem[], codePrefix = ''): { header: string[]; rows: Cell[][]; skipped: number } {
  const codes = assignCodes(items, codePrefix);
  const rows: Cell[][] = [];
  let skipped = 0;
  for (const { p, r } of eachReview(items)) {
    const body = [r.title, r.text].filter(Boolean).join('\n\n');
    if (r.stars === null || !body) { skipped++; continue; }
    const d = dateParts(r.date);
    rows.push([codes?.get(p.url) ?? p.sku, `${reviewSource(p.sourceWebsite)} customer`, '', d ? `${d[0]}-${d[1]}-${d[2]} 00:00:00` : '', body,
      Math.min(5, Math.max(1, Math.round(r.stars))), r.verified ? 1 : 0, 1]);
  }
  return { header: ['product_sku', 'comment_author', 'comment_author_email', 'comment_date', 'comment_content', 'rating', 'verified', 'comment_approved'], rows, skipped };
}

const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const showDate = (d: string | null): string => { const p = d?.split('-'); return !p?.[0] ? '' : p.length === 1 ? p[0] : `${p[2] ? `${Number(p[2])} ` : ''}${MONTH_NAMES[Number(p[1]) - 1] ?? ''} ${p[0]}`; };

/**
 * A review carousel to paste into any website (Shopify "Custom liquid", WordPress "Custom HTML", Wix "Embed"): one
 * block with its own styles and a few lines of script for the arrows; it scrolls by touch without them. Every card
 * says where the review came from. Empty when no product has reviews.
 */
export function reviewsWidget(items: ScrapedItem[]): string {
  const all = eachReview(items);
  if (!all.length) return '';
  const several = new Set(all.map((x) => x.p.url)).size > 1;
  // filled stars in the star colour, the rest pale: the label reads the rating out
  const stars = (n: number | null) => { if (n === null) return ''; const k = Math.max(0, Math.min(5, Math.round(n))); return `${'★'.repeat(k)}<span class="wps-off">${'★'.repeat(5 - k)}</span>`; };
  const cards = all.map(({ p, r }) => `  <article class="wps-card">
    ${r.stars === null ? '' : `<div class="wps-stars" role="img" aria-label="${r.stars} out of 5 stars">${stars(r.stars)}</div>`}
    ${r.title ? `<h3>${escText(r.title)}</h3>` : ''}
    ${r.text ? `<p>${escText(r.text)}</p>` : ''}
    ${r.photos?.length ? `<div class="wps-photos">${r.photos.map((u) => `<a href="${escText(u)}" target="_blank" rel="noopener nofollow"><img src="${escText(u)}" alt="Customer photo" loading="lazy"></a>`).join('')}</div>` : ''}
    <div class="wps-meta">${several && p.name ? `<span>${escText(p.name)}</span>` : ''}${r.verified ? '<span>Verified purchase</span>' : ''}${r.date ? `<span>${escText(showDate(r.date))}</span>` : ''}</div>
    <div class="wps-from">Review from ${escText(reviewSource(p.sourceWebsite))}</div>
  </article>`).join('\n');
  // its own colours (one place to change them), the arrows above the cards: never over a review, never pushed out by a long one
  return `<div class="wps-reviews" data-reviews="${all.length}">
<style>
.wps-reviews{--wps-ink:#1d1d1f;--wps-mute:#5f5f5f;--wps-line:#e3e3e3;--wps-card:#fff;--wps-star:#b7791f;--wps-star-off:#dddddd;position:relative;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--wps-ink);margin:16px 0}
.wps-reviews .wps-track{display:flex;align-items:flex-start;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;padding:4px 2px 12px;scrollbar-width:thin}
.wps-reviews .wps-card{flex:0 0 min(300px,85%);scroll-snap-align:start;background:var(--wps-card);border:1px solid var(--wps-line);border-radius:12px;padding:16px;box-sizing:border-box;min-width:0}
.wps-reviews .wps-stars{color:var(--wps-star);letter-spacing:2px;font-size:16px}.wps-reviews .wps-off{color:var(--wps-star-off)}
.wps-reviews h3{font-size:16px;margin:8px 0 4px;overflow-wrap:break-word}
.wps-reviews p{margin:0 0 10px;overflow-wrap:break-word;display:-webkit-box;-webkit-line-clamp:6;-webkit-box-orient:vertical;overflow:hidden}
.wps-reviews .wps-photos{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}
.wps-reviews .wps-photos a{display:block;border-radius:8px}
.wps-reviews .wps-photos img{display:block;width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid var(--wps-line);background:var(--wps-line)}
.wps-reviews .wps-photos a:focus-visible{outline:2px solid var(--wps-ink);outline-offset:2px}
.wps-reviews .wps-meta{display:flex;flex-wrap:wrap;gap:2px 12px}
.wps-reviews .wps-meta,.wps-reviews .wps-from{font-size:13px;color:var(--wps-mute)}
.wps-reviews .wps-nav{display:flex;justify-content:flex-end;gap:8px;margin-bottom:8px}
.wps-reviews .wps-nav button{width:36px;height:36px;border-radius:50%;border:1px solid var(--wps-line);background:var(--wps-card);color:var(--wps-ink);cursor:pointer;font:inherit;font-size:18px;line-height:1;transition:transform 120ms cubic-bezier(.23,1,.32,1)}
.wps-reviews .wps-nav button:active{transform:scale(.95)}
.wps-reviews .wps-nav button:focus-visible{outline:2px solid var(--wps-ink);outline-offset:2px}
@media (hover:hover){.wps-reviews .wps-nav button:hover{border-color:var(--wps-mute)}}
@media (prefers-reduced-motion:reduce){.wps-reviews .wps-nav button{transition:none}.wps-reviews .wps-nav button:active{transform:none}}
</style>
<div class="wps-nav"><button class="wps-prev" type="button" aria-label="Previous reviews">‹</button><button class="wps-next" type="button" aria-label="Next reviews">›</button></div>
<div class="wps-track">
${cards}
</div>
<script>(function(){var s=document.currentScript.parentNode,t=s.querySelector('.wps-track'),m=matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';s.querySelector('.wps-prev').onclick=function(){t.scrollBy({left:-t.clientWidth*0.9,behavior:m})};s.querySelector('.wps-next').onclick=function(){t.scrollBy({left:t.clientWidth*0.9,behavior:m})};})();</script>
</div>
`;
}

export type ReviewsKind = 'xlsx' | 'csv' | 'json' | 'judgeme' | 'woo' | 'widget';

/** The reviews as tab-separated rows, to paste into Google Sheets or Excel. */
export function reviewsText(items: ScrapedItem[], codePrefix = ''): string {
  const t = reviewTable(items, codePrefix);
  const cell = (v: Cell) => (v === null || v === undefined ? '' : String(v).replace(/[\t\r\n]+/g, ' '));
  return [t.header, ...t.rows].map((r) => r.map(cell).join('\t')).join('\n');
}

export function exportReviews(kind: ReviewsKind, items: ScrapedItem[], codePrefix = ''): Promise<void> {
  const name = `product-reviews-${stamp()}`;
  if (kind === 'judgeme') { const j = judgemeTable(items); return download(csv(j.header, j.rows), 'text/csv;charset=utf-8', `judgeme-reviews-import-${stamp()}.csv`); }
  if (kind === 'woo') { const w = wooReviewsTable(items, codePrefix); return download(csv(w.header, w.rows), 'text/csv;charset=utf-8', `woocommerce-reviews-import-${stamp()}.csv`); }
  // the carousel in a page of its own: open it to see it, or copy its code from step 4 to paste into a website
  if (kind === 'widget') return download(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reviews</title></head><body style="margin:24px">\n${reviewsWidget(items)}</body></html>\n`, 'text/html;charset=utf-8', `reviews-carousel-${stamp()}.html`);
  const t = reviewTable(items, codePrefix);
  if (kind === 'xlsx') return download(xlsx('Reviews', t.header, t.rows), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${name}.xlsx`);
  if (kind === 'csv') return download(csv(t.header, t.rows), 'text/csv;charset=utf-8', `${name}.csv`);
  return download(JSON.stringify(t.rows.map((row) => Object.fromEntries(t.header.map((h, i) => [h, row[i]]))), null, 2), 'application/json', `${name}.json`);
}

export function exportJson(items: ScrapedItem[], fields: FieldKey[], codePrefix = ''): Promise<void> {
  return download(JSON.stringify(jsonRecords(items, fields, codePrefix), null, 2), 'application/json', `scraped-products-${stamp()}.json`);
}

const safe = (s: string) => s.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'product';
const extOf = (url: string, fallback: string) => (new URL(url).pathname.match(/\.([A-Za-z0-9]{2,5})$/)?.[1] ?? fallback).toLowerCase();

export interface MediaJob { url: string; path: string }

/**
 * A short version of a shop product name for file names: the part before the first dash, "|", comma,
 * "with" or "for", cut to six words / 40 characters. "Gold-Tone Double Heart Mangalsutra – Elegant Stone
 * Detailing" becomes "Gold-Tone Double Heart Mangalsutra".
 */
export function shortName(name: string): string {
  let n = name.trim();
  for (const sep of [' – ', ' — ', ' - ', ' | ', ', ', ' with ', ' With ', ' for ', ' For ', ' (']) {
    const i = n.indexOf(sep);
    if (i > 0) n = n.slice(0, i);
  }
  const all = n.split(/\s+/).filter(Boolean);
  // keep up to the product noun when it comes early (…Mangalsutra, …Necklace), else the first six words
  const noun = all.findIndex((w, i) => i < 8 && /^(?:mangalsutra|necklace|chain|set|bracelet|earrings|pendant)[.,;:]?$/i.test(w));
  const words = all.slice(0, noun >= 0 ? noun + 1 : 6);
  let out = '';
  for (const w of words) {
    if (out && (out + ' ' + w).length > 48) break;
    out = out ? `${out} ${w}` : w;
  }
  return out || n.slice(0, 48);
}

/**
 * The files of the media ZIP: one folder per product named with the short product name (code or SKU appended
 * when two products share it), files named <short name>-<n>.<ext>, direct video files as <short name>-video-<n>.
 */
/** What the photo files are named after: the product's name, its code (needs a code prefix) or its SKU; a product without one falls back to its name. */
export type PhotoNames = 'name' | 'code' | 'sku';

export function mediaJobs(items: ScrapedItem[], names: PhotoNames = 'name', codePrefix = ''): MediaJob[] {
  const jobs: MediaJob[] = [];
  const folders = new Set<string>();
  const codes = names === 'code' ? assignCodes(items, codePrefix) : undefined;
  chronological(items).forEach((it, n) => {
    const base = safe(it.name ? shortName(it.name) : it.sku ?? `product ${n + 1}`);
    const own = names === 'code' ? codes?.get(it.url) : names === 'sku' ? it.sku : null;
    const file = own ? safe(own) : base;
    let folder = base;
    if (folders.has(folder)) folder = safe(`${base} ${it.sku ?? n + 1}`);
    while (folders.has(folder)) folder = `${folder}_`;
    folders.add(folder);
    const site = safe(it.sourceWebsite || new URL(it.url).hostname);
    it.images.forEach((url, i) => jobs.push({ url, path: `${site}/${folder}/${file}-${i + 1}.${extOf(url, 'jpg')}` }));
    it.videos.filter((v) => /\.(?:mp4|webm|mov)(?:$|[?#])/i.test(v)).forEach((url, i) => jobs.push({ url, path: `${site}/${folder}/${file}-video-${i + 1}.${extOf(url, 'mp4')}` }));
    // customers' review photos (1.13.0): a reviews folder, named by the review's place in the reviews file and the photo's
    it.reviews?.forEach((r, n) => r.photos?.forEach((url, k) => jobs.push({ url, path: `${site}/${folder}/reviews/${file}-review-${n + 1}-${k + 1}.${extOf(url, 'jpg')}` })));
  });
  return jobs;
}

/** The origins the ZIP builder must be allowed to fetch from (image CDNs), for a permission request. */
export function mediaOrigins(items: ScrapedItem[]): string[] {
  const out = new Set<string>();
  // photos added from the computer are data: addresses, which need no permission
  for (const j of mediaJobs(items)) { try { const u = new URL(j.url); if (/^https?:$/.test(u.protocol)) out.add(`${u.origin}/*`); } catch { /* skip */ } }
  return [...out];
}

export interface MediaProgress {
  /** Files finished (fetched or failed). */
  done: number;
  total: number;
  /** Bytes received so far, updated while a file streams in. */
  bytes: number;
  startedAt: number;
  /** 'fetching' while files come in, 'zipping' while the archive is built. */
  phase: 'fetching' | 'zipping';
}

/** Read a response body chunk by chunk so the caller can show bytes as they arrive. */
async function readAll(res: Response, onChunk: (n: number) => void): Promise<Uint8Array> {
  if (!res.body) { const buf = new Uint8Array(await res.arrayBuffer()); onChunk(buf.length); return buf; }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.length; onChunk(value.length);
  }
  const out = new Uint8Array(size);
  let pos = 0;
  for (const c of chunks) { out.set(c, pos); pos += c.length; }
  return out;
}

export type ImageKind = 'jpg' | 'png' | 'gif' | 'webp' | 'avif';

/** What an image file really is, from its first bytes (shops often serve WebP from an address ending in .jpg). */
export function imageKind(b: Uint8Array): ImageKind | null {
  const at = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && at(1, 'PNG')) return 'png';
  if (at(0, 'GIF8')) return 'gif';
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'webp';
  if (at(4, 'ftypavi')) return 'avif';
  return null;
}

/** The ZIP path with its last extension swapped (or added). */
export const withExt = (path: string, ext: string): string => path.replace(/(\.[^./]*)?$/, `.${ext}`);

/** "Save photos as JPG": redraw a photo on a white canvas (for transparent PNG/WebP) and encode it as JPEG. */
async function toJpeg(data: Uint8Array): Promise<Uint8Array> {
  const bitmap = await createImageBitmap(new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer]));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, bitmap.width, bitmap.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer());
}

/**
 * Fetch every image and direct video file and save them as ONE zip through Chrome's download manager, with
 * products.csv (the spreadsheet) at the root and _failed.txt listing anything that could not be fetched.
 * Each photo is named by its real type (1.7.0); with `asJpg` every photo that is not JPEG yet is converted, and one
 * that cannot be is kept as it came and listed in _failed.txt. Progress (files, bytes, phase) is reported as it
 * happens. Needs host permission for the media origins.
 */
export async function downloadMediaZip(items: ScrapedItem[], fields: FieldKey[], onProgress: (p: MediaProgress) => void, codePrefix = '', names: PhotoNames = 'name', asJpg = false): Promise<{ files: number; failed: number; bytes: number; ms: number }> {
  const jobs = mediaJobs(items, names, codePrefix);
  const files: Array<{ name: string; data: Uint8Array }> = [];
  const failed: string[] = [];
  const progress: MediaProgress = { done: 0, total: jobs.length, bytes: 0, startedAt: Date.now(), phase: 'fetching' };
  onProgress({ ...progress });
  for (const job of jobs) {
    try {
      const res = await fetch(job.url, { headers: { accept: 'image/jpeg,image/png,image/gif,video/*,image/*;q=0.8,*/*;q=0.5' }, signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let data = await readAll(res, (n) => { progress.bytes += n; onProgress({ ...progress }); });
      let name = job.path;
      const kind = imageKind(data); // null for videos and anything unknown: name and bytes stay as they came
      if (kind && asJpg && kind !== 'jpg') {
        try { data = await toJpeg(data); name = withExt(name, 'jpg'); } catch (err) {
          name = withExt(name, kind);
          failed.push(`${name}\t${job.url}\tkept as ${kind}: could not convert to JPG (${err instanceof Error ? err.message : String(err)})`);
        }
      } else if (kind) name = withExt(name, kind);
      files.push({ name, data });
    } catch (err) {
      failed.push(`${job.path}\t${job.url}\t${err instanceof Error ? err.message : String(err)}`);
    }
    progress.done++;
    onProgress({ ...progress });
  }
  progress.phase = 'zipping';
  onProgress({ ...progress });
  const enc = new TextEncoder();
  const cols = columns(fields, assignCodes(items, codePrefix), items);
  files.push({ name: 'products.csv', data: enc.encode(csv(cols.map((c) => c.label), rows(items, cols))) });
  if (failed.length) files.push({ name: '_failed.txt', data: enc.encode(`path\turl\terror\n${failed.join('\n')}\n`) });
  const zip = zipStored(files);
  await download(zip, 'application/zip', `scraped-media-${stamp()}.zip`);
  return { files: files.length - 1 - (failed.length ? 1 : 0), failed: failed.length, bytes: zip.length, ms: Date.now() - progress.startedAt };
}
