// Reviews mode (1.12.0): more reviews than the product page shows, from the site's own review pages: Flipkart's
// "All reviews" pages (their page data), Judge.me's review service (Shopify), WooCommerce's next review pages.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio/slim';
import { flipkartStateReviews, moreReviews, reviewDate, reviewPages, reviewPageUrl, type ReviewPages } from '../src/parse/reviews.js';
import type { ProductReview } from '../src/types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}`, import.meta.url), 'utf8');
const FK_PRODUCT = 'https://www.flipkart.com/bhanu-diam-brass-mangalsutra/p/itmb55e911afc6c6?pid=MNGH3Z6Y4NHGMUEB';
const ME_PRODUCT = 'https://mamaearth.in/products/tea-tree-oil-control-face-wash-with-tea-tree-neem-for-normal-to-oily-skin-150-ml';
const r = (stars: number, text: string): ProductReview => ({ stars, title: null, text, date: null, verified: null });

describe('Flipkart review pages', () => {
  it('reads the 10 reviews of a page from its page data: stars, title, text, month, certified buyer; no names', () => {
    const list = flipkartStateReviews(fixture('flipkart-reviews-page-1.html'));
    expect(list).toHaveLength(10);
    expect(list[0]).toEqual({ stars: 5, title: 'Worth every penny', text: 'Good product', date: '2025-07', verified: true });
    expect(JSON.stringify(list)).not.toContain('Aman Kumar');
    // "11 months ago": the month it was, counted back from the day the page is read
    expect(flipkartStateReviews(fixture('flipkart-reviews-page-1.html'), new Date('2026-11-02T10:00:00Z')).find((x) => x.title === 'Good choice')!.date).toBe('2025-12');
  });
  it('a product page points to its review pages', () => {
    const html = fixture('flipkart-product.html');
    const hint = reviewPages(cheerio.load(html), html, FK_PRODUCT)!;
    expect(hint.kind).toBe('flipkart');
    expect(reviewPageUrl(hint, 2)).toBe('https://www.flipkart.com/bhanu-diam-brass-mangalsutra/product-reviews/itmb55e911afc6c6?pid=MNGH3Z6Y4NHGMUEB&page=2');
  });
  it('collects page after page until it has as many as asked, pausing between pages', async () => {
    const pages: Record<string, string> = { 1: fixture('flipkart-reviews-page-1.html'), 2: fixture('flipkart-reviews-page-2.html') };
    const asked: string[] = [];
    let pauses = 0;
    const fetchText = async (url: string) => { asked.push(url); return pages[new URL(url).searchParams.get('page')!] ?? '<html></html>'; };
    const html = fixture('flipkart-product.html');
    const hint = reviewPages(cheerio.load(html), html, FK_PRODUCT)!;
    const got = await moreReviews(hint, [r(5, 'from the product page')], 15, fetchText, async () => { pauses++; });
    expect(got).toHaveLength(15);
    expect(asked.map((u) => new URL(u).searchParams.get('page'))).toEqual(['1', '2']);
    expect(pauses).toBe(1);
    expect(new Set(got.map((x) => `${x.title}|${x.text}`)).size).toBe(15);
  });
  it('stops when a page brings nothing new', async () => {
    const one = fixture('flipkart-reviews-page-1.html');
    const html = fixture('flipkart-product.html');
    const got = await moreReviews(reviewPages(cheerio.load(html), html, FK_PRODUCT)!, [], 100, async () => one, async () => {});
    expect(got).toHaveLength(10);
  });
});

describe('Judge.me (Shopify)', () => {
  it('a product page names its shop, product and review count', () => {
    const html = fixture('shop-mamaearth-product.html');
    const hint = reviewPages(cheerio.load(html), html, ME_PRODUCT)!;
    expect(hint).toMatchObject({ kind: 'judgeme', shopDomain: 'mamaearthprod.myshopify.com', productId: '8255456247855', total: 54 });
    expect(reviewPageUrl(hint, 2)).toBe('https://api.judge.me/reviews/reviews_for_widget?url=mamaearthprod.myshopify.com&shop_domain=mamaearthprod.myshopify.com&platform=shopify&page=2&per_page=20&product_id=8255456247855');
  });
  it('reads the service\'s pages of 20 until the count asked for', async () => {
    const html = fixture('shop-mamaearth-product.html');
    const hint = reviewPages(cheerio.load(html), html, ME_PRODUCT)!;
    const p2 = fixture('judgeme-mamaearth-page-2.json');
    const p1 = JSON.stringify({ html: cheerio.load(html)('.jdgm-rev-widg__reviews').toString(), total_count: 54, page: 1 });
    const got = await moreReviews(hint, [], 25, async (u) => (new URL(u).searchParams.get('page') === '1' ? p1 : p2), async () => {});
    expect(got).toHaveLength(25);
    expect(got.every((x) => x.stars !== null)).toBe(true);
  });
});

describe('WooCommerce', () => {
  const page = (n: number, next: boolean) => `<html><body><div id="reviews"><ol class="commentlist">${[1, 2].map((k) => `<li class="review"><div class="star-rating" aria-label="Rated ${k + 2} out of 5"></div><time datetime="2026-0${n}-0${k}T00:00:00Z"></time><div class="description"><p>Page ${n} review ${k}</p></div></li>`).join('')}</ol>${next ? `<nav class="woocommerce-pagination"><a class="next page-numbers" href="/product/tote/comment-page-${n + 1}/#comments">Next</a></nav>` : ''}</div></body></html>`;
  it('follows the next review page from the product page', async () => {
    const first = page(1, true);
    const hint = reviewPages(cheerio.load(first), first, 'https://shop.example/product/tote/')!;
    expect(hint).toMatchObject({ kind: 'woo', next: 'https://shop.example/product/tote/comment-page-2/' });
    const got = await moreReviews(hint, [r(3, 'Page 1 review 1'), r(4, 'Page 1 review 2')], 50, async (u) => (u.includes('comment-page-2') ? page(2, false) : ''), async () => {});
    expect(got.map((x) => x.text)).toEqual(['Page 1 review 1', 'Page 1 review 2', 'Page 2 review 1', 'Page 2 review 2']);
  });
});

describe('no review pages', () => {
  it('a page without any gives no hint, and the product page\'s reviews are all there is', async () => {
    const html = '<html><body><h1>Plain</h1></body></html>';
    expect(reviewPages(cheerio.load(html), html, 'https://shop.example/p/1')).toBeNull();
    expect(await moreReviews(null as ReviewPages | null, [r(5, 'a')], 50, async () => '', async () => {})).toEqual([r(5, 'a')]);
  });
  it('a month-only date stays a month', () => {
    expect(reviewDate('Jul, 2025')).toBe('2025-07');
  });
  it('"… ago" dates: counted back from the day the page is read, as exact as they say', () => {
    const now = new Date('2026-11-02T10:00:00Z');
    expect(['today', 'yesterday', '3 days ago', '2 weeks ago', 'a month ago', '11 months ago', '1 year ago', '2 years ago', 'some time ago']
      .map((t) => reviewDate(t, now))).toEqual(['2026-11-02', '2026-11-01', '2026-10-30', '2026-10-19', '2026-10', '2025-12', '2025', '2024', null]);
  });
});
