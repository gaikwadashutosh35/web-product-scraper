import * as cheerio from 'cheerio';

export function cleanText(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const text = value.replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
  return text.length ? text : null;
}

/** Convert an HTML fragment (e.g. Shopify body_html) into readable plain text. */
export function stripHtml(html: string | null | undefined): string | null {
  if (!html) return null;
  const $ = cheerio.load(`<div id="__root">${html}</div>`);
  $('script, style').remove();
  $('br').replaceWith('\n');
  $('p, div, li, h1, h2, h3, h4, h5, h6, tr').each((_, el) => {
    $(el).append('\n');
  });
  const text = $('#__root')
    .text()
    .replace(/ /g, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return text.length ? text : null;
}

const SYMBOL_TO_CURRENCY: Array<[RegExp, string]> = [
  [/₹|\bRs\.?\s?|\bINR\b/i, 'INR'],
  [/\bUSD\b|US\$/i, 'USD'],
  [/\bEUR\b|€/i, 'EUR'],
  [/\bGBP\b|£/i, 'GBP'],
  [/\bAED\b|د\.إ/i, 'AED'],
  [/\bSAR\b/i, 'SAR'],
  [/\bAUD\b|A\$/i, 'AUD'],
  [/\bCAD\b|C\$/i, 'CAD'],
  [/\bSGD\b|S\$/i, 'SGD'],
  [/\bJPY\b|¥/i, 'JPY'],
  [/\bCNY\b|\bRMB\b/i, 'CNY'],
  // local words and signs that name one currency; \b does not see Cyrillic letters, so the word edges are spelled out
  [/(?<![а-яёіїєґ])грн(?![а-яёіїєґ])|₴|\bUAH\b/i, 'UAH'],
  [/(?<![а-яё])руб(?:л(?:ей|я|ь))?(?![а-яё])|₽|\bRUB\b/i, 'RUB'],
  [/zł|\bPLN\b/i, 'PLN'],
  [/Kč|\bCZK\b/, 'CZK'],
  // not the code: "TRY NOW $5" is dollars
  [/₺/, 'TRY'],
  [/₩|\bKRW\b/, 'KRW'],
  [/R\$|\bBRL\b/, 'BRL'],
  [/\$/, 'USD'],
];

export interface ParsedPrice {
  price: number | null;
  currency: string | null;
}

/** Parse "Rs. 1,54,000.00", "₹154", "$ 49.99", "1.299,00 €" into a number and ISO currency where recognisable. */
export function parsePrice(raw: string | null | undefined): ParsedPrice {
  const text = cleanText(raw);
  if (!text) return { price: null, currency: null };
  let currency: string | null = null;
  for (const [re, code] of SYMBOL_TO_CURRENCY) {
    if (re.test(text)) {
      currency = code;
      break;
    }
  }
  const numberMatch = /(\d[\d.,\s]*\d|\d)/.exec(text);
  if (!numberMatch) return { price: null, currency };
  let num = numberMatch[1]!.replace(/\s/g, '');
  const lastComma = num.lastIndexOf(',');
  const lastDot = num.lastIndexOf('.');
  if (lastComma > lastDot) {
    // "1.299,00" (comma decimal) or "1,54,000" (indian grouping, no decimals)
    const decimals = num.length - lastComma - 1;
    num = decimals === 2 ? num.replace(/\./g, '').replace(',', '.') : num.replace(/,/g, '');
  } else {
    num = num.replace(/,/g, '');
  }
  const value = Number(num);
  return { price: Number.isFinite(value) ? value : null, currency };
}

export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string') {
    const n = Number(value.replace(/[^\d.-]/g, ''));
    return Number.isFinite(n) && value.trim() !== '' ? n : null;
  }
  return null;
}

export function asString(value: unknown): string | null {
  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'number') return String(value);
  return null;
}
