// Site learning (v0.9.0): selectors inferred from a click, saved as a host profile, merged over bundled configs.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { extractListingRecords, extractProduct } from '../extension/src/extract.js';
import { siteConfigFor } from '../extension/src/siteConfigs.js';
import type { Fetcher } from '../src/http/fetcher.js';
import { cheerioHost, nodeFor } from '../src/profile/cheerioNodes.js';
import { applyProfile, inferListingUrlPattern, inferProductUrlPattern, isValidSelector, parseProfile, type SiteProfile } from '../src/profile/profile.js';
import { inferSelector, isStableClass, isStableId } from '../src/profile/selector.js';

const offline: Fetcher = { fetchPage: async () => { throw new Error('offline test: no network'); } } as unknown as Fetcher;

/** A shop built with a CSS-in-JS framework: hashed class names, no JSON-LD, no og tags, product URLs no platform knows. */
const HOST = 'react-shop.example';
const LISTING_URL = `https://${HOST}/shop?category=rings`;
const LISTING = `<html><body>
  <header><a href="/account">Account</a><a href="/cart">Cart</a></header>
  <main><div class="sc-grid KzDlHZ">
    <div class="xYz12a"><a href="/item/1001-alpha-ring"><img src="/img/alpha.jpg" alt="Alpha Ring"></a><div class="q7Rt"><span>Alpha Ring</span></div><div class="Pq9x">₹1,299 <s>₹1,999</s></div></div>
    <div class="xYz12a"><a href="/item/1002-beta-ring"><img src="/img/beta.jpg" alt="Beta Ring"></a><div class="q7Rt"><span>Beta Ring</span></div><div class="Pq9x">₹899</div></div>
    <div class="xYz12a"><a href="/item/1003-gamma-ring"><img src="/img/gamma.jpg" alt="Gamma Ring"></a><div class="q7Rt"><span>Gamma Ring</span></div><div class="Pq9x">₹499</div></div>
  </div>
  <nav><a class="Mm2k" href="/shop?category=rings&amp;pg=2">›</a></nav></main>
</body></html>`;

const PRODUCT_URL = `https://${HOST}/item/1001-alpha-ring`;
const PRODUCT = `<html><body>
  <main><div class="KzDlHZ"><div class="aB3dE">Alpha Ring</div>
    <div class="Pq9x"><span class="Vv8q">₹1,299</span></div>
    <ul class="gL4ry"><li><img src="/img/alpha-1.jpg"></li><li><img src="/img/alpha-2.jpg"></li><li><img src="/img/alpha-3.jpg"></li></ul>
    <div class="zz91"><p>Sterling silver ring with a single stone.</p></div>
  </div>
  <section class="rR2t"><h2>You may also like</h2><img src="/img/other.jpg"></section></main>
</body></html>`;

/** What the in-page picker does: the element under the click becomes a selector. */
function pick(html: string, clicked: string, mode: 'single' | 'all'): string {
  const $ = cheerio.load(html);
  const node = nodeFor($, clicked);
  if (!node) throw new Error(`fixture has no ${clicked}`);
  const inferred = inferSelector(node, cheerioHost($), mode);
  if (!inferred) throw new Error(`no selector for ${clicked}`);
  return inferred.selector;
}

describe('class and id stability', () => {
  it('keeps names people write and drops hashes, counters, states and layout utilities', () => {
    for (const ok of ['product-title', 'a-offscreen', 'productTitle', 'price', 's-pagination-next', 'product-card']) expect(isStableClass(ok), ok).toBe(true);
    for (const bad of ['KzDlHZ', 'yRaY8j', '_3I9_wc', 'css-1x2y3z', 'sc-bdVaJa', 'active', 'is-selected', 'mt-1', 'text-left!', 'flex-col', 'md:grid', 'group', 'col-6']) expect(isStableClass(bad), bad).toBe(false);
    expect(isStableId('productTitle')).toBe(true);
    for (const bad of [':r3:', 'ember123', 'a-autoid-0-announce', 'field-12', '3f9a2c1b-77']) expect(isStableId(bad), bad).toBe(false);
  });
});

describe('selector inference on the saved marketplace pages', () => {
  const page = (name: string) => cheerio.load(readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8'));
  const infer = (name: string, clicked: string, mode: 'single' | 'all') => {
    const $ = page(name);
    return inferSelector(nodeFor($, clicked)!, cheerioHost($), mode)!;
  };

  it('a field keeps its stable id, or is scoped by the nearest named block', () => {
    expect(infer('amazon-product', '#productTitle', 'single').selector).toBe('#productTitle');
    expect(infer('amazon-product', '#corePrice_feature_div .a-price .a-offscreen', 'single').selector).toBe('#corePrice_feature_div span.a-offscreen');
    // Flipkart and Decathlon name nothing stable on the title: the heading itself is the rule
    expect(infer('flipkart-product', 'h1', 'single').selector).toBe('h1');
    expect(infer('decathlon-product', 'h1', 'single').selector).toBe('h1');
  });

  it('a gallery photo or a card becomes a rule for all its look-alikes', () => {
    const thumbs = infer('amazon-product', '#altImages li.imageThumbnail img', 'all');
    expect(thumbs.matches).toBe(7);
    const cards = infer('amazon-listing', "div[data-component-type='s-search-result']", 'all');
    expect(cards.selector).toBe('div[data-component-type="s-search-result"]');
    expect(infer('flipkart-listing', 'div[data-id]', 'all').selector).toBe('div[data-id]');
    // utility-class-only markup: a position rule, and it still finds exactly the 60 cards
    const decathlon = infer('decathlon-listing', "a[href^='/p/']", 'all');
    expect(decathlon.matches).toBe(60);
    expect(decathlon.how).toMatch(/position/);
  });
});

describe('a shop the scraper cannot read, taught by picks', () => {
  it('before it is taught, its plain cards are read as repeated cards (1.10.0); picks then make the rules exact', async () => {
    const $ = cheerio.load(LISTING);
    const r = await extractListingRecords(LISTING_URL, LISTING, $, offline);
    expect(r.records.map((x) => [x.name, x.price, x.mrp])).toEqual([['Alpha Ring', 1299, 1999], ['Beta Ring', 899, null], ['Gamma Ring', 499, null]]);
  });

  it('a picked card gives every product row, and product / listing URL rules follow from it', async () => {
    const productList = pick(LISTING, 'div.xYz12a', 'all');
    const nextPage = pick(LISTING, 'a.Mm2k', 'single');
    const productUrls = ['/item/1001-alpha-ring', '/item/1002-beta-ring', '/item/1003-gamma-ring'].map((p) => `https://${HOST}${p}`);
    const productPattern = inferProductUrlPattern(productUrls);
    const listingPattern = inferListingUrlPattern(LISTING_URL, productUrls);
    expect(productPattern).toBe('^https?://react-shop\\.example/item/');
    expect(listingPattern).toBe('^https?://react-shop\\.example/shop(?:[/?#]|$)');

    const profile = profileOf({ selectors: { productList, productLinks: `${productList} a[href]`, nextPage }, productUrlPatterns: [productPattern!], listingUrlPatterns: [listingPattern!] });
    const $ = cheerio.load(LISTING);
    const r = await extractListingRecords(LISTING_URL, LISTING, $, offline, profile);
    expect(r.records.map((x) => x.name)).toEqual(['Alpha Ring', 'Beta Ring', 'Gamma Ring']);
    expect(r.records.map((x) => x.price)).toEqual([1299, 899, 499]);
    expect(r.records[0]!.mrp).toBe(1999);
    expect(r.nextPages).toEqual([`https://${HOST}/shop?category=rings&pg=2`]);
    // header links are not products
    expect(r.productUrls.some((u) => /account|cart/.test(u))).toBe(false);
  });

  it('picked fields and gallery fill the product, with selector evidence and without the recommendation photo', async () => {
    const before = await extractProduct(PRODUCT_URL, PRODUCT, cheerio.load(PRODUCT), 'p', offline);
    expect(before.fields.price).toBeNull();

    const profile = profileOf({
      selectors: {
        name: pick(PRODUCT, 'div.aB3dE', 'single'),
        price: pick(PRODUCT, 'span.Vv8q', 'single'),
        description: pick(PRODUCT, 'div.zz91', 'single'),
        galleryImages: pick(PRODUCT, 'ul.gL4ry img', 'all'),
      },
      productUrlPatterns: ['^https?://react-shop\\.example/item/'],
    });
    const p = await extractProduct(PRODUCT_URL, PRODUCT, cheerio.load(PRODUCT), 'p', offline, profile);
    expect(p.isProductPage).toBe(true);
    expect(p.fields.name).toBe('Alpha Ring');
    expect(p.fields.price).toBe(1299);
    expect(p.fields.description).toMatch(/Sterling silver/);
    expect(p.evidence?.price?.source).toBe('selector');
    expect(p.images.map((i) => i.url.split('/').pop())).toEqual(['alpha-1.jpg', 'alpha-2.jpg', 'alpha-3.jpg']);
  });
});

describe('profile rules', () => {
  it('merges over the bundled config one field at a time', () => {
    const base = siteConfigFor('https://www.amazon.in/dp/B0BMXPKG62');
    const merged = applyProfile(base, profileOf({ host: 'www.amazon.in', selectors: { price: '#priceblock_ourprice' } }));
    expect(merged.site.selectors.price).toBe('#priceblock_ourprice');
    // everything the profile does not set stays as maintained
    expect(merged.site.selectors.name).toBe('#productTitle');
    expect(merged.site.productUrlPatterns).toEqual(base.site.productUrlPatterns);
    // the bundled config itself is untouched
    expect(base.site.selectors.price).toBe('#corePrice_feature_div .a-price .a-offscreen');
  });

  it('applies only on its own host', () => {
    const profile = profileOf({ host: 'shop-a.example', selectors: { name: '.title' } });
    expect(siteConfigFor('https://shop-a.example/p/1', profile).site.selectors.name).toBe('.title');
    expect(siteConfigFor('https://shop-b.example/p/1', profile).site.selectors.name ?? '').toBe('');
  });

  it('rejects broken selectors, broken patterns and foreign keys when a stored or edited profile is read', () => {
    expect(isValidSelector('div.card > a[href]')).toBe(true);
    expect(isValidSelector('div[')).toBe(false);
    expect(parseProfile({ host: HOST, selectors: { name: 'div[' } }).ok).toBe(false);
    expect(parseProfile({ host: HOST, productUrlPatterns: ['(unclosed'] }).ok).toBe(false);
    expect(parseProfile({ host: 'bad host/with space' }).ok).toBe(false);
    const ok = parseProfile({ host: HOST, selectors: { name: '.title', script: 'alert(1)' } });
    expect(ok.ok).toBe(true);
    expect(ok.ok && (ok.profile.selectors as Record<string, unknown>).script).toBeUndefined();
  });

  it('never reduces a picked value to a bare common tag that only happened to come first', () => {
    // found in the real click-through: the price <span> became "span", which would read any span on the next page
    const price = pick(PRODUCT, 'span.Vv8q', 'single');
    expect(price).not.toBe('span');
    expect(cheerio.load(PRODUCT)(price).first().text()).toBe('₹1,299');
    expect(pick(PRODUCT.replace('<div class="aB3dE">Alpha Ring</div>', '<h1 class="aB3dE">Alpha Ring</h1>'), 'h1', 'single')).toBe('h1');
  });

  it('keeps the port in URL patterns, since they are tested against the full URL', () => {
    const pattern = inferProductUrlPattern(['http://localhost:8123/shop/item/1-a.html', 'http://localhost:8123/shop/item/2-b.html']);
    expect(pattern).toBe('^https?://localhost:8123/shop/item/');
    expect(new RegExp(pattern!).test('http://localhost:8123/shop/item/3-c.html')).toBe(true);
  });

  it('does not invent URL patterns from URLs that share nothing', () => {
    expect(inferProductUrlPattern([`https://${HOST}/alpha`, `https://${HOST}/beta/x`])).toBeNull();
    expect(inferProductUrlPattern([`https://${HOST}/p/1/a`, `https://other.example/p/2/b`])).toBeNull();
    expect(inferProductUrlPattern(['https://www.decathlon.in/p/8772946/jacket', 'https://www.decathlon.in/p/8551212/fleece'])).toBe('^https?://www\\.decathlon\\.in/p/\\d+/');
    // a listing rule that would also match product pages is worse than none
    expect(inferListingUrlPattern(`https://${HOST}/item?sort=new`, [`https://${HOST}/item/1-a`])).toBeNull();
  });
});

function profileOf(partial: Partial<SiteProfile> & { selectors?: SiteProfile['selectors'] }): SiteProfile {
  const r = parseProfile({ host: HOST, ...partial });
  if (!r.ok) throw new Error(r.error);
  return r.profile;
}
