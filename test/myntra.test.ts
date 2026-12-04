// Myntra (1.9.0): the bundled config pages with the shop's Next button (its page addresses show page 1 again), the
// cards give name, price and MRP, and product pages give the whole gallery from Myntra's own page data.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractListingRecords, extractProduct } from '../extension/src/extract.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');

describe('Myntra', () => {
  it('a listing is paged with its Next button, and every card gives its product, price and MRP', async () => {
    const url = 'https://www.myntra.com/men-tshirts';
    const html = page('myntra-listing');
    const r = await extractListingRecords(url, html, cheerio.load(html), offline);
    expect(r.pagination).toMatchObject({ mode: 'click', current: 1, total: 9116, template: null });
    expect(r.records.map((x) => [x.url.replace('https://www.myntra.com/', ''), x.price, x.mrp, x.currency])).toEqual([
      ['tshirts/aeropostale/aeropostale-typography-embroidered-polo-collar-pure-cotton-t-shirt/38823483/buy', 593, 2199, 'INR'],
      ['tshirts/arrow+sport/arrow-sport-regular-fit-polo-collar-t-shirt/29978225/buy', 899, 1799, 'INR'],
      ['lounge-tshirts/levis/levis-men-soft-pure-cotton-round-neck-half-sleeve-tshirt/12027436/buy', 415, 649, 'INR'],
    ]);
    expect(r.records.every((x) => x.images.length === 1)).toBe(true);
  });

  it('another shop with the same pager keeps reading its page links (only the Myntra config says "buttons")', async () => {
    const url = 'https://shop.example/men-tshirts';
    const html = page('myntra-listing').replace(/https:\/\/www\.myntra\.com/g, 'https://shop.example');
    const r = await extractListingRecords(url, html, cheerio.load(html), offline);
    expect(r.pagination.mode).toBe('url');
  });

  it('a product page gives all six photos at full size, the MRP and the stock from the page data', async () => {
    const url = 'https://www.myntra.com/tshirts/aeropostale/aeropostale-typography-embroidered-polo-collar-pure-cotton-t-shirt/38823483/buy';
    const html = page('myntra-product');
    const p = await extractProduct(url, html, cheerio.load(html), 'x', offline);
    expect(p.platform).toBe('myntra');
    expect(p.fields).toMatchObject({ name: 'Aeropostale Typography Embroidered Polo Collar Pure Cotton T-shirt', sku: '38823483', brand: 'Aeropostale', price: 593, mrp: 2199, currency: 'INR' });
    const photos = p.images.map((i) => i.url);
    expect(photos.filter((u) => /assets\.myntassets\.com\/assets\/images\/2026\/JANUARY\/6\//.test(u))).toHaveLength(6);
    expect(photos[0]).toBe('https://assets.myntassets.com/assets/images/2026/JANUARY/6/NvYBTVOX_2348f4869c31492db5e578f5eafef8c9.jpg');
  });
});
