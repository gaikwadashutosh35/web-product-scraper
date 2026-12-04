import type { ProductVariant } from '../types.js';

/** One option the page offers ("Blue"), with the price it adds ("+$5.60" = 5.6). */
export interface Choice { value: string; add: number }

/**
 * Every combination of the choices a page lists (PrestaShop, OpenCart, VirtueMart pages name the choices, not
 * which combinations exist): price = base + the add-ons, or null for the product's price. No SKU, stock or photo.
 */
// ponytail: more than 200 combinations gives none, so a page of many option lists can't flood the export
export function combine(groups: Array<{ name: string; choices: Choice[] }>, base: number | null): ProductVariant[] {
  const used = groups.filter((g) => g.choices.length);
  if (!used.length || used.reduce((n, g) => n * g.choices.length, 1) > 200) return [];
  let rows = [{ options: [] as ProductVariant['options'], add: 0 }];
  for (const g of used) rows = rows.flatMap((r) => g.choices.map((c) => ({ options: [...r.options, { name: g.name, value: c.value }], add: r.add + c.add })));
  if (rows.length < 2) return [];
  return rows.map((r) => ({ options: r.options, sku: null, price: base === null ? null : Math.round((base + r.add) * 100) / 100, mrp: null, stock: null, image: null }));
}
