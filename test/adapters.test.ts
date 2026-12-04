// Phase 3: the platform-adapter interface. Adapters supplement the generic engine; a failing adapter never breaks a page.
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { ADAPTERS, adapterFor, detectAdapter, runAdapter, type PlatformAdapter } from '../src/parse/adapters/index.js';
import { parseProductPage } from '../src/parse/product.js';
import { scraperConfigSchema } from '../src/config/schema.js';
import { detectPlatform } from '../src/url/classify.js';
import type { Logger } from '../src/util/logger.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;
const config = (url: string) => scraperConfigSchema.parse({ site: { name: 'x', startUrls: [url], allowedHosts: [new URL(url).hostname] } });

const MAGENTO = `<!doctype html><html><head><script type="text/x-magento-init">{"[data-gallery-role=gallery-placeholder]":{"mage/gallery/gallery":{"data":[{"thumb":"/media/catalog/product/cache/t/r/ring.jpg","img":"/media/catalog/product/cache/i/r/ring.jpg","full":"/media/catalog/product/r/i/ring.jpg","caption":"Solitaire Ring front"},{"full":"/media/catalog/product/r/i/ring-side.jpg","caption":"side"}]}}}</script></head>
<body class="catalog-product-view"><div class="breadcrumbs"><ul class="items"><li class="item home"><a href="/">Home</a></li><li class="item"><a href="/jewellery.html">Jewellery</a></li><li class="item"><a href="/jewellery/rings.html">Rings</a></li><li class="item product"><strong>Solitaire Ring</strong></li></ul></div>
<div class="product-info-main"><h1 class="page-title"><span class="base">Solitaire Ring</span></h1><div class="product attribute sku"><strong class="type">SKU</strong><div class="value">MG-RING-01</div></div>
<div class="product-info-price"><div class="price-box" data-role="priceBox"><span class="old-price"><span class="price-container"><span class="price-wrapper" data-price-type="oldPrice" data-price-amount="4999"><span class="price">₹4,999</span></span></span></span><span class="special-price"><span class="price-container"><span class="price-wrapper" data-price-type="finalPrice" data-price-amount="2999"><span class="price">₹2,999</span></span></span></span></div></div>
<div class="product attribute manufacturer"><div class="value">Aurum</div></div><div class="product attribute description"><div class="value">A classic solitaire.</div></div></div></body></html>`;

const BIGCOMMERCE = `<!doctype html><html><head><script src="https://cdn11.bigcommerce.com/s-abc/stencil/theme.js"></script></head><body>
<ul class="breadcrumbs"><li class="breadcrumb"><a href="/">Home</a></li><li class="breadcrumb"><a href="/necklaces/">Necklaces</a></li><li class="breadcrumb is-active"><a href="/pearl-necklace/">Pearl Necklace</a></li></ul>
<section class="productView"><div class="productView-images"><ul class="productView-thumbnails"><li><a data-image-gallery-item data-image-gallery-new-image-url="https://cdn11.bigcommerce.com/s-abc/images/stencil/1280x1280/products/12/34/pearl__01.jpg" href="#"><img alt="Pearl Necklace" src="https://cdn11.bigcommerce.com/s-abc/images/stencil/100x100/products/12/34/pearl__01.jpg"></a></li><li><a data-image-gallery-item data-image-gallery-new-image-url="https://cdn11.bigcommerce.com/s-abc/images/stencil/1280x1280/products/12/34/pearl__02.jpg" href="#"><img alt="clasp" src="x.jpg"></a></li></ul></div>
<div class="productView-details"><h1 class="productView-title">Pearl Necklace</h1><h2 class="productView-brand"><a href="/brands/oceana/">Oceana</a></h2><dl class="productView-info"><dt class="productView-info-name">SKU:</dt><dd class="productView-info-value" data-product-sku>PN-778</dd></dl>
<div class="productView-price"><div class="price-section price-section--withoutTax rrp-price--withoutTax"><span class="price price--rrp">$120.00</span></div><div class="price-section price-section--withoutTax"><span class="price price--withoutTax" data-product-price-without-tax>$89.00</span></div></div></div>
<div id="tab-description">Freshwater pearls on a silver chain.</div></section></body></html>`;

describe('adapter registry', () => {
  it('detects each platform from its markers and maps ids to adapters', () => {
    expect(detectAdapter(MAGENTO, cheerio.load(MAGENTO))?.id).toBe('magento');
    expect(detectAdapter(BIGCOMMERCE, cheerio.load(BIGCOMMERCE))?.id).toBe('bigcommerce');
    expect(detectAdapter('<html><script>window.Shopify = {}</script></html>', cheerio.load('<html></html>'))?.id).toBe('shopify');
    expect(detectAdapter('<html><body class="woocommerce"></body></html>', cheerio.load('<body class="woocommerce"></body>'))?.id).toBe('woocommerce');
    expect(detectAdapter('<html><body><p>plain</p></body></html>', cheerio.load('<p>plain</p>'))).toBeNull();
    expect(detectPlatform(MAGENTO, cheerio.load(MAGENTO), 'auto')).toBe('magento');
    expect(detectPlatform(MAGENTO, cheerio.load(MAGENTO), 'generic')).toBe('generic');
    for (const a of ADAPTERS) expect(adapterFor(a.id)).toBe(a);
    expect(adapterFor('generic')).toBeNull();
  });

  it('a PrestaShop product page (body class "page-product") is not Magento', () => {
    const ps = '<html><body id="product" class="lang-en layout-full-width page-product product-id-1"><h1>Mug</h1></body></html>';
    expect(detectAdapter(ps, cheerio.load(ps))).toBeNull();
  });

  it('a throwing adapter is reported and skipped; the page is still read generically', async () => {
    const broken: PlatformAdapter = { id: 'magento', fieldSource: 'magento', detect: () => true, extractProduct: () => { throw new Error('boom'); } };
    const errors: string[] = [];
    expect(runAdapter(broken, { url: 'https://x/p', html: '', $: cheerio.load('') }, (e) => errors.push(e.message))).toBeNull();
    expect(errors).toEqual(['boom']);
  });
});

describe('Magento adapter', () => {
  it('reads sku, final vs old price, brand, category, description and the gallery JSON (full-size URLs first)', async () => {
    const url = 'https://shop.example/solitaire-ring.html';
    const $ = cheerio.load(MAGENTO);
    const p = await parseProductPage({ url, html: MAGENTO, $, config: config(url), platform: 'magento', log: silent });
    expect(p.sources[0]).toBe('magento:gallery-json');
    expect(p.fields.name).toBe('Solitaire Ring');
    expect(p.fields.sku).toBe('MG-RING-01');
    expect(p.fields.price).toBe(2999);
    expect(p.fields.mrp).toBe(4999);
    expect(p.fields.currency).toBe('INR');
    expect(p.fields.brand).toBe('Aurum');
    expect(p.fields.category).toBe('Rings');
    expect(p.fields.description).toBe('A classic solitaire.');
    expect(p.evidence.price).toMatchObject({ source: 'magento', confidence: 0.9 });
    expect(p.images.map((i) => i.url)).toEqual(['https://shop.example/media/catalog/product/r/i/ring.jpg', 'https://shop.example/media/catalog/product/r/i/ring-side.jpg']);
    expect(p.images[0]?.alt).toBe('Solitaire Ring front');
    expect(p.needsReview).toEqual([]);
  });
  it('lists products and the next page on a category page', () => {
    const $ = cheerio.load('<ol class="products list items product-items"><li class="item product product-item"><a class="product-item-link" href="/a.html">A</a></li><li class="item product product-item"><a class="product-item-link" href="/b.html">B</a></li></ol><div class="pages"><a class="action next" href="/rings.html?p=2">Next</a></div>');
    expect(adapterFor('magento')!.extractListing!({ url: 'https://shop.example/rings.html', html: '', $ })).toEqual({ productUrls: ['https://shop.example/a.html', 'https://shop.example/b.html'], nextPages: ['https://shop.example/rings.html?p=2'] });
  });
});

describe('BigCommerce adapter', () => {
  it('reads sku, price vs RRP, brand, category, description and the full-size gallery URLs', async () => {
    const url = 'https://shop.example/pearl-necklace/';
    const $ = cheerio.load(BIGCOMMERCE);
    const p = await parseProductPage({ url, html: BIGCOMMERCE, $, config: config(url), platform: 'bigcommerce', log: silent });
    expect(p.sources[0]).toBe('bigcommerce:markup');
    expect(p.fields.name).toBe('Pearl Necklace');
    expect(p.fields.sku).toBe('PN-778');
    expect(p.fields.price).toBe(89);
    expect(p.fields.mrp).toBe(120);
    expect(p.fields.currency).toBe('USD');
    expect(p.fields.brand).toBe('Oceana');
    expect(p.fields.category).toBe('Necklaces');
    expect(p.fields.description).toBe('Freshwater pearls on a silver chain.');
    expect(p.images.map((i) => i.url)).toEqual(['https://cdn11.bigcommerce.com/s-abc/images/stencil/1280x1280/products/12/34/pearl__01.jpg', 'https://cdn11.bigcommerce.com/s-abc/images/stencil/1280x1280/products/12/34/pearl__02.jpg']);
    expect(p.images[0]?.alt).toBe('Pearl Necklace');
  });
  it('lists products and the next page on a category page', () => {
    const $ = cheerio.load('<ul class="productGrid"><li class="product"><article class="card"><h4 class="card-title"><a href="/a/">A</a></h4></article></li><li class="product"><article class="card"><h4 class="card-title"><a href="/b/">B</a></h4></article></li></ul><ul class="pagination-list"><li class="pagination-item pagination-item--next"><a href="/necklaces/?page=2">Next</a></li></ul>');
    expect(adapterFor('bigcommerce')!.extractListing!({ url: 'https://shop.example/necklaces/', html: '', $ })).toEqual({ productUrls: ['https://shop.example/a/', 'https://shop.example/b/'], nextPages: ['https://shop.example/necklaces/?page=2'] });
  });
});

describe('Shopify and WooCommerce through the adapter interface', () => {
  it('Shopify: embedded product JSON gives fields, compare-at price and originals; the endpoint parser works too', async () => {
    const html = `<html><head><script>window.Shopify = {}; var meta = {"product":{"id":11,"vendor":"Acme","type":"Mangalsutra","variants":[{"id":1,"price":49900,"compare_at_price":99900,"sku":"MS-11"}]}};\n</script></head><body></body></html>`;
    const url = 'https://shop.example/products/heart-mangalsutra';
    const $ = cheerio.load(html);
    const p = await parseProductPage({ url, html, $, config: config(url), platform: 'shopify', log: silent });
    expect(p.sources[0]).toBe('shopify:analytics-meta');
    expect(p.fields.price).toBe(499);
    expect(p.fields.mrp).toBe(999);
    expect(p.fields.sku).toBe('MS-11');
    expect(p.fields.brand).toBe('Acme');
    expect(p.fields.handle).toBe('heart-mangalsutra');
    const viaEndpoint = adapterFor('shopify')!.parseNativeProduct!(JSON.stringify({ product: { handle: 'ring', title: 'Ring', vendor: 'V', variants: [{ price: '10.00', compare_at_price: '15.00' }], images: [{ src: '//cdn.shopify.com/s/files/1/1/1/1/files/ring.jpg', width: 2000 }] } }));
    expect(viaEndpoint).toMatchObject({ name: 'Ring', brand: 'V', price: 10, mrp: 15, source: 'product-json-endpoint' });
    expect(viaEndpoint?.images[0]).toMatchObject({ url: 'https://cdn.shopify.com/s/files/1/1/1/1/files/ring.jpg', source: 'shopify-json', gallery: true });
    expect(adapterFor('shopify')!.nativeProductEndpoint!(url)).toBe('https://shop.example/products/heart-mangalsutra.json');
  });
  it('WooCommerce: sale price, regular price, sku and category through the adapter', async () => {
    const html = '<html><body class="woocommerce"><div class="summary"><h1 class="product_title">Necklace</h1><p class="price"><del><span class="amount">₹1,299</span></del> <ins><span class="amount">₹899</span></ins></p><span class="sku">NK-9</span><span class="posted_in">Category: <a href="/product-category/necklaces/">Necklaces</a></span></div></body></html>';
    const url = 'https://shop.example/product/necklace/';
    const $ = cheerio.load(html);
    const p = await parseProductPage({ url, html, $, config: config(url), platform: 'woocommerce', log: silent });
    expect(p.sources[0]).toBe('woocommerce:markup');
    expect(p.fields).toMatchObject({ name: 'Necklace', sku: 'NK-9', price: 899, mrp: 1299, category: 'Necklaces' });
    expect(p.evidence.price?.source).toBe('woocommerce');
  });
});

// found by the Phase 6 quality report: the WooCommerce shop page gave 8 rows for 3 products
describe('WooCommerce shop page through the extension', () => {
  it('add-to-basket links are not products, and each product is one row with its sale price', async () => {
    const { readFileSync } = await import('node:fs');
    const { extractListingRecords } = await import('../extension/src/extract.js');
    const url = 'https://hallmark-co.example/product-category/jewellery/bangles/';
    const html = readFileSync(new URL('./fixtures/matrix/woo-shop.html', import.meta.url), 'utf8');
    const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
    const r = await extractListingRecords(url, html, cheerio.load(html), offline);
    expect(r.records.map((x) => x.url)).toEqual([
      'https://hallmark-co.example/product/silver-twist-bangle',
      'https://hallmark-co.example/product/hammered-cuff',
      'https://hallmark-co.example/product/bespoke-gold-kada',
    ]);
    expect(r.records.map((x) => [x.price, x.mrp, x.currency])).toEqual([[64, 85, 'GBP'], [120, null, 'GBP'], [null, null, null]]);
  });
});
