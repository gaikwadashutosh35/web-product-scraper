// Myntra reviews (1.12.1): a product page's top reviews, rating and ratings count from its page data (window.__myx),
// and the rest from Myntra's review pages (/reviews/<id>?page=N, 12 a page, in the same page data). No names.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractProduct } from '../extension/src/extract.js';
import { moreReviews, myntraStateReviews, reviewPageUrl } from '../src/parse/reviews.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
const BAG = 'https://www.myntra.com/handbags/lino+perros/lino-perros-solid-small-structured-crossbody-with-pouch/30113650/buy';
const product = () => { const html = page('myntra-product-reviews'); return extractProduct(BAG, html, cheerio.load(html), 'x', offline); };

describe('Myntra reviews', () => {
  it('a product page gives its top reviews, its rating, how many ratings, and where the rest are', async () => {
    const p = await product();
    expect(p.fields).toMatchObject({ rating: 4.7, review_count: 726 });
    expect(p.reviews).toHaveLength(3);
    expect(p.reviews[0]).toMatchObject({ stars: 5, title: null, date: '2026-08-27', verified: null });
    expect(p.reviews[0]!.text).toMatch(/^This Nu Paris sling bag is honestly one of the most versatile/);
    expect(JSON.stringify(p.reviews)).not.toContain('Neha Rai');
    expect(reviewPageUrl(p.reviewPages!, 2)).toBe('https://www.myntra.com/reviews/30113650?page=2');
  });

  it('a review page gives its 12 reviews: stars, text and date, no names', () => {
    const list = myntraStateReviews(page('myntra-reviews-page-2'));
    expect(list).toHaveLength(12);
    expect(list.every((r) => r.stars !== null && r.title === null && /^\d{4}-\d{2}-\d{2}$/.test(r.date ?? ''))).toBe(true);
    expect(JSON.stringify(list)).not.toContain('Myntra Customer');
  });

  it('says how many written reviews the product has (123), and hands over each page as it is read (1.13.0)', async () => {
    const p = await product();
    expect(p.reviewPages).toMatchObject({ kind: 'myntra', total: 123 });
    const pages: Record<string, string> = { 1: page('myntra-reviews-page-1'), 2: page('myntra-reviews-page-2') };
    const handed: number[][] = [];
    await moreReviews(p.reviewPages!, p.reviews, 500, async (url) => pages[new URL(url).searchParams.get('page')!] ?? '<html></html>', async () => undefined,
      (added, sofar) => handed.push([added.length, sofar]));
    expect(handed).toEqual([[12, 12], [12, 24]]);
  });

  it('reads review page after review page, pausing between, until a page has none', async () => {
    const pages: Record<string, string> = { 1: page('myntra-reviews-page-1'), 2: page('myntra-reviews-page-2') };
    const asked: string[] = [];
    let pauses = 0;
    const fetchText = async (url: string) => { asked.push(url); return pages[new URL(url).searchParams.get('page')!] ?? '<html></html>'; };
    const p = await product();
    const got = await moreReviews(p.reviewPages!, p.reviews, 500, fetchText, async () => { pauses++; });
    expect(got).toHaveLength(24);
    expect(asked.map((u) => new URL(u).searchParams.get('page'))).toEqual(['1', '2', '3']);
    expect(pauses).toBe(2);
  });
});
