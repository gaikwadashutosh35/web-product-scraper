// Review pages (1.12.0): a shop's "all reviews" page is read as its product, with the reviews it shows; more are
// loaded in the open tab (Amazon's "Show 10 more reviews", which needs the user's own signed-in page).
// The markup is Amazon's /portal/customer-reviews/ page as seen on 2 Nov 2026 (made-up names and texts).
import { describe, expect, it } from 'vitest';
import * as cheerio from 'cheerio/slim';
import { extractProduct, isProductPage } from '../extension/src/extract.js';
import { isReviewsPage, reviewPages } from '../src/parse/reviews.js';
import { siteConfigFor } from '../extension/src/siteConfigs.js';
import { detectPlatform } from '../src/url/classify.js';
import type { Fetcher } from '../src/http/fetcher.js';

const offline: Fetcher = { fetchPage: async () => { throw new Error('offline'); } } as unknown as Fetcher;
const URL_ = 'https://www.amazon.in/portal/customer-reviews/B0DSFHP4H2/ref=cm_cr_dp_d_show_all_top?_encoding=UTF8&reviewerType=all_reviews';
const review = (id: string, who: string, stars: number, title: string, body: string, date: string, verified: boolean) => `
<li data-hook="review" id="${id}" class="review"><span><div id="${id}-review-card" class="a-row"><div id="customer_review-${id}" class="a-section">
  <div data-hook="genome-widget" class="a-row"><a class="a-profile"><div class="a-profile-content"><span class="a-profile-name">${who}</span></div></a></div>
  <div class="a-row"><h5><a data-hook="review-title" class="a-link-normal review-title review-title-content"> <i data-hook="review-star-rating" class="a-icon a-icon-star a-star-${stars}"><span class="a-icon-alt">${stars}.0 out of 5 stars</span></i><span></span><span>${title}</span></a></h5></div>
  <span data-hook="review-date" class="review-date">Reviewed in India on ${date}</span>
  <div class="a-row review-data review-format-strip"><a data-hook="format-strip" class="a-link-normal">Set name: Set of 1</a>${verified ? '<a class="a-link-normal"><span data-hook="avp-badge">Verified Purchase</span></a>' : ''}</div>
  <div class="a-row review-data"><span data-hook="review-body" class="review-text review-text-content"> <span>${body}</span></span></div>
</div></div></span></li>`;
const PAGE = `<!doctype html><html><head><title>Amazon.in:Customer reviews: Clazkit Water Bottle Stainless Steel 1000ml</title></head><body>
<div id="cm_cr-product_info"><h2>Customer reviews</h2><i data-hook="average-star-rating" class="a-icon a-icon-star"><span class="a-icon-alt">4.0 out of 5 stars</span></i>
  <span data-hook="rating-out-of-text">4 out of 5</span><div data-hook="total-review-count">2,749 global ratings</div></div>
<div class="a-row product-title"><a data-hook="product-link" href="/Clazkit-Stainless-Steel-Water-Bottle/dp/B0DSFHP4H2">Clazkit Water Bottle Stainless Steel 1000ml</a></div>
<div data-hook="cr-filter-info-review-rating-count">614 customer reviews</div>
<div class="a-section reviews-content"><ul>
${review('R1O8TATWB7QWJL', 'Asha K', 5, 'Best buy, good quality under budget', 'Great value. Good quality bottle.<br>Holds about 900 ml.', '10 October 2026', true)}
${review('R2TESTREVIEW02', 'Ravi M', 3, 'Okay', 'Thin steel layer.', '7 August 2026', false)}
</ul><div id="cm_cr-pagination_bar"><div class="a-row"><span class="a-declarative"><span class="a-button a-button-base"><span class="a-button-inner"><a data-hook="show-more-button" class="a-button-text">Show 10 more reviews</a></span></span></span></div></div></div>
<div class="sponsored"><a href="/Orvos-shower/dp/B0GW85GYH8">Orvos Hand shower</a><a href="/SanDisk-Extreme/dp/B0B2DCZDJZ">SanDisk Extreme 256GB</a></div>
</body></html>`;

async function read(html = PAGE, url = URL_) {
  const $ = cheerio.load(html);
  const config = siteConfigFor(url);
  return { isProduct: isProductPage(url, html, $, detectPlatform(html, $, config.site.platform), config.site), p: await extractProduct(url, html, cheerio.load(html), 'amazon-reviews', offline) };
}

describe('Amazon "all reviews" page', () => {
  it('is recognised as a review page, not as a list of the other products it links', async () => {
    expect(isReviewsPage(URL_)).toBe(true);
    expect(isReviewsPage('https://www.amazon.in/Clazkit-WATER-BOTTLE/dp/B0HBB9QKDV')).toBe(false);
    expect((await read()).isProduct).toBe(true);
  });
  it('reads as its product: name, link, rating and review count from the page heading', async () => {
    const { p } = await read();
    expect(p.fields).toMatchObject({ name: 'Clazkit Water Bottle Stainless Steel 1000ml', canonical_url: 'https://www.amazon.in/dp/B0DSFHP4H2', rating: 4, review_count: 2749 });
  });
  it('with the reviews it shows (no names), and more to load in the tab: 614 in all', async () => {
    const { p } = await read();
    expect(p.reviews).toEqual([
      { stars: 5, title: 'Best buy, good quality under budget', text: 'Great value. Good quality bottle. Holds about 900 ml.', date: '2026-10-10', verified: true },
      { stars: 3, title: 'Okay', text: 'Thin steel layer.', date: '2026-08-07', verified: false },
    ]);
    expect(JSON.stringify(p.reviews)).not.toMatch(/Asha|Ravi/);
    expect(p.reviewPages).toEqual({ kind: 'inpage', total: 614 });
  });
});

describe('Flipkart "all reviews" page', () => {
  it('is recognised, and its next pages are read like a product\'s review pages', () => {
    const u = 'https://www.flipkart.com/bhanu-diam-brass-mangalsutra/product-reviews/itmb55e911afc6c6?pid=MNGH3Z6Y4NHGMUEB&page=1';
    expect(isReviewsPage(u)).toBe(true);
    const hint = reviewPages(cheerio.load('<html></html>'), '<html></html>', u);
    expect(hint).toEqual({ kind: 'flipkart', base: 'https://www.flipkart.com/bhanu-diam-brass-mangalsutra/product-reviews/itmb55e911afc6c6?pid=MNGH3Z6Y4NHGMUEB' });
  });
});
