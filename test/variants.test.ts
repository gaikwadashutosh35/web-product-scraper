import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio/slim';
import { scraperConfigSchema } from '../src/config/schema.js';
import { parseProductPage } from '../src/parse/product.js';
import { parseShopifyProductJson, shopifyVariants } from '../src/parse/shopify.js';
import { wooVariations } from '../src/parse/woocommerce.js';
import { classifyPage } from '../src/parse/classify.js';
import { columns, productsOf, rows, storeTable, variantRows } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';
import type { Logger } from '../src/util/logger.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;
const page = (body: string, url = 'https://shop.example/p/tee') => {
  const html = `<!doctype html><html><head><title>Tee</title></head><body><main>${body}</main></body></html>`;
  const config = scraperConfigSchema.parse({ site: { name: 'x', startUrls: [url], allowedHosts: ['shop.example'] } });
  return { url, html, $: cheerio.load(html), config };
};

describe('variants from the shop data', () => {
  it('Shopify: options by name, own price, compare-at, SKU, stock and photo; a single default variant is no variants', () => {
    const p = parseShopifyProductJson(JSON.stringify({ product: {
      handle: 'tee', title: 'Tee', options: [{ name: 'Size' }, { name: 'Colour' }],
      images: [{ id: 7, src: '//cdn.shopify.com/tee-red.jpg' }],
      variants: [
        { option1: 'S', option2: 'Red', price: '900.00', compare_at_price: '1200.00', sku: 'T-S-R', available: true, image_id: 7 },
        { option1: 'M', option2: 'Red', price: '950.00', compare_at_price: null, sku: 'T-M-R', available: false, image_id: null },
      ] } }));
    expect(p?.variants).toEqual([
      { options: [{ name: 'Size', value: 'S' }, { name: 'Colour', value: 'Red' }], sku: 'T-S-R', price: 900, mrp: 1200, stock: 'in stock', image: 'https://cdn.shopify.com/tee-red.jpg' },
      { options: [{ name: 'Size', value: 'M' }, { name: 'Colour', value: 'Red' }], sku: 'T-M-R', price: 950, mrp: null, stock: 'out of stock', image: null },
    ]);
    expect(shopifyVariants({ variants: [{ option1: 'Default Title', price: '10' }] }, false)).toEqual([]);
    // the .js endpoint: option names as strings, values in `options`, prices in paise
    expect(shopifyVariants({ options: ['Size'], variants: [{ options: ['S'], price: 90000 }, { options: ['M'], price: 95000 }] }, true).map((v) => [v.options[0]!.value, v.price])).toEqual([['S', 900], ['M', 950]]);
  });

  it('schema.org ProductGroup: the page is a product, with the group\'s name and the variants\' lowest price', async () => {
    const ld = { '@context': 'https://schema.org', '@type': 'ProductGroup', name: 'Tee', variesBy: ['https://schema.org/size', 'https://schema.org/color'], brand: { '@type': 'Brand', name: 'Acme' },
      hasVariant: [
        { '@type': 'Product', sku: 'T-S', size: 'S', color: 'Blue', image: 'https://shop.example/s.jpg', offers: { '@type': 'Offer', price: '19.99', priceCurrency: 'USD', availability: 'https://schema.org/InStock' } },
        { '@type': 'Product', sku: 'T-M', size: 'M', color: 'Blue', offers: { '@type': 'Offer', price: '21.99', priceCurrency: 'USD', availability: 'https://schema.org/OutOfStock' } },
      ] };
    const { url, html, $, config } = page(`<script type="application/ld+json">${JSON.stringify(ld)}</script><h1>Tee</h1>`);
    const p = await parseProductPage({ url, html, $, config, platform: 'generic', log: silent });
    expect([p.fields.name, p.fields.brand, p.fields.price, p.fields.stock]).toEqual(['Tee', 'Acme', 19.99, 'in stock']);
    expect(p.variants!.map((v) => [v.options.map((o) => `${o.name}=${o.value}`).join(','), v.sku, v.price, v.stock, v.image])).toEqual([
      ['Size=S,Colour=Blue', 'T-S', 19.99, 'in stock', 'https://shop.example/s.jpg'],
      ['Size=M,Colour=Blue', 'T-M', 21.99, 'out of stock', null],
    ]);
    expect(classifyPage({ url, html, $, site: config.site, platform: 'generic' }).kind).toBe('product');
  });

  it('WooCommerce: variation JSON with labels and option texts from the form; "any" values', () => {
    const variations = [
      { attributes: { attribute_pa_size: 'small', attribute_colour: '' }, sku: 'W-S', display_price: 500, display_regular_price: 650, is_in_stock: true, image: { full_src: '/w-s.jpg' } },
      { attributes: { attribute_pa_size: 'large', attribute_colour: '' }, sku: 'W-L', display_price: 700, display_regular_price: 700, is_in_stock: false, image: {} },
    ];
    const { $ } = page(`<form class="variations_form" data-product_variations='${JSON.stringify(variations)}'>
      <label for="pa_size">Size</label><select id="pa_size" name="attribute_pa_size"><option value="">Choose</option><option value="small">Small</option><option value="large">Large</option></select>
      <select id="colour" name="attribute_colour"><option value="red">Red</option></select></form>`);
    expect(wooVariations($, 'https://shop.example/p/w')).toEqual([
      { options: [{ name: 'Size', value: 'Small' }, { name: 'Colour', value: 'Any' }], sku: 'W-S', price: 500, mrp: 650, stock: 'in stock', image: 'https://shop.example/w-s.jpg' },
      { options: [{ name: 'Size', value: 'Large' }, { name: 'Colour', value: 'Any' }], sku: 'W-L', price: 700, mrp: null, stock: 'out of stock', image: null },
    ]);
    expect(wooVariations(cheerio.load('<form class="variations_form" data-product_variations="false"></form>'), 'https://x')).toEqual([]);
  });
});

const tee: ScrapedItem = {
  at: 1, url: 'https://shop.example/p/tee', sourceWebsite: 'shop.example', platform: 'shopify', name: 'Tee', sku: 'T', externalId: null, price: 900, mrp: 1200, currency: 'INR',
  category: 'Tops', brand: 'Acme', description: 'Soft', images: ['https://cdn/a.jpg', 'https://cdn/b.jpg'], videos: [], detail: true, code: null, status: 'collected', error: null,
  variants: [
    { options: [{ name: 'Size', value: 'S' }], sku: 'T-S', price: 900, mrp: 1200, stock: 'in stock', image: null },
    { options: [{ name: 'Size', value: 'M' }], sku: 'T-M', price: 950, mrp: null, stock: 'out of stock', image: 'https://cdn/b.jpg' },
  ],
};
const ring: ScrapedItem = { ...tee, url: 'https://shop.example/p/ring', name: 'Ring', sku: 'R', variants: [], images: ['https://cdn/r.jpg'] };

describe('one row per variant', () => {
  const list = variantRows([ring, tee]); // newest first, as the list is kept
  it('rows carry the variant, its own price, SKU, stock and photo first; files keep the variant order', () => {
    expect(list.map((r) => [r.name, r.variant ?? null, r.sku, r.price, r.mrp, r.stock])).toEqual([
      ['Ring', null, 'R', 900, 1200, undefined],
      ['Tee', 'Size: S', 'T-S', 900, 1200, 'in stock'],
      ['Tee', 'Size: M', 'T-M', 950, null, 'out of stock'],
    ]);
    expect(list[2]!.images[0]).toBe('https://cdn/b.jpg');
    const cols = columns(['name', 'variants', 'sku', 'price'], undefined, list);
    expect(rows(list, cols).map((r) => r.slice(0, 2))).toEqual([['Tee', 'Size: S'], ['Tee', 'Size: M'], ['Ring', null]]);
    expect(productsOf(list).map((p) => [p.name, p.sku, p.price])).toEqual([['Ring', 'R', 900], ['Tee', 'T', 900]]);
  });

  it('Shopify import: the product row names the options, each variant row has its value, price and SKU', () => {
    const t = storeTable('shopify', list);
    const col = (r: number, h: string) => t.rows[r]![t.header.indexOf(h)];
    expect(t.products).toBe(2);
    expect([col(0, 'Title'), col(0, 'Option1 name'), col(0, 'Option1 value'), col(0, 'SKU'), col(0, 'Price'), col(0, 'Compare-at price')]).toEqual(['Tee', 'Size', 'S', 'T-S', 900, 1200]);
    expect([col(1, 'Title'), col(1, 'URL handle'), col(1, 'Option1 name'), col(1, 'Option1 value'), col(1, 'SKU'), col(1, 'Price'), col(1, 'Variant image URL')]).toEqual([null, 'tee', null, 'M', 'T-M', 950, 'https://cdn/b.jpg']);
    expect([col(2, 'URL handle'), col(2, 'Product image URL')]).toEqual(['tee', 'https://cdn/b.jpg']);
    expect([col(3, 'Title'), col(3, 'Option1 name'), col(3, 'Option1 value')]).toEqual(['Ring', 'Title', 'Default Title']);
  });

  it('WooCommerce import: a variable product, then variations pointing at its SKU', () => {
    const t = storeTable('woocommerce', list);
    const rec = (r: number) => Object.fromEntries(t.header.map((h, i) => [h, t.rows[r]![i]]));
    expect(rec(0)).toMatchObject({ Type: 'variable', SKU: 'T', Name: 'Tee', 'Attribute 1 name': 'Size', 'Attribute 1 value(s)': 'S, M', 'Attribute 1 visible': 1, 'Attribute 1 global': 0 });
    expect(rec(1)).toMatchObject({ Type: 'variation', SKU: 'T-S', Parent: 'T', Name: 'Tee - S', 'Regular price': 1200, 'Sale price': 900, 'In stock?': 1, 'Attribute 1 value(s)': 'S' });
    expect(rec(2)).toMatchObject({ Type: 'variation', SKU: 'T-M', Parent: 'T', 'Regular price': 950, 'Sale price': null, 'In stock?': 0, Images: 'https://cdn/b.jpg' });
    expect(rec(3)).toMatchObject({ Type: 'simple', SKU: 'R', Name: 'Ring' });
  });
});
