// Real marketplace pages saved on 2026-09-16 (scripts other than JSON-LD and styles stripped), read exactly as the
// extension's content script reads them. These pin today's correct results so the extraction engine can be
// refactored without silently changing what users get.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio/slim';
import { extractListingRecords, extractProduct, isProductPage } from '../extension/src/extract.js';
import { siteConfigFor } from '../extension/src/siteConfigs.js';
import { detectPlatform } from '../src/url/classify.js';
import type { Fetcher } from '../src/http/fetcher.js';

const index = JSON.parse(readFileSync(new URL('./fixtures/pages/index.json', import.meta.url), 'utf8')) as Record<string, { url: string }>;
const offline: Fetcher = { fetchPage: async () => { throw new Error('offline test: no network'); } } as unknown as Fetcher;

function page(name: string) {
  const html = readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
  const url = index[name]!.url;
  const $ = cheerio.load(html);
  return { html, url, $ };
}

async function product(name: string) {
  const { html, url, $ } = page(name);
  return extractProduct(url, html, $, name, offline);
}

async function records(name: string) {
  const { html, url, $ } = page(name);
  return extractListingRecords(url, html, $, offline);
}

function classifiedAsProduct(name: string): boolean {
  const { html, url, $ } = page(name);
  const config = siteConfigFor(url);
  return isProductPage(url, html, $, detectPlatform(html, $, config.site.platform), config.site);
}

describe('Amazon.in (selectors config)', () => {
  it('product page: name, deal price (not the struck-out MRP), gallery thumbnails upgraded to originals', async () => {
    const p = await product('amazon-product');
    expect(p.isProductPage).toBe(true);
    expect(p.fields.name).toMatch(/^MEENAZ Mangalsutra/);
    expect(p.fields.price).toBe(249);
    expect(p.fields.mrp).toBe(1500);
    expect(p.fields.currency).toBe('INR');
    // Phase 6 quality report: the ASIN is the SKU (as on search cards) and the byline names the brand
    expect(p.fields.sku).toBe('B0BMXPKG62');
    expect(p.fields.brand).toBe('MEENAZ');
    expect(p.images.length).toBeGreaterThanOrEqual(5);
    expect(p.images[0]!.upgradeUrl).toMatch(/\/images\/I\/[A-Za-z0-9+-]+\.jpg$/);
  });
  it('search page: 48 organic cards with name, price, ASIN and image; sponsored ones skipped; next page found', async () => {
    const r = await records('amazon-listing');
    expect(classifiedAsProduct('amazon-listing')).toBe(false);
    expect(r.source).toBe('cards');
    expect(r.records).toHaveLength(48);
    expect(r.records.every((x) => x.name && x.price !== null && x.sku && x.images.length === 1)).toBe(true);
    expect(r.records[0]!.sku).toMatch(/^[A-Z0-9]{10}$/);
    expect(r.nextPages).toHaveLength(1);
    expect(r.productUrls.every((u) => !u.includes('/sspa/'))).toBe(true);
  });

  it('search cards carry the struck-out M.R.P as well as the price the shopper pays', async () => {
    const r = await records('amazon-listing');
    // the first card is the same product as amazon-product: ₹249 now, M.R.P ₹1,500
    expect(r.records[0]!.price).toBe(249);
    expect(r.records[0]!.mrp).toBe(1500);
    expect(r.records.filter((x) => x.mrp !== null).length).toBeGreaterThan(40);
    // an MRP is never below the price it belongs to
    expect(r.records.every((x) => x.mrp === null || x.price === null || x.mrp > x.price)).toBe(true);
  });
});

describe('Decathlon cards', () => {
  it('listing cards give the price and the struck-out original price', async () => {
    const r = await records('decathlon-listing');
    expect(r.records[0]!.price).toBe(499);
    expect(r.records[0]!.mrp).toBe(799);
  });
});

describe('Flipkart (JSON-LD product pages, scrambled-class search cards)', () => {
  it('product page: JSON-LD fields', async () => {
    const p = await product('flipkart-product');
    expect(p.isProductPage).toBe(true);
    expect(p.fields.name).toBe('bhanu diam brass mangalsutra Brass Mangalsutra');
    expect(p.fields.sku).toBe('MNGH3Z6Y4NHGMUEB');
    expect(p.fields.price).toBe(178);
    expect(p.fields.currency).toBe('INR');
    expect(p.fields.category).toBe('mangalsutra_tanmaniya');
    expect(p.fields.brand).toBe('bhanu diam');
    expect(p.fields.mrp).toBe(499);
    expect(p.images.length).toBeGreaterThanOrEqual(1);
  });
  it('search page (grid layout) is a listing of 40 cards, not a product', async () => {
    expect(classifiedAsProduct('flipkart-listing')).toBe(false);
    const r = await records('flipkart-listing');
    expect(r.records).toHaveLength(40);
    expect(r.records.every((x) => x.name && x.price !== null && x.sku && x.images.length === 1)).toBe(true);
    expect(r.nextPages[0]).toContain('page=2');
  });
  it('search page (list layout, "Add to Compare" glued to the link text) still gives clean names', async () => {
    expect(classifiedAsProduct('flipkart-mobiles')).toBe(false);
    const r = await records('flipkart-mobiles');
    expect(r.records).toHaveLength(24);
    expect(r.records.every((x) => x.name && !/Add to Compare/i.test(x.name) && x.price !== null && x.sku)).toBe(true);
    expect(r.records[0]!.currency).toBe('INR');
  });
});

describe('Decathlon.in (JSON-LD product pages, infinite-scroll search)', () => {
  it('product page: JSON-LD fields and CDN gallery', async () => {
    const p = await product('decathlon-product');
    expect(p.isProductPage).toBe(true);
    expect(p.fields.name).toMatch(/mountain hiking fleece jacket/);
    expect(p.fields.sku).toBe('8772946');
    expect(p.fields.price).toBe(499);
    expect(p.fields.mrp).toBe(799);
    expect(p.fields.brand).toBe('QUECHUA');
    expect(p.images.length).toBeGreaterThanOrEqual(6);
    // Phase 6 quality report: exactly the product's own photos, not the colour swatches, logos and recommendations
    // that a page-wide img[src*=mediadecathlon.com] gallery rule used to add
    expect(p.images.map((i) => new URL(i.url).pathname.split('/')[1])).toEqual(['p2607215', 'p2802089', 'p2802090', 'p2802088', 'p2327626', 'p2327625']);
  });
  it('search page: product cards with the product photo, not the "clearance" sticker', async () => {
    expect(classifiedAsProduct('decathlon-listing')).toBe(false);
    const r = await records('decathlon-listing');
    expect(r.records.length).toBeGreaterThanOrEqual(20);
    expect(r.records.every((x) => x.name && x.price !== null && x.images.length === 1)).toBe(true);
    expect(r.records.every((x) => !/sticker|clearance/i.test(x.images[0]!))).toBe(true);
  });
});

// 1.0.1: the brand line printed on each card
describe('brand on the saved marketplace listings', () => {
  it('reads the printed brand line of every card that has one, and nothing on cards without one', async () => {
    const amazon = await records('amazon-listing');
    expect(amazon.records.filter((x) => x.brand).length).toBe(35);
    expect(amazon.records.slice(0, 3).map((x) => x.brand)).toEqual(['MEENAZ', 'Generic', 'Rubans']);
    // a card with no brand line stays empty (its name happens to start with a seller name, which is not printed as a brand)
    expect(amazon.records.find((x) => x.url.includes('B0GXGH2H84'))?.brand).toBeNull();
    const flipkart = await records('flipkart-listing');
    expect(flipkart.records.every((x) => x.brand)).toBe(true);
    const phones = await records('flipkart-mobiles');
    expect(phones.records.every((x) => x.brand === null)).toBe(true);
    const decathlon = await records('decathlon-listing');
    expect(new Set(decathlon.records.map((x) => x.brand))).toEqual(new Set(['Quechua', 'Forclaz', 'Domyos', 'Simond', 'Wedze', 'Decathlon', 'Van Rysel']));
  });
});
