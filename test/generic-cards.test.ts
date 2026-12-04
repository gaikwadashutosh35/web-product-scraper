// Listings of shops no config, platform or ItemList describes, built from plain <div>s (1.10.0): the products are found
// as the page's repeated cards (a link to this shop with a photo and a price, side by side in one grid), and each card
// is read from the largest block around its link that holds no other product's link. Fixtures: the listing pages as
// Chrome showed them on 26 Oct 2026, scripts, styles and icons removed.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractListingRecords } from '../extension/src/extract.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
const read = async (name: string, url: string) => { const html = page(name); return extractListingRecords(url, html, cheerio.load(html), offline); };
const share = (rs: Array<Record<string, unknown>>, ok: (r: any) => boolean) => rs.filter(ok).length / rs.length;

describe('listings made of plain cards (no config, platform or ItemList)', () => {
  // photos: the share of cards whose photo had loaded when the page was saved (Tata CLiQ draws half of them late)
  const cases: Array<[string, string, number, { name: RegExp; price: number; mrp?: number }, number]> = [
    ['generic-souledstore-listing', 'https://www.thesouledstore.com/men/t-shirts', 8, { name: /^X-Men: Laser Vision/, price: 1199 }, 0.9],
    ['generic-tatacliq-listing', 'https://www.tatacliq.com/search/?searchCategory=all&text=shoes', 40, { name: /^Adidas Women Questeron Purple Running Shoes$/, price: 1619, mrp: 3599 }, 0.4],
    ['generic-nike-listing', 'https://www.nike.com/in/w/mens-shoes-nik1zy7ok', 60, { name: /^Air Jordan 12 Retro/, price: 18395 }, 0.9],
    ['generic-purplle-listing', 'https://www.purplle.com/search?q=lipstick', 20, { name: /^FACES CANADA Comfy Matte Wow Liquid Lipstick - Cocoa Crush 07.*Transferproof$/, price: 229, mrp: 299 }, 0.9],
    // "Rs.  224" (two spaces) after the struck "Rs. 999"; the link holds the whole card, its <p title> the name
    ['generic-snapdeal-listing', 'https://www.snapdeal.com/search?keyword=water%20bottle', 30, { name: /^Namo Bharat Ent Temperature Bottle 500 ml Multicolor Steel Water Bottle 500 mL \( Set of 1 \)$/, price: 224, mrp: 999 }, 0.9],
    // the link carries the product id itself and says "View <name>" around the <h3>
    ['generic-lenskart-listing', 'https://www.lenskart.com/eyeglasses.html', 60, { name: /^Lenskart Hustlr Classic$/, price: 1200, mrp: 2000 }, 0.9],
    // ids on three status strips per card, links and photo boxes marked role="button", ₹ drawn by an icon font
    ['generic-firstcry-listing', 'https://www.firstcry.com/search?q=toys', 20, { name: /^Saregama Carvaan Mini Kids/, price: 3190 }, 0.9],
    // every card in a <div> of its own
    ['generic-bewakoof-listing', 'https://www.bewakoof.com/men-t-shirts', 30, { name: /^Men's Black Hangin Astronaut Graphic Printed Oversized T-shirt$/, price: 699, mrp: 1199 }, 0.9],
  ];
  for (const [fixture, url, atLeast, first, photos] of cases) {
    it(`${fixture.replace(/^generic-|-listing$/g, '')}: every card gives its product, name, price and photo`, async () => {
      const r = await read(fixture, url);
      expect(r.records.length).toBeGreaterThanOrEqual(atLeast);
      expect(share(r.records, (x) => x.name)).toBeGreaterThanOrEqual(0.9);
      expect(share(r.records, (x) => x.price !== null)).toBeGreaterThanOrEqual(0.9);
      expect(share(r.records, (x) => x.images.length > 0)).toBeGreaterThanOrEqual(photos);
      expect(r.records[0]!.name).toMatch(first.name);
      expect(r.records[0]!.price).toBe(first.price);
      if (first.mrp) expect(r.records[0]!.mrp).toBe(first.mrp);
      expect(new Set(r.records.map((x) => x.url)).size).toBe(r.records.length);
    });
  }
});

it("a product listed under another address than its card links to is read from the card's own link (Purplle: /<slug> → /product/<slug>)", async () => {
  const r = await read('generic-purplle-listing', 'https://www.purplle.com/search?q=lipstick');
  expect(r.productUrls.every((u) => u.startsWith('https://www.purplle.com/product/'))).toBe(true);
  expect(r.records.every((x) => r.productUrls.includes(x.url))).toBe(true);
});

it("an ItemList naming only the first cards of the grid gives way to the grid (Mamaearth: 6 of 16)", async () => {
  const r = await read('generic-mamaearth-listing', 'https://mamaearth.in/product-category/face-wash');
  expect(r.records.length).toBeGreaterThanOrEqual(16);
  expect(r.records.map((x) => x.url)).toContain('https://mamaearth.in/products/tea-tree-face-wash-charcoal-face-wash');
  expect(share(r.records, (x) => x.price !== null && x.images.length > 0)).toBe(1);
});
