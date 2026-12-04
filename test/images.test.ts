import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio';
import { imageIdentityKey, looksLikeThumbnail, sizeHint, upgradeCandidate } from '../src/images/resolution.js';
import { collectHtmlImages } from '../src/parse/html.js';
import { selectProductImages } from '../src/parse/images.js';
import { parseSrcset, pickLargest } from '../src/parse/srcset.js';
import type { ImageCandidate } from '../src/types.js';

describe('srcset', () => {
  it('parses width and density descriptors and picks the largest', () => {
    const list = parseSrcset('/a_360x.jpg 360w, /a_720x.jpg 720w,/a_1080x.jpg 1080w');
    expect(list.map((c) => c.width)).toEqual([360, 720, 1080]);
    expect(pickLargest(list)?.url).toBe('/a_1080x.jpg');
    expect(parseSrcset('/x.jpg 1x, /x@2x.jpg 2x').map((c) => c.density)).toEqual([1, 2]);
  });
});

describe('resolution heuristics', () => {
  it('recognises Shopify, WooCommerce and generic thumbnail conventions', () => {
    expect(looksLikeThumbnail('https://cdn.shopify.com/s/files/1/0782/3284/6646/files/01_abc_360x.jpg?v=1763793248')).toBe(true);
    expect(looksLikeThumbnail('https://site/wp-content/uploads/2024/ring-300x300.jpg')).toBe(true);
    expect(looksLikeThumbnail('https://site/img/ring_thumb.jpg')).toBe(true);
    expect(looksLikeThumbnail('https://site/img/ring.jpg?width=300')).toBe(true);
    expect(looksLikeThumbnail('https://cdn.shopify.com/s/files/1/0782/3284/6646/files/01_abc.jpg?v=1763793248')).toBe(false);
  });
  it('derives exactly one upgrade candidate from documented naming', () => {
    expect(upgradeCandidate('https://cdn.shopify.com/s/files/1/0782/3284/6646/files/01_abc_360x.jpg?v=1763793248')).toBe('https://cdn.shopify.com/s/files/1/0782/3284/6646/files/01_abc.jpg?v=1763793248');
    expect(upgradeCandidate('https://x.in/cdn/shop/files/a_600x600_crop_center.png?v=1&width=600')).toBe('https://x.in/cdn/shop/files/a.png?v=1');
    expect(upgradeCandidate('https://site/wp-content/uploads/2024/ring-300x300.jpg', 'woocommerce')).toBe('https://site/wp-content/uploads/2024/ring.jpg');
    expect(upgradeCandidate('https://site/img/ring.jpg')).toBeNull();
    // Wix (platform check 23 Nov 2026): /media/<file>/v1/<operation>/<params>/<name> is a resized copy; /media/<file> is the upload
    const wix = 'https://static.wixstatic.com/media/c837a6_6276ab5a5a344002a63a8a76624fa1fb~mv2.jpg';
    expect(looksLikeThumbnail(`${wix}/v1/fit/w_500,h_500,q_90/file.jpg`)).toBe(true);
    expect(upgradeCandidate(`${wix}/v1/fit/w_500,h_500,q_90/file.jpg`)).toBe(wix);
    expect(upgradeCandidate(wix)).toBeNull();
    // Magento (platform check 23 Nov 2026): /media/catalog/product/cache/<hash>/ is a resized copy (700×700) of the upload (1080×1340)
    const mag = 'https://shop.test/pub/media/catalog/product/w/b/wb07-brown-0.jpg';
    const magCache = 'https://shop.test/pub/media/catalog/product/cache/207e23213cf636ccdef205098cf3c8a3/w/b/wb07-brown-0.jpg';
    expect(looksLikeThumbnail(magCache)).toBe(true);
    expect(upgradeCandidate(magCache)).toBe(mag);
    expect(upgradeCandidate(mag)).toBeNull();
    // the WebP copy's original extension is not known: no guess
    expect(upgradeCandidate('https://shop.test/media/webp_image/catalog/product/cache/207e23213cf636ccdef205098cf3c8a3/w/s/x.webp')).toBeNull();
  });
  it('groups size variants under one identity key', () => {
    const a = imageIdentityKey('https://cdn.shopify.com/s/files/1/1/1/1/files/ring_360x.jpg?v=1');
    const b = imageIdentityKey('https://cdn.shopify.com/s/files/1/1/1/1/files/ring.jpg?v=2');
    const c = imageIdentityKey('https://cdn.shopify.com/s/files/1/1/1/1/files/ring_1024x1024.webp');
    expect(a).toBe(b);
    expect(a).toBe(c);
    // Store-domain theme URL (with resize query) and cdn.shopify.com JSON URL are the same physical file.
    expect(imageIdentityKey('https://deodap.in/cdn/shop/files/VcKP9HGESn.jpg?v=1766638339&width=1946')).toBe(
      imageIdentityKey('https://cdn.shopify.com/s/files/1/0782/3284/6646/files/VcKP9HGESn.jpg?v=1766638339'),
    );
    expect(sizeHint('https://x/ring_1024x1024.jpg')).toBe(1024);
    expect(sizeHint('https://x/ring_grande.jpg')).toBe(600);
  });

  // platform check 23 Nov 2026: one photo, several copies
  it('groups Magento cache folders and .webp copies, PrestaShop image types and HikaShop thumbnails', () => {
    const m = 'https://shop.test/media/catalog/product/cache/207e23213cf636ccdef205098cf3c8a3/w/s/wsh10-black_main.jpg';
    expect(imageIdentityKey('https://shop.test/media/webp_image/catalog/product/cache/a32785f299d1d6627cb18126779d91a2/w/s/wsh10-black_main.webp')).toBe(imageIdentityKey(m));
    expect(imageIdentityKey('https://shop.test/media/catalog/product/w/s/wsh10-black_main.jpg')).toBe(imageIdentityKey(m));
    expect(imageIdentityKey('https://shop.test/media/catalog/product/cache/207e23213cf636ccdef205098cf3c8a3/w/s/wsh10-black_back.jpg')).not.toBe(imageIdentityKey(m));
    expect(imageIdentityKey('https://ps.test/demo/54-home_default/vase.jpg')).toBe(imageIdentityKey('https://ps.test/demo/54-large_default/vase.jpg'));
    expect(imageIdentityKey('https://ps.test/demo/54-large_default/vase.jpg')).not.toBe(imageIdentityKey('https://ps.test/demo/55-large_default/vase.jpg'));
    expect(sizeHint('https://ps.test/demo/54-large_default/vase.jpg')).toBe(800);
    expect(sizeHint('https://ps.test/demo/54-home_default/vase.jpg')).toBe(250);
    expect(imageIdentityKey('https://hk.test/images/com_hikashop/upload/thumbnails/100x100f/tote_01.png')).toBe(imageIdentityKey('https://hk.test/images/com_hikashop/upload/tote_01.png'));
    // OpenCart: /image/cache/catalog/x-250x250.jpg is a resized copy of /image/catalog/x.jpg
    expect(imageIdentityKey('https://oc.test/image/cache/catalog/import/188096-250x250.jpg')).toBe(imageIdentityKey('https://oc.test/image/catalog/import/188096.jpg'));
  });

  // found by the Phase 6 quality report (gate 3 / duplicate images)
  it('one photo from a marketplace CDN is one photo: Amazon card tokens with lower-case parts, Flipkart mirror hosts', () => {
    expect(imageIdentityKey('https://m.media-amazon.com/images/I/710xqzfGu4L._AC_UL960_FMwebp_QL65_.jpg')).toBe(imageIdentityKey('https://m.media-amazon.com/images/I/710xqzfGu4L.jpg'));
    expect(upgradeCandidate('https://m.media-amazon.com/images/I/710xqzfGu4L._AC_UL960_FMwebp_QL65_.jpg', 'generic')).toBe('https://m.media-amazon.com/images/I/710xqzfGu4L.jpg');
    expect(imageIdentityKey('https://rukminim2.flixcart.com/image/800/1070/xif0q/mangalsutra-tanmaniya/s/h/4/-original-imahgf9fkju5gznb.jpeg?q=90')).toBe(
      imageIdentityKey('https://rukmini1.flixcart.com/image/1500/1500/xif0q/mangalsutra-tanmaniya/s/h/4/-original-imahgf9fkju5gznb.jpeg?q=70'),
    );
  });
});

describe('selectProductImages', () => {
  const cand = (url: string, extra: Partial<ImageCandidate> = {}): ImageCandidate => ({ url, alt: null, source: 'src', width: null, order: 0, gallery: false, ...extra });

  it('keeps the highest-resolution variant per image, orders gallery first and classifies types', () => {
    const selected = selectProductImages(
      [
        cand('https://x/cdn/shop/files/ring_360x.jpg', { source: 'src', order: 5 }),
        cand('https://x/cdn/shop/files/ring_1080x.jpg', { source: 'srcset', width: 1080, order: 6 }),
        cand('https://x/cdn/shop/files/ring.jpg', { source: 'shopify-json', order: 0, gallery: true }),
        cand('https://x/cdn/shop/files/side_720x.jpg', { source: 'srcset', width: 720, order: 7, gallery: true }),
        cand('https://x/cdn/shop/files/lifestyle_200x.jpg', { source: 'data-src', order: 9 }),
      ],
      { platform: 'shopify', maxImages: 10, upgradeThumbnails: true },
    );
    // the page-scan find (lifestyle_200x) shows no relation to the product while the gallery is known: dropped
    expect(selected.map((s) => s.url)).toEqual(['https://x/cdn/shop/files/ring.jpg', 'https://x/cdn/shop/files/side_720x.jpg']);
    expect(selected.map((s) => s.image_type)).toEqual(['main', 'gallery']);
    expect(selected[1]?.upgrade_candidate).toBe('https://x/cdn/shop/files/side.jpg');
    expect(selected[0]?.upgrade_candidate).toBeNull();
    expect(selected[0]?.reasons).toContain('in the product gallery / structured data');
  });

  it('scores generic finds by relation to the product: SKU in the URL or the product name in the alt text keeps them', () => {
    const selected = selectProductImages(
      [
        cand('https://x/media/main.jpg', { source: 'json-ld', order: 0, gallery: true, width: 1200 }),
        cand('https://x/media/RNG-77-side.jpg', { source: 'src', order: 3, width: 900 }),
        cand('https://x/media/other-product.jpg', { source: 'src', order: 4, width: 900 }),
        cand('https://x/media/detail.jpg', { source: 'src', order: 5, width: 900, alt: 'Diamond Solitaire Ring close-up' }),
      ],
      { platform: 'generic', maxImages: 10, upgradeThumbnails: false, relation: { name: 'Diamond Solitaire Ring', sku: 'RNG-77', handle: null, externalId: null } },
    );
    const urls = selected.map((s) => s.url);
    expect(urls).toContain('https://x/media/RNG-77-side.jpg');
    expect(urls).toContain('https://x/media/detail.jpg');
    expect(urls).not.toContain('https://x/media/other-product.jpg');
    expect(selected.find((s) => s.url.includes('RNG-77'))?.reasons).toContain('URL carries the product id / handle / SKU');
  });

  it('without any gallery source every find is kept (plain sites), ordered by score then discovery', () => {
    const selected = selectProductImages(
      [cand('https://x/a.jpg', { order: 0, width: 800 }), cand('https://x/b.jpg', { order: 1, width: 100 }), cand('https://x/c.jpg', { order: 2 })],
      { platform: 'generic', maxImages: 10, upgradeThumbnails: false },
    );
    expect(selected).toHaveLength(3);
    expect(selected[0]?.url).toBe('https://x/a.jpg');
  });

  it('respects maxImages', () => {
    const many = Array.from({ length: 5 }, (_, i) => cand(`https://x/img${i}.jpg`, { order: i, gallery: true }));
    expect(selectProductImages(many, { platform: 'generic', maxImages: 2, upgradeThumbnails: false })).toHaveLength(2);
  });
});

describe('collectHtmlImages: what counts as a product photo on the page', () => {
  const load = (html: string) => cheerio.load(html);
  it('skips images inside related / recommended / recently-viewed blocks and stickers, keeps the product block', () => {
    const $ = load(`<main><div class="product-gallery"><img src="/img/ring-1.jpg" width="900" alt="Ring"><img class="sticker" src="/img/sale.png"></div>
      <section class="related-products"><img src="/img/other-1.jpg" width="900"></section>
      <div id="recently-viewed"><img src="/img/other-2.jpg" width="900"></div>
      <div data-testid="recommendations"><img src="/img/other-3.jpg" width="900"></div></main>`);
    const urls = collectHtmlImages($, 'https://shop.example/p/ring').map((c) => c.url);
    expect(urls).toEqual(['https://shop.example/img/ring-1.jpg']);
  });
  it('an explicit gallery selector is trusted even when its container is called a carousel of related items', () => {
    const $ = load(`<div class="related-slider"><img src="/img/ring-2.jpg" width="900"></div>`);
    expect(collectHtmlImages($, 'https://shop.example/p/ring', { explicitSelector: '.related-slider img' }).map((c) => c.url)).toEqual(['https://shop.example/img/ring-2.jpg']);
  });
  it('reads <picture><source srcset> with the alt and size of its <img>, and inline background images', () => {
    const $ = load(`<main><picture><source srcset="/img/ring-1600.webp 1600w, /img/ring-800.webp 800w"><img src="/img/ring-400.jpg" alt="Gold Ring" width="400" height="400"></picture>
      <div class="zoom" style="background-image: url('/img/ring-zoom.jpg')"></div><div data-bg="/img/ring-bg.jpg"></div></main>`);
    const found = collectHtmlImages($, 'https://shop.example/p/ring');
    const byUrl = Object.fromEntries(found.map((c) => [c.url, c]));
    expect(byUrl['https://shop.example/img/ring-1600.webp']).toMatchObject({ source: 'srcset', width: 1600, alt: 'Gold Ring' });
    expect(byUrl['https://shop.example/img/ring-400.jpg']).toMatchObject({ width: 400, height: 400 });
    expect(byUrl['https://shop.example/img/ring-zoom.jpg']).toMatchObject({ source: 'css-background' });
    expect(byUrl['https://shop.example/img/ring-bg.jpg']).toMatchObject({ source: 'css-background' });
  });
});

// found by the Phase 6 quality report: JSON-LD named only the main photo, the <picture> gallery showed three
describe('a gallery beyond the one photo structured data names', () => {
  it('keeps the gallery photos named like the known photo, and not the "complete the look" product', async () => {
    const { readFileSync } = await import('node:fs');
    const { extractProduct } = await import('../extension/src/extract.js');
    const url = 'https://meerajewels.example/products/bridal-polki-necklace-set';
    const html = readFileSync(new URL('./fixtures/matrix/jewellery-set.html', import.meta.url), 'utf8');
    const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
    const p = await extractProduct(url, html, cheerio.load(html), 'x', offline);
    const names = p.images.map((i) => new URL(i.upgradeUrl ?? i.url).pathname.split('/').pop());
    expect(names).toEqual(['polki-set-1.jpg', 'polki-set-2.jpg', 'polki-set-3.jpg']);
    expect(p.fields.sku).toBeNull();
  });
});
