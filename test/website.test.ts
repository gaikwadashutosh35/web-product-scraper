import { describe, expect, it } from 'vitest';
import { buildSite, colourTokens, descHtml, previewHtml, siteItems, siteProducts, type SiteProduct, type SiteShop } from '../extension/src/website.js';
import { assignCodes } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';

const shop = (over: Partial<SiteShop> = {}): SiteShop => ({
  name: 'Your Shop', headline: 'Pick a piece. Send its code on WhatsApp.', tagline: 'Picked by hand. We reply the same day.',
  whatsapp: '98765 43210', address: 'Market Road', instagram: '@yourshop', url: '', showPrices: true, currency: 'INR',
  accent: '#9a7830', logo: 'logo.png', ...over,
});
const product = (n: number, over: Partial<SiteProduct> = {}): SiteProduct => ({
  code: `YS-${String(n).padStart(3, '0')}`, name: `Heart Mangalsutra ${n}`, price: 50 + n, mrp: null, collection: '', category: 'Mangalsutra',
  description: 'Gold plated.', photos: [`photos/YS-${String(n).padStart(3, '0')}-1.webp`], thumbs: [`thumbs/YS-${String(n).padStart(3, '0')}-1.webp`], ...over,
});
const file = (files: Array<{ name: string; text: string }>, name: string) => files.find((f) => f.name === name)?.text ?? '';

describe('catalogue website (1.10.0)', () => {
  it('writes a home page, one page per product and a 404', () => {
    const files = buildSite(shop(), [product(1), product(2)]);
    expect(files.map((f) => f.name).sort()).toEqual(['404.html', 'index.html', 'p/YS-001.html', 'p/YS-002.html']);
    const home = file(files, 'index.html');
    expect(home.match(/<h1/g)).toHaveLength(1);
    expect(home).toContain('Pick a piece. Send its code on WhatsApp.');
    expect(home).toContain('href="p/YS-002.html"');
    expect(home).toContain('src="thumbs/YS-001-1.webp"');
  });

  it("each product page asks on WhatsApp with the product's code, name and price", () => {
    const page = file(buildSite(shop(), [product(1)]), 'p/YS-001.html');
    expect(page).toContain('Ask about YS-001 on WhatsApp');
    // in an HTML attribute the apostrophe is written as &#39; (the browser reads it back as ')
    expect(page).toContain(`https://wa.me/919876543210?text=${encodeURIComponent("Hi, I'm interested in YS-001 Heart Mangalsutra 1, ₹51. Is it available?")}`.replace(/'/g, '&#39;'));
    expect(page).toContain('"@type":"Product"');
    expect(page).toContain('src="../photos/YS-001-1.webp"');
    expect(page.match(/<title>([^<]*)/)![1].length).toBeLessThanOrEqual(70);
  });

  it('shows no prices anywhere when prices are switched off', () => {
    const files = buildSite(shop({ showPrices: false }), [product(1, { mrp: 99 })]);
    for (const f of files) expect(f.text).not.toMatch(/₹/);
    expect(file(files, 'index.html')).not.toContain('id="min"');
  });

  it('shows the collection links only when there is more than one collection', () => {
    expect(file(buildSite(shop(), [product(1), product(2)]), 'index.html')).not.toContain('class="cols"');
    const two = file(buildSite(shop(), [product(1, { collection: 'Mangalsutra' }), product(2, { collection: 'Earrings' })]), 'index.html');
    expect(two).toContain('class="cols"');
    expect(two).toContain('data-col="Earrings"');
  });

  it('escapes what the shop and the seller typed', () => {
    const files = buildSite(shop({ name: 'A <b>shop</b>' }), [product(1, { name: '<img src=x onerror=alert(1)>' })]);
    for (const f of files) { expect(f.text).not.toContain('<img src=x'); expect(f.text).not.toContain('<b>shop</b>'); }
  });

  it('adds a sitemap, robots.txt and canonical links only when the site address is known', () => {
    expect(buildSite(shop(), [product(1)]).some((f) => f.name === 'sitemap.xml')).toBe(false);
    const files = buildSite(shop({ url: 'https://my-shop.netlify.app/' }), [product(1)]);
    expect(file(files, 'sitemap.xml')).toContain('<loc>https://my-shop.netlify.app/p/YS-001.html</loc>');
    expect(file(files, 'robots.txt')).toContain('Sitemap: https://my-shop.netlify.app/sitemap.xml');
    expect(file(files, 'p/YS-001.html')).toContain('<link rel="canonical" href="https://my-shop.netlify.app/p/YS-001.html">');
  });

  it('keeps text readable in the shop colour: a darker shade for text, dark or white on fills', () => {
    expect(colourTokens('#9a7830')).toEqual({ accent: '#9a7830', ink: '#8d6e2c', on: '#121212' });
    expect(colourTokens('#1d3a8a')).toEqual({ accent: '#1d3a8a', ink: '#1d3a8a', on: '#ffffff' });
    expect(colourTokens('#ffe14d').ink).not.toBe('#ffe14d'); // too light for text on white
  });

  it('the preview opens every page inside the extension: links go to preview.html, photos stay at their address', () => {
    const files = buildSite(shop(), [product(1, { photos: ['https://cdn.shop/a.jpg'], thumbs: ['https://cdn.shop/a.jpg'] }), product(2)]);
    const home = previewHtml(file(files, 'index.html'), 'index.html');
    expect(home).toContain('href="preview.html?p=p/YS-002.html"');
    expect(home).toContain('data-href="preview.html?p=p/YS-001.html"');
    expect(home).toContain('src="https://cdn.shop/a.jpg"');
    expect(home).toContain('class="preview-pill"');
    const page = previewHtml(file(files, 'p/YS-001.html'), 'p/YS-001.html');
    expect(page).toContain('href="preview.html?p=index.html"');
    expect(page).toContain('href="site.css"');
    expect(page).toContain('src="https://cdn.shop/a.jpg"');
    expect(page).not.toContain('"../');
    expect(previewHtml(file(files, '404.html'), '404.html')).toContain('action="preview.html"');
  });

  it('the website takes its own price and leaves off the photos switched off; the list keeps its own', () => {
    const it0 = { url: 'u1', price: 100, yourPrice: null, images: ['a', 'b', 'c'] } as unknown as ScrapedItem;
    const off = { kind: 'off', value: 0 } as const;
    // no website changes: the list's price and every photo
    expect(siteItems([it0], off)[0]).toMatchObject({ yourPrice: null, images: ['a', 'b', 'c'] });
    // a website markup is added to the list's price (your price when Settings has a markup)
    expect(siteItems([it0], { kind: 'pct', value: 20 })[0].yourPrice).toBe(120);
    expect(siteItems([{ ...it0, yourPrice: 110 }], { kind: 'amt', value: 50 })[0].yourPrice).toBe(160);
    // a price typed for this product wins; photos switched off are left out
    const edited = { ...it0, site: { price: 99, photosOff: ['b'] } };
    expect(siteItems([edited], { kind: 'pct', value: 20 })[0]).toMatchObject({ yourPrice: 99, images: ['a', 'c'] });
    expect(edited.images).toEqual(['a', 'b', 'c']); // the list's own item is not changed
  });

  it('the website gives each product the same code as the list, first product XX-001 first', () => {
    // the list is newest first: c was scraped last, a first
    const item = (u: string) => ({ url: u, name: u, price: 1, images: [] }) as unknown as ScrapedItem;
    const list = [item('c'), item('b'), item('a')];
    const site = siteProducts(list, 'XX', 'Your Shop');
    expect(site.map((l) => [l.item.url, l.product.code])).toEqual([['a', 'XX-001'], ['b', 'XX-002'], ['c', 'XX-003']]);
    const listCodes = assignCodes(list, 'XX')!;
    for (const l of site) expect(l.product.code).toBe(listCodes.get(l.item.url));
  });

  it('reviews read for a product show on its page as a carousel, each saying where it came from (1.12.0)', () => {
    const it0 = { url: 'https://www.amazon.in/dp/B1', sourceWebsite: 'www.amazon.in', name: 'Bottle', price: 1, images: [],
      reviews: [{ stars: 5, title: 'Good', text: 'Great <b>value</b>', date: '2026-10-10', verified: true }] } as unknown as ScrapedItem;
    const [l] = siteProducts([it0], 'XX', 'Your Shop');
    const page = file(buildSite(shop(), [l!.product]), 'p/XX-001.html');
    expect(page).toContain('class="wps-reviews"');
    expect(page).toContain('Review from Amazon');
    expect(page).toContain('Great &lt;b&gt;value&lt;/b&gt;');
    expect(file(buildSite(shop(), [product(1)]), 'p/YS-001.html')).not.toContain('wps-reviews');
  });

  it('turns "Label: text" lines into a list under their heading', () => {
    expect(descHtml('Lovely piece.\nKey features\nFinish: Gold plated\nSize: Adjustable')).toBe('<p>Lovely piece.</p><h2>Key features</h2><ul><li><b>Finish</b> Gold plated</li><li><b>Size</b> Adjustable</li></ul>');
  });
});
