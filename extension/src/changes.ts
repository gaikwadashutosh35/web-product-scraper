// Change detection: a product read again is compared with the row it replaces, so a re-run of a listing shows
// which prices went up or down and which products are new since the last time.
import type { ScrapedItem } from './types.js';

/**
 * The new row with `change` / `prevPrice` set from the row it replaces. `siteKnown`: the list already held products
 * of this shop when the run started, so a product without an earlier row is new there (on a first visit nothing is
 * marked new, every product would be).
 */
export function withChange(item: ScrapedItem, old: ScrapedItem | undefined, siteKnown: boolean): ScrapedItem {
  if (item.status === 'failed') return item;
  if (!old || old.status === 'failed') return { ...item, change: siteKnown ? 'new' : null, prevPrice: null };
  if (item.price === null || old.price === null || item.price === old.price) return { ...item, change: 'same', prevPrice: null };
  return { ...item, change: item.price > old.price ? 'up' : 'down', prevPrice: old.price };
}

/** "2 prices up, 1 down, 3 new" for the run's result line; empty when nothing moved. */
export function changeSummary(counts: { up: number; down: number; new: number }): string {
  const parts = [
    counts.up ? `${counts.up} price${counts.up === 1 ? '' : 's'} up` : '',
    counts.down ? `${counts.down} down` : '',
    counts.new ? `${counts.new} new` : '',
  ].filter(Boolean);
  return parts.join(', ');
}

/** The drops of at least `pct` percent, biggest first, with the drop rounded to a whole percent. */
export function dropAlerts(drops: Array<{ name: string; prev: number; price: number }>, pct: number): Array<{ name: string; prev: number; price: number; pct: number }> {
  return drops
    .map((d) => ({ ...d, pct: Math.round(((d.prev - d.price) / d.prev) * 100) }))
    .filter((d) => d.prev > 0 && ((d.prev - d.price) / d.prev) * 100 >= pct)
    .sort((a, b) => b.pct - a.pct);
}
