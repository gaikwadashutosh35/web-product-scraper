import { ldPrice } from './ldprice.js';
import type { PlatformAdapter } from './types.js';
import type { ImageCandidate } from '../../types.js';

/**
 * Nykaa Fashion's shop platform (nike.in, Nike India). A product page's JSON-LD Product runs the subtitle and the name
 * together ("Air Jordan 1 Mid SE Nike Air Jordan 1 Mid SE Men's Shoes"), names the model as the brand and has one
 * photo; the page HTML holds the gallery only as CSS. The page's state describes the product shown:
 * `"title", "subTitle", "categoryName": <brand>, …, "productMedia": [{ "mediaType": "image", "url" }, …], …,
 * "bpp_request_payload": { "sku", …, "mrp", "sp" }`. Read only when that sku is the JSON-LD sku and sp its price.
 */
export const nykaaFashionAdapter: PlatformAdapter = {
  id: 'nykaafashion',
  fieldSource: 'nykaafashion',
  detect: (html) => html.includes('"productMedia":[') && html.includes('"bpp_request_payload":{"sku":"') && html.includes('nykdesignstudio-images'),
  extractProduct: ({ html }) => {
    const ldSku = /"@type":"Product"[^<]*?"sku":"([^"]+)"/.exec(html)?.[1];
    if (!ldSku) return null;
    const at = html.indexOf(`"bpp_request_payload":{"sku":"${ldSku}"`);
    const mediaAt = html.lastIndexOf('"productMedia":[', at);
    if (at < 0 || mediaAt < 0) return null;
    const head = html.slice(Math.max(0, mediaAt - 400), mediaAt); // ponytail: subTitle / categoryName sit right before the media list
    const payload = html.slice(at, at + 1500);
    const num = (key: string) => { const m = new RegExp(`"${key}":(\\d+(?:\\.\\d+)?)`).exec(payload); return m ? Number(m[1]) : null; };
    const price = num('sp');
    if (price === null || ldPrice(html) !== price) return null;
    const mrp = num('mrp');
    const str = (key: string) => { const m = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`).exec(head); return m ? (JSON.parse(`"${m[1]}"`) as string).trim() || null : null; };
    // the subtitle is the full name ("Nike Air Jordan 1 Mid SE Men's Shoes") or only the kind ("Men's Shoes" under
    // "Air Jordan 12 Retro \"Fireside\""): then the title goes before it
    const title = str('title');
    const sub = str('subTitle');
    const name = title && sub && !sub.includes(title) ? `${title} ${sub}` : sub ?? title;
    const images: ImageCandidate[] = [];
    const media = html.slice(mediaAt, html.indexOf(']', mediaAt));
    for (const m of media.matchAll(/"mediaType":"image"[^}]*?"url":"([^"]+)"/g)) images.push({ url: m[1]!, alt: name, source: 'nykaafashion', width: null, order: images.length, gallery: true });
    return { name, brand: str('categoryName'), price, mrp: mrp !== null && mrp > price ? mrp : null, images, source: 'page state (productMedia, bpp_request_payload)' };
  },
};
