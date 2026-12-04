// Business details for the PDF catalogue (Settings) and the WhatsApp links built from them.
import type { ScrapedItem } from './types.js';

export interface Business {
  name: string;
  whatsapp: string;
  address: string;
  email: string;
  website: string;
  instagram: string;
  gst: string;
  /** show prices (and MRP) on the catalogue cards and in the WhatsApp message; on unless switched off */
  showPrices: boolean;
}

export const emptyBusiness = (): Business => ({ name: '', whatsapp: '', address: '', email: '', website: '', instagram: '', gst: '', showPrices: true });

export function parseBusiness(raw: unknown): Business {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const b = emptyBusiness();
  for (const k of ['name', 'whatsapp', 'address', 'email', 'website', 'instagram', 'gst'] as const) b[k] = typeof o[k] === 'string' ? (o[k] as string) : '';
  b.showPrices = o.showPrices !== false;
  return b;
}

/**
 * The number as wa.me wants it: digits only, with the country code. A 10-digit number is taken as Indian (+91);
 * anything else must already carry its country code. null when it cannot be a phone number.
 */
export function waNumber(raw: string): string | null {
  const d = raw.replace(/\D/g, '').replace(/^00/, '');
  if (d.length === 10) return `91${d}`;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

const SYMBOL: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£', AUD: 'A$', CAD: 'C$', AED: 'AED ', SGD: 'S$' };
export const money = (v: number, cur: string | null) => `${cur ? SYMBOL[cur.toUpperCase()] ?? `${cur} ` : ''}${v.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** The message a customer sends about one product: code, name and price (your price when a markup is set; left
 *  out when the catalogue shows no prices). Text only: no photo or product link (the user asked for none). */
export function productMessage(it: Pick<ScrapedItem, 'name' | 'price' | 'yourPrice' | 'currency'> & { code?: string | null }, showPrice = true): string {
  const price = showPrice ? it.yourPrice ?? it.price : null;
  const what = [it.code, it.name].filter(Boolean).join(' ') || 'this product';
  return `Hi, I'm interested in ${what}${price !== null && price !== undefined ? `, ${money(price, it.currency)}` : ''}. Is it available?`;
}

/** A wa.me link to the business number with the text typed in, or null without a valid number. */
export function waLink(rawNumber: string, text = ''): string | null {
  const n = waNumber(rawNumber);
  if (!n) return null;
  return `https://wa.me/${n}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/** A link for something typed as "example.com", "https://…" or, for Instagram, "@handle". */
export function webLink(raw: string, instagram = false): string | null {
  const t = raw.trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) return t;
  if (instagram) return `https://instagram.com/${t.replace(/^@/, '').replace(/^(?:www\.)?instagram\.com\//i, '')}`;
  return `https://${t}`;
}
