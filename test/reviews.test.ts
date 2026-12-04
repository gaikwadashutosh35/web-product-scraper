// Product reviews (1.12.0): the reviews a product page shows, read through the extension's own extraction path.
// Stars, title, text, date and the verified mark; never the reviewer's name.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio/slim';
import { extractProduct } from '../extension/src/extract.js';
import type { Fetcher } from '../src/http/fetcher.js';

const index = JSON.parse(readFileSync(new URL('./fixtures/pages/index.json', import.meta.url), 'utf8')) as Record<string, { url: string }>;
const offline: Fetcher = { fetchPage: async () => { throw new Error('offline test: no network'); } } as unknown as Fetcher;

async function saved(name: string, url = index[name]?.url) {
  const html = readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
  return extractProduct(url!, html, cheerio.load(html), name, offline);
}
async function inline(html: string, url = 'https://shop.example/product/tote') {
  return extractProduct(url, html, cheerio.load(html), 'inline', offline);
}

describe('reviews from structured data (JSON-LD)', () => {
  it('Flipkart: stars, title, text and date of each review', async () => {
    const p = await saved('flipkart-product');
    expect(p.reviews).toHaveLength(3);
    expect(p.reviews![0]).toEqual({ stars: 5, title: 'Worth every penny', text: 'Good product', date: '2025-07-02', verified: null });
    expect(p.reviews!.map((r) => r.stars)).toEqual([5, 5, 4]);
  });
  it('FirstCry: ten reviews with stars and text, no title or date on this shop', async () => {
    const p = await saved('shop-firstcry-product', 'https://www.firstcry.com/bonfino/bonfino-18-5-cm-premium-my-little-zoo-house-with-carry-handle-7-jungle-safari-plush-figurines-toys-lion-parrot-crocodile-elephant-monkey-giraffe-zebra-pretend-play-bis-certified/13195316/product-detail');
    expect(p.reviews).toHaveLength(10);
    expect(p.reviews![0]).toEqual({ stars: 5, title: null, text: 'Its a very good toy for kids. Best for gifting also', date: null, verified: null });
    expect(p.reviews![1]!.stars).toBe(1);
  });
});

describe('reviews from the page\'s own review cards', () => {
  it('Judge.me (Mamaearth): its cards win over the thinner JSON-LD copy: stars, titles and the verified mark', async () => {
    const p = await saved('shop-mamaearth-product', 'https://mamaearth.in/products/tea-tree-oil-control-face-wash-with-tea-tree-neem-for-normal-to-oily-skin-150-ml');
    expect(p.reviews).toHaveLength(5);
    expect(p.reviews![0]).toMatchObject({ stars: 5, title: 'A nice pick for oily, acne-prone skin! 🫧💧', date: '2026-10-11', verified: false });
    expect(p.reviews![0]!.text).toMatch(/^Been using this face wash/);
    expect(p.reviews!.filter((r) => r.verified)).toHaveLength(2);
  });
  it('Amazon: each review once (the page repeats some), with "Verified Purchase" and the review date', async () => {
    const p = await saved('amazon-product');
    expect(p.reviews!.length).toBeGreaterThanOrEqual(3);
    expect(p.reviews![0]).toEqual({ stars: 5, title: 'Everyone buy it very good quality', text: 'Bhut vdia value for money very good looking i like it', date: '2026-04-10', verified: true,
      photos: ['https://m.media-amazon.com/images/I/81E9AEUGJNL.jpg', 'https://m.media-amazon.com/images/I/81ruZsBdqmL.jpg'] });
    const keys = p.reviews!.map((r) => `${r.title}|${r.text}|${r.date}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
  it('WooCommerce: the review list under the product, stars from "Rated N out of 5"', async () => {
    const p = await inline(`<html><body><div class="product"><h1 class="product_title">Tan Tote</h1><p class="price">₹3,299</p></div>
      <div id="reviews"><ol class="commentlist">
        <li class="review"><div class="star-rating" role="img" aria-label="Rated 4 out of 5"></div>
          <p class="meta"><strong class="woocommerce-review__author">Priya</strong> <em class="woocommerce-review__verified verified">(verified owner)</em> <time class="woocommerce-review__published-date" datetime="2026-09-14T10:00:00+00:00">14 September 2026</time></p>
          <div class="description"><p>Soft leather, roomy.</p></div></li>
        <li class="review"><div class="star-rating" role="img" aria-label="Rated 2 out of 5"></div>
          <p class="meta"><strong class="woocommerce-review__author">Ravi</strong> <time datetime="2026-08-01T09:00:00+00:00">1 August 2026</time></p>
          <div class="description"><p>Strap broke.</p></div></li>
      </ol></div></body></html>`);
    expect(p.reviews).toEqual([
      { stars: 4, title: null, text: 'Soft leather, roomy.', date: '2026-09-14', verified: true },
      { stars: 2, title: null, text: 'Strap broke.', date: '2026-08-01', verified: false },
    ]);
  });
  it('a review written in several paragraphs or lines keeps a space between them', async () => {
    const p = await inline(`<html><body><h1>Bottle</h1><div data-hook="review"><i data-hook="review-star-rating"><span>4 out of 5 stars</span></i>
      <h5 data-hook="reviewTitle">Fair price</h5><span data-hook="review-date">Reviewed in India on 14 October 2026</span>
      <div data-hook="reviewRichContentContainer"><p><span>Purchased on Oct 13, 2026.</span></p><p><span>Moderately priced.</span></p><p>Smell stays<br>for a day.</p></div></div></body></html>`);
    expect(p.reviews![0]!.text).toBe('Purchased on Oct 13, 2026. Moderately priced. Smell stays for a day.');
  });
  it('microdata (itemprop="review")', async () => {
    const p = await inline(`<html><body><div itemscope itemtype="https://schema.org/Product"><h1 itemprop="name">Steel Watch</h1>
      <div itemprop="review" itemscope itemtype="https://schema.org/Review"><span itemprop="name">Keeps time</span>
        <span itemprop="author">Anil</span><meta itemprop="datePublished" content="2026-07-05">
        <div itemprop="reviewRating" itemscope itemtype="https://schema.org/Rating"><meta itemprop="ratingValue" content="5"><meta itemprop="bestRating" content="5"></div>
        <p itemprop="reviewBody">Accurate and solid.</p></div></div></body></html>`);
    expect(p.reviews).toEqual([{ stars: 5, title: 'Keeps time', text: 'Accurate and solid.', date: '2026-07-05', verified: null }]);
  });
});

describe('the overall rating', () => {
  it('Amazon: "3.8 out of 5 stars" and "(382)" from its rating line, through the site rules', async () => {
    const p = await saved('amazon-product');
    expect([p.fields.rating, p.fields.review_count]).toEqual([3.8, 382]);
    expect(p.evidence?.rating?.source).toBe('selector');
  });
});

describe('what is never kept', () => {
  it('no reviewer names, from any source', async () => {
    for (const [name, url, names] of [
      ['shop-firstcry-product', 'https://www.firstcry.com/x/13195316/product-detail', ['Shilpa', 'Rahila']],
      ['shop-mamaearth-product', 'https://mamaearth.in/products/tea-tree-oil-control-face-wash-with-tea-tree-neem-for-normal-to-oily-skin-150-ml', ['Yash sharma']],
      ['amazon-product', undefined, ['BALWINDER']],
    ] as const) {
      const text = JSON.stringify((await saved(name, url)).reviews);
      for (const n of names) expect(text).not.toContain(n);
    }
  });
  it('a page without reviews gives none; at most 50 are kept', async () => {
    expect((await inline('<html><body><h1>Plain</h1><p class="price">₹10</p></body></html>')).reviews).toEqual([]);
    const many = Array.from({ length: 60 }, (_, i) => ({ '@type': 'Review', reviewRating: { ratingValue: 4 }, reviewBody: `Review ${i}` }));
    const ld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name: 'Many', offers: { price: 5, priceCurrency: 'INR' }, review: many });
    expect((await inline(`<html><head><script type="application/ld+json">${ld}</script></head><body><h1>Many</h1></body></html>`)).reviews).toHaveLength(50);
  });
});
