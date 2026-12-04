import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio/slim';
import { scraperConfigSchema } from '../src/config/schema.js';
import { parseProductPage } from '../src/parse/product.js';
import { parseShopifyProductJson } from '../src/parse/shopify.js';
import { ratingFrom, stockFromAvailable, stockFromSchema } from '../src/parse/stock.js';
import { columns } from '../extension/src/exports.js';
import { applyFields } from '../extension/src/record.js';
import type { ScrapedItem } from '../extension/src/types.js';
import type { Logger } from '../src/util/logger.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;
const parse = (body: string) => {
  const url = 'https://shop.example/p/ring';
  const html = `<!doctype html><html><head><title>Ring</title></head><body><main>${body}</main></body></html>`;
  const config = scraperConfigSchema.parse({ site: { name: 'x', startUrls: [url], allowedHosts: ['shop.example'] } });
  return parseProductPage({ url, html, $: cheerio.load(html), config, platform: 'generic', log: silent });
};

describe('stock and rating', () => {
  it('schema.org availability in any spelling', () => {
    expect(stockFromSchema('https://schema.org/InStock')).toBe('in stock');
    expect(stockFromSchema('http://schema.org/OutOfStock')).toBe('out of stock');
    expect(stockFromSchema('SoldOut')).toBe('out of stock');
    expect(stockFromSchema('PreOrder')).toBe('pre-order');
    expect(stockFromSchema('in stock')).toBe('in stock');
    expect(stockFromSchema('available soon')).toBeNull();
  });
  it('stock statuses in the shop\'s language, matched whole: "Нет в наличии" is not "В наличии"', () => {
    expect(stockFromSchema('В наличии')).toBe('in stock');
    expect(stockFromSchema('Нет в наличии')).toBe('out of stock');
    expect(stockFromSchema('В наявності')).toBe('in stock');
    expect(stockFromSchema('Auf Lager')).toBe('in stock');
    expect(stockFromSchema('Nicht auf Lager')).toBe('out of stock');
    expect(stockFromSchema('Rupture de stock')).toBe('out of stock');
    expect(stockFromSchema('Agotado')).toBe('out of stock');
    expect(stockFromSchema('Предзаказ')).toBe('pre-order');
    expect(stockFromSchema('Наличие уточняйте')).toBeNull();
  });
  it('Shopify flags: one available variant is enough, unknown stays unknown', () => {
    expect(stockFromAvailable([false, true])).toBe('in stock');
    expect(stockFromAvailable([false, false])).toBe('out of stock');
    expect(stockFromAvailable([undefined])).toBeNull();
    const p = parseShopifyProductJson(JSON.stringify({ product: { handle: 'ring', title: 'Ring', variants: [{ price: '10.00', available: false }] } }));
    expect(p?.stock).toBe('out of stock');
  });
  it('ratings are put on a 5-point scale; impossible values are dropped', () => {
    expect(ratingFrom('4.6')).toBe(4.6);
    expect(ratingFrom(9, 10)).toBe(4.5);
    expect(ratingFrom(7)).toBeNull();
  });
  it('JSON-LD: in stock when any offer is, rating and review count from aggregateRating', async () => {
    const ld = { '@context': 'https://schema.org', '@type': 'Product', name: 'Ring', offers: [{ '@type': 'Offer', price: '10', availability: 'https://schema.org/OutOfStock' }, { '@type': 'Offer', price: '12', availability: 'https://schema.org/InStock' }], aggregateRating: { '@type': 'AggregateRating', ratingValue: '4.3', reviewCount: '128' } };
    const p = await parse(`<script type="application/ld+json">${JSON.stringify(ld)}</script><h1>Ring</h1>`);
    expect([p.fields.stock, p.fields.rating, p.fields.review_count]).toEqual(['in stock', 4.3, 128]);
    expect(p.evidence.stock?.evidence).toBe('Product.offers.availability');
  });
  it('microdata: availability link and aggregateRating', async () => {
    const p = await parse(`<div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Ring</h1><span itemprop="offers" itemscope itemtype="https://schema.org/Offer"><span itemprop="price" content="10">₹10</span><link itemprop="availability" href="https://schema.org/OutOfStock">Sold out</span><div itemprop="aggregateRating" itemscope itemtype="https://schema.org/AggregateRating"><span itemprop="ratingValue">4.8</span> from <span itemprop="ratingCount">12</span></div></div>`);
    expect([p.fields.stock, p.fields.rating, p.fields.review_count]).toEqual(['out of stock', 4.8, 12]);
  });
  it('a page that says nothing gets no stock or rating (no guessing from "in stock" text)', async () => {
    const p = await parse('<h1>Ring</h1><p class="price">₹10</p><p>In stock, ships today. Rated 5 stars!</p>');
    expect([p.fields.stock, p.fields.rating, p.fields.review_count]).toEqual([null, null, null]);
  });
  it('the columns come and go with the tick and the data', () => {
    const it: ScrapedItem = { at: 1, url: 'https://shop.example/p/1', sourceWebsite: 'shop.example', platform: 'generic', name: 'Ring', sku: null, externalId: null, price: 10, mrp: null, currency: 'INR', category: null, brand: null, description: null, images: [], videos: [], detail: true, code: null, status: 'collected', error: null, stock: 'in stock', rating: 4.5, reviewCount: 20 };
    const keys = (fields: Parameters<typeof columns>[0], item: ScrapedItem) => columns(fields, undefined, [item]).map((c) => c.key);
    expect(keys(['name', 'stock', 'rating'], it)).toEqual(expect.arrayContaining(['stock', 'rating', 'reviews']));
    expect(keys(['name', 'stock', 'rating'], { ...it, stock: null, rating: null, reviewCount: null })).not.toContain('stock');
    expect(applyFields(it, ['name'])).toMatchObject({ stock: null, rating: null, reviewCount: null });
  });
});
