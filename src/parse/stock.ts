// Stock and rating, read only from what a shop publishes as data (schema.org, Shopify's available flags); never
// guessed from page text.
import { toNumber } from './text.js';

/** The stock words every column uses. */
export type Stock = 'in stock' | 'out of stock' | 'pre-order' | 'backorder' | 'discontinued';

const SCHEMA: Record<string, Stock> = {
  instock: 'in stock', instoreonly: 'in stock', onlineonly: 'in stock', limitedavailability: 'in stock',
  outofstock: 'out of stock', soldout: 'out of stock',
  preorder: 'pre-order', presale: 'pre-order',
  backorder: 'backorder',
  discontinued: 'discontinued',
};

/** A shop's own stock status in its language (OpenCart's "Availability:" line, microdata text), matched whole. */
// ponytail: common phrases in ru, uk, de, fr, es, it, pt, pl, nl, tr; add a language when a shop shows up empty
const WORDS: Record<string, Stock> = {
  'в наличии': 'in stock', 'есть в наличии': 'in stock', 'в наявності': 'in stock', 'є в наявності': 'in stock',
  'auf lager': 'in stock', 'vorrätig': 'in stock', 'lieferbar': 'in stock', 'en stock': 'in stock', 'disponible': 'in stock',
  'disponibile': 'in stock', 'em estoque': 'in stock', 'disponível': 'in stock', 'dostępny': 'in stock', 'op voorraad': 'in stock', 'stokta var': 'in stock',
  'нет в наличии': 'out of stock', 'отсутствует': 'out of stock', 'немає в наявності': 'out of stock', 'відсутній': 'out of stock',
  'nicht auf lager': 'out of stock', 'nicht vorrätig': 'out of stock', 'ausverkauft': 'out of stock', 'rupture de stock': 'out of stock', 'épuisé': 'out of stock',
  'agotado': 'out of stock', 'sin stock': 'out of stock', 'esaurito': 'out of stock', 'non disponibile': 'out of stock', 'esgotado': 'out of stock',
  'fora de estoque': 'out of stock', 'indisponível': 'out of stock', 'brak w magazynie': 'out of stock', 'niedostępny': 'out of stock',
  'niet op voorraad': 'out of stock', 'uitverkocht': 'out of stock', 'stokta yok': 'out of stock', 'tükendi': 'out of stock',
  'предзаказ': 'pre-order', 'передзамовлення': 'pre-order', 'vorbestellung': 'pre-order', 'précommande': 'pre-order', 'preventa': 'pre-order', 'przedsprzedaż': 'pre-order',
  'под заказ': 'backorder', 'під замовлення': 'backorder',
};

/** schema.org availability ("https://schema.org/InStock", "InStock", "in stock") or a stock status in the shop's language to a stock word; null when unknown. */
export function stockFromSchema(value: unknown): Stock | null {
  if (typeof value !== 'string') return null;
  const last = value.trim().split('/').pop() ?? '';
  return SCHEMA[last.toLowerCase().replace(/[^a-z]/g, '')] ?? WORDS[value.trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, '')] ?? null;
}

/** Shopify-style `available` flags (the product's, or every variant's): one available = in stock; all known and none = out of stock. */
export function stockFromAvailable(flags: unknown[]): Stock | null {
  const known = flags.filter((f): f is boolean => typeof f === 'boolean');
  if (!known.length) return null;
  return known.some(Boolean) ? 'in stock' : 'out of stock';
}

/** A rating on a 5-point scale (rescaled when the shop says its best is 10 or 100); null when missing or out of range. */
export function ratingFrom(value: unknown, best?: unknown): number | null {
  const v = toNumber(value);
  if (v === null) return null;
  const b = toNumber(best) ?? 5;
  if (b <= 0 || v < 0 || v > b) return null;
  return Math.round((v * 5) / b * 10) / 10;
}

/** A review / rating count: a whole number of at least zero. */
export function countFrom(value: unknown): number | null {
  const n = toNumber(value);
  return n !== null && n >= 0 && Number.isInteger(n) ? n : null;
}
