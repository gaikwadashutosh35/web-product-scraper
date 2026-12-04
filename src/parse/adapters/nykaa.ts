import { ldPrice } from './ldprice.js';
import type { PlatformAdapter } from './types.js';

/**
 * Nykaa (nykaa.com). A product page's JSON-LD Product has the name, price and photo but no MRP, and the page shows the
 * MRP in no markup the generic layers can read; the page's state (`window.__PRELOADED_STATE__`) describes the product
 * shown: `"dataLayer": { "pageType": "Product Detail Page", "product": { "id", "mrp", "offerPrice", … } }`. This adapter
 * adds that MRP, only when the id is the page address's /p/<id> and offerPrice is the page's price.
 */
export const nykaaAdapter: PlatformAdapter = {
  id: 'nykaa',
  fieldSource: 'nykaa',
  detect: (html) => html.includes('"pageType":"Product Detail Page","product":{') && html.includes('images-static.nykaa.com'),
  extractProduct: ({ url, html }) => {
    const at = html.indexOf('"pageType":"Product Detail Page","product":{');
    if (at < 0) return null;
    const block = html.slice(at, at + 1500); // ponytail: the fields sit near the start of the product object
    const num = (key: string) => { const m = new RegExp(`"${key}":(\\d+(?:\\.\\d+)?)`).exec(block); return m ? Number(m[1]) : null; };
    const id = /"id":"(\d+)"/.exec(block)?.[1];
    const price = num('offerPrice');
    if (!id || !new RegExp(`/p/${id}(?:[/?#]|$)`).test(url) || price === null || ldPrice(html) !== price) return null;
    const mrp = num('mrp');
    return { mrp: mrp !== null && mrp > price ? mrp : null, images: [], source: 'page data (__PRELOADED_STATE__ dataLayer.product)' };
  },
};
