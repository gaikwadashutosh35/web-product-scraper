import { ldPrice } from './ldprice.js';
import type { PlatformAdapter } from './types.js';

/**
 * Meesho (meesho.com). A product page's JSON-LD Product has the price and photos but no MRP; the struck-out price the
 * shop shows is the supplier's `original_price` in the page data (`__NEXT_DATA__`, `"suppliers": [{ "price",
 * "original_price", … }]`, one supplier per page). This adapter adds it as the MRP, only when the supplier's price is
 * the page's price. (Its product pages are titled with what the seller typed; a product read from a listing keeps the
 * card's catalogue name: withCardName in extension/src/record.ts.)
 */
export const meeshoAdapter: PlatformAdapter = {
  id: 'meesho',
  fieldSource: 'meesho',
  detect: (html) => html.includes('"suppliers":[{') && html.includes('images.meesho.com'),
  extractProduct: ({ html }) => {
    // ponytail: exactly one supplier list is the page's own product; with none or several, read nothing here
    const starts = html.split('"suppliers":[{').length - 1;
    if (starts !== 1) return null;
    const at = html.indexOf('"suppliers":[{');
    const block = html.slice(at, at + 1500);
    const num = (key: string) => { const m = new RegExp(`"${key}":(\\d+(?:\\.\\d+)?)`).exec(block); return m ? Number(m[1]) : null; };
    const price = num('price');
    if (price === null || ldPrice(html) !== price) return null;
    const mrp = num('original_price');
    return { mrp: mrp !== null && mrp > price ? mrp : null, images: [], source: 'page data (__NEXT_DATA__ suppliers)' };
  },
};
