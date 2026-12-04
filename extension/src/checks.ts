// The check above the downloads (1.8.0): which rows are worth a look before they go into a file. It only reports;
// nothing is removed or blocked, and the files are written exactly as before.
import type { FieldKey, ScrapedItem } from './types.js';

export interface Checked {
  /** Per row, in the order given: why it is worth a look (empty when it is fine). */
  issues: string[][];
  /** Rows without a SKU: counted for information, never flagged (many shops have none). */
  noSku: number;
}

/** The column a field marked for review belongs to, where its name differs. */
const REVIEW_COLUMN: Record<string, FieldKey> = { external_id: 'externalId', review_count: 'rating', canonical_url: 'url' };

/** Checks only the columns the user keeps. A price of 0 is a price; the size and colour rows of one product share its address, so they may share a SKU. */
export function checkRows(rows: ScrapedItem[], fields: readonly FieldKey[]): Checked {
  const keep = new Set(fields);
  const products = new Map<string, Set<string>>(); // SKU → the products that carry it
  if (keep.has('sku')) for (const it of rows) if (it.sku?.trim()) products.set(it.sku.trim(), (products.get(it.sku.trim()) ?? new Set()).add(it.url));
  let noSku = 0;
  const issues = rows.map((it) => {
    const out: string[] = [];
    const missing = new Set<string>();
    if (keep.has('name') && !it.name?.trim()) { out.push('no name'); missing.add('name'); }
    if (keep.has('price') && (it.price === null || it.price === undefined)) { out.push('no price'); missing.add('price'); }
    if (keep.has('images') && !it.images.length) out.push('no photo');
    if (keep.has('sku')) {
      if (!it.sku?.trim()) noSku++;
      else if ((products.get(it.sku.trim())?.size ?? 0) > 1) out.push('same SKU as another product');
    }
    const check = (it.review ?? []).filter((f) => !missing.has(f) && keep.has(REVIEW_COLUMN[f] ?? (f as FieldKey)));
    if (check.length) out.push(`check ${check.map((f) => f.replace(/_/g, ' ')).join(', ')}`);
    return out;
  });
  return { issues, noSku };
}

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** One line for above the downloads, e.g. "4 rows · 3 need a look: 1 without a price, … · 1 without SKU." */
export function checkSummary(c: Checked): string {
  const count = (test: (r: string) => boolean) => c.issues.filter((rs) => rs.some(test)).length;
  const parts = [
    [count((r) => r === 'no name'), 'without a name'],
    [count((r) => r === 'no price'), 'without a price'],
    [count((r) => r === 'no photo'), 'without a photo'],
    [count((r) => r.startsWith('same SKU')), 'with the same SKU as another product'],
    [count((r) => r.startsWith('check ')), 'with a value to check'],
  ].filter(([k]) => k).map(([k, what]) => `${k} ${what}`);
  const flagged = c.issues.filter((rs) => rs.length).length;
  const look = flagged ? `${flagged} ${flagged === 1 ? 'needs' : 'need'} a look: ${parts.join(', ')}` : 'none need a look';
  return `${n(c.issues.length, 'row')} · ${look}${c.noSku ? ` · ${c.noSku} without SKU` : ''}.`;
}
