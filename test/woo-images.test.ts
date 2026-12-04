// WooCommerce photos (1.13.0): WordPress serves a big upload as "<name>-scaled.jpg" (2560 px, its "full size") or, turned
// upright, "<name>-rotated.jpg"; the gallery's 600 px copy ("<name>-600x600.jpg") is the same photo, kept once.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractListingRecords, extractProduct } from '../extension/src/extract.js';
import { imageIdentityKey } from '../src/images/resolution.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const base = readFileSync(new URL('./fixtures/matrix/woo-product.html', import.meta.url), 'utf8');

describe('WooCommerce block themes', () => {
  // the Product Collection block's cards and pager, as a live block-theme shop serves them (4 Nov 2026), trimmed
  const card = (id: number, slug: string, name: string, was: string, now: string) => `<li class="wc-block-product post-${id} product type-product status-publish has-post-thumbnail instock sale purchasable product-type-simple" data-wp-interactive="woocommerce/product-collection" data-wp-key="product-item-${id}">
    <div class="wc-block-components-product-image wp-block-woocommerce-product-image"><a href="https://shop.example/product/${slug}/"><img class="attachment-woocommerce_thumbnail size-woocommerce_thumbnail" src="https://shop.example/wp-content/uploads/2025/06/${slug}-300x225.jpeg" alt="${name}" width="300" height="225"></a></div>
    <h3 class="has-text-align-center wp-block-post-title"><a href="https://shop.example/product/${slug}/">${name}</a></h3>
    <div class="wp-block-woocommerce-product-price"><div class="wc-block-components-product-price"><del aria-hidden="true"><span class="woocommerce-Price-amount amount"><bdi><span class="woocommerce-Price-currencySymbol">&#36;</span>${was}</bdi></span></del> <ins aria-hidden="true"><span class="woocommerce-Price-amount amount"><bdi><span class="woocommerce-Price-currencySymbol">&#36;</span>${now}</bdi></span></ins></div></div>
  </li>`;
  const html = `<html><head><meta name="generator" content="WooCommerce 9.8.5"></head><body class="woocommerce woocommerce-page"><main>
    <ul class="wc-block-product-template wp-block-woocommerce-product-template">${card(1219, 'micro-trimmer', 'Micro Trimmer', '14.99', '12.00')}${card(1220, 'body-trimmer', 'Body Trimmer', '14.99', '12.99')}</ul>
    <nav class="wp-block-query-pagination"><a href="https://shop.example/shop/page/2/" class="wp-block-query-pagination-next">Next Page</a></nav></main></body></html>`;

  it('a Product Collection grid gives every card its name, price, MRP and photo, and the next page', async () => {
    const r = await extractListingRecords('https://shop.example/shop/', html, cheerio.load(html), offline);
    expect(r.records.map((x) => [x.url.replace(/\/$/, ''), x.name, x.price, x.mrp])).toEqual([
      ['https://shop.example/product/micro-trimmer', 'Micro Trimmer', 12, 14.99],
      ['https://shop.example/product/body-trimmer', 'Body Trimmer', 12.99, 14.99],
    ]);
    expect(r.records.every((x) => x.images.length === 1)).toBe(true);
    expect(r.nextPages.map((u) => u.replace(/\/$/, ''))).toEqual(['https://shop.example/shop/page/2']);
  });
});

describe('WooCommerce -scaled photos', () => {
  it('a -scaled full-size photo and its 600 px copy are one photo, the full size kept', async () => {
    const html = base.replace(/twist-bangle-1\.jpg"/g, 'twist-bangle-1-scaled.jpg"').replace('data-large_image_width="1600"', 'data-large_image_width="2560"');
    const p = await extractProduct('https://hallmark-co.example/product/silver-twist-bangle/', html, cheerio.load(html), 'x', offline);
    expect(p.images.map((i) => i.url.split('/').pop())).toEqual(['twist-bangle-1-scaled.jpg', 'twist-bangle-2.jpg']);
  });
  it('-scaled and -rotated name the same photo as the upload and its sizes', () => {
    const key = (f: string) => imageIdentityKey(`https://shop.example/wp-content/uploads/2024/03/${f}`);
    expect(new Set([key('bag.jpg'), key('bag-scaled.jpg'), key('bag-rotated.jpg'), key('bag-600x600.jpg')]).size).toBe(1);
    expect(key('bag-2.jpg')).not.toBe(key('bag.jpg'));
  });
});
