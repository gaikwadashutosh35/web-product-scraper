// Nykaa and Meesho (1.10.0): their product pages show the MRP only in the page data, not in markup the generic layers
// can read; Meesho's product pages are titled with what the seller typed, while its listing cards show the catalogue
// name. Both shops refuse automated browsers: the fixtures are small pages made of the real JSON-LD and page-data
// snippets read in the user's Chrome on 24 Oct 2026 (extension-store scratch script make_nm_fixtures.py).
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractProduct } from '../extension/src/extract.js';
import { recordFor, withCardName } from '../extension/src/record.js';
import type { ScrapedItem } from '../extension/src/types.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
const read = async (name: string, url: string) => { const html = page(name); return extractProduct(url, html, cheerio.load(html), 'x', offline); };

describe('Nykaa product pages', () => {
  it('the MRP from the page data of the product the page shows', async () => {
    const p = await read('nykaa-product-2026-lovestruck', 'https://www.nykaa.com/nykaa-cosmetics-lovestruck-velvet-matte-long-wear-comfortable-lipstick/p/29584475');
    expect(p.platform).toBe('nykaa');
    expect(p.fields).toMatchObject({ name: 'Nykaa Cosmetics Lovestruck Velvet Matte Long Wear, Comfortable Lipstick - Bare Minimum', price: 599, mrp: 799, currency: 'INR' });
  });

  it('no MRP when the product is not discounted (MRP = price)', async () => {
    const p = await read('nykaa-product-2026-mac', 'https://www.nykaa.com/m-a-c-matte-mini-lipstick/p/15100008');
    expect(p.fields).toMatchObject({ price: 1150, mrp: null });
  });
});

describe('Meesho product pages', () => {
  it("the MRP is the struck-out price the shop shows (the supplier's original price)", async () => {
    const a = await read('meesho-product-2026-kesari', 'https://www.meesho.com/sk-kesari-phool-emb-kurta/p/gg302t');
    expect(a.platform).toBe('meesho');
    expect(a.fields).toMatchObject({ price: 329, mrp: 400 });
    const b = await read('meesho-product-2026-plenblue', 'https://www.meesho.com/plenblue/p/ihjgjv');
    expect(b.fields).toMatchObject({ price: 251, mrp: 259 });
  });

  it('no MRP when the shop shows none', async () => {
    const p = await read('meesho-product-2026-viral', 'https://www.meesho.com/new-trending-hot-viral-short-kurti/p/iny2lc');
    expect(p.fields).toMatchObject({ price: 324, mrp: null });
  });

  it("a product read from a Meesho listing keeps the card's catalogue name; other shops keep the page's name", async () => {
    const p = await read('meesho-product-2026-plenblue', 'https://www.meesho.com/plenblue/p/ihjgjv');
    const card = { name: 'Jivika Fashionable Kurtis' } as ScrapedItem;
    expect(withCardName(recordFor(p), card).name).toBe('Jivika Fashionable Kurtis');
    expect(withCardName(recordFor(p), null).name).toBe('plen_blue'); // a pasted product link: no card
    const n = await read('nykaa-product-2026-mac', 'https://www.nykaa.com/m-a-c-matte-mini-lipstick/p/15100008');
    expect(withCardName(recordFor(n), { name: 'Card name' } as ScrapedItem).name).toBe('M.A.C MACximal Mini Matte Nude Lipstick - Mehr');
  });
});
