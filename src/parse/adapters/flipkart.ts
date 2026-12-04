import { ldPrice } from './ldprice.js';
import type { PlatformAdapter } from './types.js';

/**
 * Flipkart (flipkart.com). Since October 2026 a product page shows its MRP only in the page's own data
 * (`window.__INITIAL_STATE__`, the block `"ppd": { "fsp": <selling price>, "finalPrice": …, "mrp": <MRP> }`), not in
 * markup the generic layers can read. The name, price, photos and the rest come from the JSON-LD Product and the
 * bundled config; this adapter adds the MRP, and only when the block's selling price is the page's own price.
 */
interface Ppd { fsp?: number; mrp?: number }

export const flipkartAdapter: PlatformAdapter = {
  id: 'flipkart',
  fieldSource: 'flipkart',
  detect: (html) => html.includes('"ppd":{') && html.includes('flixcart.com'),
  extractProduct: ({ html }) => {
    // ponytail: exactly one "ppd" block is the page's own product; with none or several, read nothing here
    const blocks = html.match(/"ppd":\{[^{}]*\}/g) ?? [];
    if (blocks.length !== 1) return null;
    let ppd: Ppd;
    try { ppd = JSON.parse(blocks[0]!.slice('"ppd":'.length)) as Ppd; } catch { return null; }
    const price = typeof ppd.fsp === 'number' ? ppd.fsp : null;
    const page = ldPrice(html);
    if (price === null || (page !== null && page !== price)) return null;
    const mrp = typeof ppd.mrp === 'number' && ppd.mrp > price ? ppd.mrp : null;
    return { mrp, images: [], source: 'page data (__INITIAL_STATE__ ppd)' };
  },
};
