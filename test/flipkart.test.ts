// Flipkart (1.10.0): product pages of October 2026 cut long names in the heading ("…A...more") and show the MRP only
// in the page data (window.__INITIAL_STATE__ → "ppd": { fsp: selling price, mrp }), not in readable markup.
// Fixtures: two pages fetched on 23 Oct 2026 (styles and icons removed), and the September 2026 page.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractProduct } from '../extension/src/extract.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
const read = async (name: string, url: string) => { const html = page(name); return extractProduct(url, html, cheerio.load(html), 'x', offline); };

describe('Flipkart product pages', () => {
  it('the whole name, not the heading cut short with "...more"', async () => {
    const p = await read('flipkart-product-2026-elinor', 'https://www.flipkart.com/elinor-amazing-single-wall-stainless-steel-waterbottle-kids-adults-1000-ml-bottle/p/itmf0c79ff9fe18e?pid=BOTHYDFYZ6D3HV5B');
    expect(p.fields.name).toBe('ELINOR AMAZING SINGLE WALL STAINLESS STEEL WATERBOTTLE FOR KIDS AND ADULTS 1000 ml Steel Bottle');
  });

  it('the MRP from the page data, for the product the page sells', async () => {
    const a = await read('flipkart-product-2026-aquench', 'https://www.flipkart.com/aquench-1l-stainless-steel-black-coloured-water-bottles-1000-ml-bottle/p/itmb2503b2ad37f8?pid=BOTGTS6WNQHMBU83');
    expect(a.fields).toMatchObject({ name: 'AQUENCH 1L Stainless Steel Black Coloured Water Bottles 1000 ml Steel Bottle', price: 246, mrp: 699, currency: 'INR' });
    const e = await read('flipkart-product-2026-elinor', 'https://www.flipkart.com/elinor-amazing-single-wall-stainless-steel-waterbottle-kids-adults-1000-ml-bottle/p/itmf0c79ff9fe18e?pid=BOTHYDFYZ6D3HV5B');
    expect(e.fields).toMatchObject({ price: 187, mrp: 499 });
  });

  it('the page data MRP is kept when the same amount is also struck out beside another price on the page', async () => {
    const p = await read('flipkart-product-2026-go24', 'https://www.flipkart.com/go24-stainless-steel-sport-fridge-gym-home-school-sipper-cap-craft-pro-950-ml-bottle/p/itmee682b49aa5d6?pid=BOTH8KGMXS3WGFGD');
    expect(p.fields).toMatchObject({ price: 279, mrp: 649 });
  });

  it('the September 2026 page still reads as before', async () => {
    const p = await read('flipkart-product', 'https://www.flipkart.com/bhanu-diam-brass-mangalsutra/p/itmb55e911afc6c6?pid=MNGH3Z6Y4NHGMUEB');
    expect(p.fields).toMatchObject({ name: 'bhanu diam brass mangalsutra Brass Mangalsutra', price: 178, mrp: 499 });
  });
});
