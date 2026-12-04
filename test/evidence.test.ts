// Phase 1 of the universal-scraper spec: per-field evidence and confidence, current price kept apart from the
// MRP, brand, the single page classifier, and the generic (semantic / label) layer.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio/slim';
import { extractProduct } from '../extension/src/extract.js';
import { siteConfigFor } from '../extension/src/siteConfigs.js';
import { scraperConfigSchema } from '../src/config/schema.js';
import { classifyPage, hasTopLevelJsonLdProduct } from '../src/parse/classify.js';
import { extractGenericFields } from '../src/parse/html.js';
import { parseProductPage } from '../src/parse/product.js';
import { parseShopifyProductJson } from '../src/parse/shopify.js';
import { extractWooCommerceProduct } from '../src/parse/woocommerce.js';
import type { Fetcher } from '../src/http/fetcher.js';
import type { Logger } from '../src/util/logger.js';

const index = JSON.parse(readFileSync(new URL('./fixtures/pages/index.json', import.meta.url), 'utf8')) as Record<string, { url: string }>;
const offline: Fetcher = { fetchPage: async () => { throw new Error('offline'); } } as unknown as Fetcher;
const silent = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;
const fixture = (name: string) => { const html = readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8'); return { html, url: index[name]!.url, $: cheerio.load(html) }; };
const genericConfig = (url: string) => scraperConfigSchema.parse({ site: { name: 'x', startUrls: [url], allowedHosts: [new URL(url).hostname] } });

describe('evidence: every field says where it came from', () => {
  it('Flipkart product: JSON-LD fields carry json-ld evidence, brand read, MRP separate from price', async () => {
    const { html, url, $ } = fixture('flipkart-product');
    const p = await extractProduct(url, html, $, 'x', offline);
    expect(p.evidence.sku).toMatchObject({ source: 'json-ld', confidence: 0.9 });
    expect(p.evidence.price?.evidence).toBe('Product.offers.price');
    expect(p.fields.brand).toBe('bhanu diam');
    expect(p.fields.price).toBe(178);
    expect(p.fields.mrp).toBe(499);
    expect(p.fields.mrp!).toBeGreaterThan(p.fields.price!);
    expect(p.needsReview).toEqual([]);
  });
  it('Amazon product: selector evidence for name and price; struck-out MRP 1500 never becomes the price', async () => {
    const { html, url, $ } = fixture('amazon-product');
    const p = await extractProduct(url, html, $, 'x', offline);
    expect(p.evidence.name).toMatchObject({ source: 'selector', evidence: '#productTitle' });
    expect(p.fields.price).toBe(249);
    expect(p.fields.mrp).toBe(1500);
    // the SKU is the ASIN from the config's selector (since Phase 6); "Model number" prose is still never read as a code
    expect(p.fields.sku).toBe('B0BMXPKG62');
    expect(p.evidence.sku?.source).toBe('selector');
  });
  it('Decathlon product: brand from JSON-LD, MRP from the "MRP" label, category from breadcrumbs', async () => {
    const { html, url, $ } = fixture('decathlon-product');
    const p = await extractProduct(url, html, $, 'x', offline);
    expect(p.fields.brand).toBe('QUECHUA');
    expect(p.fields.price).toBe(499);
    expect(p.fields.mrp).toBe(799);
    expect(p.evidence.mrp?.source).toBe('label');
    expect(p.evidence.category?.source).toBe('breadcrumb');
    // Phase 6 quality report: Decathlon's trail stops at the category, it does not end with the product
    expect(p.fields.category).toBe('Fleeces & Pullovers');
    expect(p.needsReview).toEqual([]);
  });
  it('a page with nothing but a title marks name and price for review instead of inventing them', async () => {
    const url = 'https://shop.example/some/page';
    const $ = cheerio.load('<html><head><title>Just a page</title></head><body><p>Nothing here</p></body></html>');
    const p = await parseProductPage({ url, html: $.html(), $, config: genericConfig(url), platform: 'generic', log: silent });
    expect(p.fields.price).toBeNull();
    expect(p.evidence.name).toMatchObject({ source: 'title', confidence: 0.35 });
    expect(p.needsReview).toEqual(expect.arrayContaining(['name', 'price']));
  });
});

describe('MRP stays apart from the current price', () => {
  it('Shopify variants: compare_at_price above the price becomes the MRP; equal or missing does not', () => {
    const p = parseShopifyProductJson(JSON.stringify({ product: { handle: 'ring', title: 'Ring', variants: [{ price: '499.00', compare_at_price: '999.00', sku: 'R1' }, { price: '549.00', compare_at_price: '999.00' }], images: [] } }));
    expect(p?.price).toBe(499);
    expect(p?.compareAtPrice).toBe(999);
    const same = parseShopifyProductJson(JSON.stringify({ product: { handle: 'ring', title: 'Ring', variants: [{ price: '499.00', compare_at_price: '499.00' }], images: [] } }));
    expect(same?.compareAtPrice).toBeNull();
  });
  it('WooCommerce sale price: <ins> is the price, <del> the regular price', () => {
    const $ = cheerio.load('<div class="summary"><h1 class="product_title">Necklace</h1><p class="price"><del><span class="amount">₹1,299</span></del> <ins><span class="amount">₹899</span></ins></p><span class="sku">NK-9</span></div>');
    const w = extractWooCommerceProduct($, 'https://shop.example/product/necklace');
    expect(w.price).toBe(899);
    expect(w.regularPrice).toBe(1299);
  });
  it('generic markup: a struck-out amount is the MRP, the plain amount is the price; a "SKU:" label is read', () => {
    const $ = cheerio.load('<main><h1>Gold Pendant</h1><div class="price-box"><span class="price">₹1,199</span><s class="old-price">₹2,499</s></div><p>SKU: GP-2024-7</p><div class="description">A pendant.</div></main>');
    const g = extractGenericFields($);
    expect(g.price?.value).toBe(1199);
    expect(g.mrp?.value).toBe(2499);
    expect(g.mrp?.source).toBe('semantic');
    expect(g.sku).toMatchObject({ value: 'GP-2024-7', source: 'label' });
    expect(g.description?.value).toBe('A pendant.');
  });
  it('an "MRP" that is not above the price is dropped', async () => {
    const url = 'https://shop.example/p/1';
    const $ = cheerio.load('<main><h1>Item</h1><span class="price">₹500</span><del>₹400</del></main>');
    const p = await parseProductPage({ url, html: $.html(), $, config: genericConfig(url), platform: 'generic', log: silent });
    expect(p.fields.price).toBe(500);
    expect(p.fields.mrp).toBeNull();
  });
});

describe('page classification: one decision with reasons', () => {
  const classify = (name: string) => { const { html, url, $ } = fixture(name); const config = siteConfigFor(url); return classifyPage({ url, html, $, site: config.site, platform: 'generic' }); };
  it('Flipkart search embeds Products inside an ItemList: a search listing, not a product', () => {
    const c = classify('flipkart-mobiles');
    expect(c.kind).toBe('search');
    expect(c.confidence).toBeGreaterThan(0.9);
    expect(c.reasons.join(' ')).toMatch(/listing pattern/);
  });
  it('product pages classify as product with the JSON-LD reason', () => {
    expect(classify('flipkart-product')).toMatchObject({ kind: 'product', reasons: ['top-level JSON-LD Product'] });
    expect(classify('decathlon-product').kind).toBe('product');
    expect(classify('amazon-product').kind).toBe('product');
  });
  it('listings classify as search / listing', () => {
    expect(classify('amazon-listing').kind).toBe('search');
    expect(classify('decathlon-listing').kind).toBe('search');
    expect(classify('flipkart-listing').kind).toBe('search');
  });
  it('ItemList children do not count as a top-level Product; a Product in @graph or mainEntity does', () => {
    expect(hasTopLevelJsonLdProduct([{ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: { '@type': 'Product', name: 'x' } }] }])).toBe(false);
    expect(hasTopLevelJsonLdProduct([{ '@graph': [{ '@type': 'WebPage' }, { '@type': 'Product', name: 'x' }] }])).toBe(true);
    expect(hasTopLevelJsonLdProduct([{ '@type': 'WebPage', mainEntity: { '@type': 'Product' } }])).toBe(true);
  });
  it('an unknown shop: two or more product-looking links make a listing, a cart URL is a cart, root is homepage', () => {
    const url = 'https://shop.example/collections/all';
    const $ = cheerio.load('<html><body><a href="/products/a">A</a><a href="/products/b">B</a><a href="/products/c">C</a></body></html>');
    const c = classifyPage({ url, html: $.html(), $, site: genericConfig(url).site, platform: 'shopify' });
    expect(c.kind).toBe('collection');
    expect(classifyPage({ url: 'https://shop.example/cart', html: '', $: cheerio.load(''), site: genericConfig(url).site, platform: 'generic' }).kind).toBe('cart');
    expect(classifyPage({ url: 'https://shop.example/', html: '', $: cheerio.load('<body></body>'), site: genericConfig(url).site, platform: 'generic' }).kind).toBe('homepage');
  });
});

// found by the Phase 6 quality report: a React store names its price only with data-testid, behind hashed classes
describe('generic markup on an app with hashed class names', () => {
  it('reads the price named by data-testid, with its own currency, and keeps the struck-out MRP apart', async () => {
    const { readFileSync } = await import('node:fs');
    const { extractProduct } = await import('../extension/src/extract.js');
    const url = 'https://zevar.example/products/kundan-choker-necklace';
    const html = readFileSync(new URL('./fixtures/matrix/react-product.html', import.meta.url), 'utf8');
    const p = await extractProduct(url, html, cheerio.load(html), 'x', offline);
    expect(p.fields).toMatchObject({ name: 'Kundan Choker Necklace', sku: 'ZS-NK-2291', price: 2450, mrp: 3100, currency: 'INR' });
    expect(p.evidence.price?.evidence).toContain('selling-price');
  });
});

// found by the 1.9.0 live check: Decathlon India's product page holds the "frequently bought together" bundle as
// groupPrice { sellingPrice: 597, mrp: 1097 }; the product itself is ₹99 with an MRP of ₹199
describe('a bundle on the product page is not the product', () => {
  it("Decathlon India: the MRP is the product's, not the bundle's", async () => {
    const { html, url, $ } = fixture('decathlon-in-product-bundle');
    const p = await extractProduct(url, html, $, 'x', offline);
    expect(p.fields.price).toBe(99);
    expect(p.fields.mrp).not.toBe(1097);
    expect([199, null]).toContain(p.fields.mrp);
  });
});
