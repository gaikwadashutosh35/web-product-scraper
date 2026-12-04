// The site configs bundled for the shops checked live on 26 Oct 2026 (configs/<host>.json, 1.10.1): what each one
// fixes on that shop's saved pages. Fixtures: the pages as Chrome showed them, scripts, styles and icons removed.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractListingRecords, extractProduct } from '../extension/src/extract.js';
import { productWithoutTab } from '../extension/src/pageread.js';
import { siteConfigFor } from '../extension/src/siteConfigs.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
const product = async (name: string, url: string) => { const html = page(name); return extractProduct(url, html, cheerio.load(html), 'x', offline); };
const listing = async (name: string, url: string, fetcher = offline) => { const html = page(name); return extractListingRecords(url, html, cheerio.load(html), fetcher); };

describe('bundled shop configs', () => {
  it('FirstCry: the name from the heading (its JSON-LD drops the dots), the MRP beside "MRP:"', async () => {
    const p = await product('shop-firstcry-product', 'https://www.firstcry.com/bonfino/bonfino-18-5-cm-premium-my-little-zoo-house-with-carry-handle-7-jungle-safari-plush-figurines-toys-lion-parrot-crocodile-elephant-monkey-giraffe-zebra-pretend-play-bis-certified/13195316/product-detail');
    expect(p.fields.name).toMatch(/^Bonfino 18\.5 cm Premium My Little Zoo House/);
    expect(p.fields.price).toBe(1198.99);
    expect(p.fields.mrp).toBe(1995);
  });

  it('Mamaearth: the price and MRP the page shows (a discount app), not the store data', async () => {
    const p = await product('shop-mamaearth-product', 'https://mamaearth.in/products/tea-tree-oil-control-face-wash-with-tea-tree-neem-for-normal-to-oily-skin-150-ml');
    expect(p.fields.price).toBe(382);
    expect(p.fields.mrp).toBe(449);
  });

  it("Mamaearth: a collection is read from its cards, not from the store's collection feed", async () => {
    // the feed answers with the undiscounted ₹449 and no compare-at price
    const feed = { fetchPage: async () => ({ ok: true, status: 200, body: Buffer.from(JSON.stringify({ products: [{ handle: 'tea-tree-oil-control-face-wash-with-tea-tree-neem-for-normal-to-oily-skin-150-ml', title: 'Tea Tree Face Wash', variants: [{ price: '449.00', compare_at_price: null }], images: [] }] })) }) } as never;
    const r = await listing('generic-mamaearth-listing', 'https://mamaearth.in/collections/face-wash', feed);
    expect(r.source).toBe('cards');
    expect(r.records[0]!.price).toBe(382);
    expect(r.records[0]!.mrp).toBe(449);
  });

  it('Nike India: the name without the subtitle run in, and the 8 gallery photos at full size', async () => {
    const p = await product('shop-nike-product-raw', 'https://www.nike.in/nike-air-jordan-1-mid-se-men-s-shoes/p/29402376');
    expect(p.fields.name).toBe("Nike Air Jordan 1 Mid SE Men's Shoes");
    expect(p.fields.brand).toBe('Nike');
    const photos = p.images.map((i) => i.upgradeUrl ?? i.url);
    expect(photos).toHaveLength(8);
    expect(photos.every((u) => /IQ5492-001_\d\.jpg/.test(u) && !u.includes('tr='))).toBe(true);
  });

  it("Bewakoof: the product's own photos only, not the recommended products'", async () => {
    const p = await product('generic-bewakoof-product', 'https://www.bewakoof.com/p/mens-black-hangin-astronaut-printed-t-shirt');
    expect(p.images.length).toBeGreaterThanOrEqual(7);
    expect(p.images.every((i) => /504166|hangin-astronaut/.test(i.upgradeUrl ?? i.url))).toBe(true);
  });

  it('Snapdeal: every card of the grid, read by its card', async () => {
    const r = await listing('generic-snapdeal-listing', 'https://www.snapdeal.com/search?keyword=water%20bottle');
    expect(r.records).toHaveLength(40);
    expect(r.records.every((x) => x.price !== null && x.mrp !== null && x.images.length)).toBe(true);
  });

  it('The Souled Store: card names without the "Online" of the photo text', async () => {
    const r = await listing('generic-souledstore-listing', 'https://www.thesouledstore.com/men/t-shirts');
    expect(r.records[0]!.name).toBe('X-Men: Laser Vision Oversized T-Shirts');
    expect(r.records.some((x) => / Online$/.test(x.name ?? ''))).toBe(false);
  });

  it('Nike India: the listing cards', async () => {
    const r = await listing('shop-nike-listing', 'https://www.nike.in/men/men-s-shoes/c/92564');
    expect(r.records.length).toBeGreaterThanOrEqual(36);
    expect(r.records.every((x) => /^https:\/\/www\.nike\.in\/[^/]+\/p\/\d+$/.test(x.url) && x.price !== null)).toBe(true);
  });

  it('Purplle and Tata CLiQ scroll the page once before it is read; the others do not', () => {
    const render = (u: string) => siteConfigFor(u).render;
    expect(render('https://www.purplle.com/search?q=lipstick')).toMatchObject({ readScrollRounds: 1, readScrollSteps: false });
    expect(render('https://www.tatacliq.com/search/?text=shoes')).toMatchObject({ readScrollRounds: 1, readScrollSteps: true });
    for (const u of ['https://www.flipkart.com/search?q=x', 'https://www.amazon.in/s?k=x', 'https://www.decathlon.in/search?query=x', 'https://shop.example/c']) expect(render(u).readScrollRounds).toBe(0);
  });
});

/** The page as a run fetches it (no tab): its raw HTML, with the user's saved rules (none here). */
describe('product pages read without a tab', () => {
  const served = (name: string) => {
    vi.stubGlobal('chrome', { storage: { sync: { get: async () => ({}) } } });
    vi.stubGlobal('fetch', async (u: string) => (u.startsWith('https://www.') && !u.endsWith('.json') && !u.endsWith('.js')
      ? new Response(page(name), { status: 200, headers: { 'content-type': 'text/html' } })
      : new Response('', { status: 404 })));
  };
  afterEach(() => vi.unstubAllGlobals());

  it('a page a script builds is left to a tab: its HTML is a shell with the site title and no price (Tata CLiQ)', async () => {
    served('shop-tatacliq-product-raw');
    expect(await productWithoutTab('https://www.tatacliq.com/mochi-mens-grey-walking-shoes/p-mp000000019583242')).toBeNull();
  });

  it('Nike India from its HTML alone: name, brand, price and the 8 photos from the page state', async () => {
    served('shop-nike-product-raw');
    const p = await productWithoutTab('https://www.nike.in/nike-air-jordan-1-mid-se-men-s-shoes/p/29402376');
    expect(p?.fields).toMatchObject({ name: "Nike Air Jordan 1 Mid SE Men's Shoes", brand: 'Nike', price: 12495 });
    expect(p?.images).toHaveLength(8);
  });

  it("Nike India: a subtitle that is only the kind (Men's Shoes) follows the title", async () => {
    served('shop-nike-product-raw-2');
    const p = await productWithoutTab('https://www.nike.in/nike-air-jordan-12-retro-men-s-shoes/p/29403127');
    expect(p?.fields.name).toBe(`Air Jordan 12 Retro "Fireside" Men's Shoes`);
  });
});
