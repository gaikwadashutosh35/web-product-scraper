// Review photos (1.13.0): the links of the photos a customer added to a review, where the shop's data has them.
// Links only: nothing is downloaded unless the user asks for the photo ZIP.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { flipkartStateReviews, htmlReviews, jsonLdReviews, myntraStateReviews, reviewPages } from '../src/parse/reviews.js';
import { judgemeTable, mediaJobs, reviewsWidget, reviewTable } from '../extension/src/exports.js';
import type { ScrapedItem } from '../extension/src/types.js';
import type { ProductReview } from '../src/types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}`, import.meta.url), 'utf8');
const r = (stars: number, text: string, photos?: string[]): ProductReview => ({ stars, title: null, text, date: '2026-10-01', verified: null, ...(photos ? { photos } : {}) });
const item = (reviews: ProductReview[]): ScrapedItem => ({
  at: 1, url: 'https://shop.example/p/1', sourceWebsite: 'shop.example', platform: 'shopify', name: 'Product 1', sku: null, externalId: null,
  price: 100, mrp: null, currency: 'INR', category: null, brand: null, description: null, images: [], videos: [], detail: true, code: null,
  status: 'collected', error: null, reviews,
});
const withPhotos = [item([r(5, 'Lovely', ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg']), r(4, 'Good'), r(3, 'Fine', ['https://cdn.example/c.jpg?x=1&y=2'])])];

describe('review photos in the files', () => {
  it('Excel / CSV / JSON: photo_1, photo_2 … as many as the review with the most', () => {
    const t = reviewTable(withPhotos);
    expect(t.header.slice(-3)).toEqual(['verified', 'photo_1', 'photo_2']);
    expect(t.rows.map((row) => row.slice(-2))).toEqual([['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'], [null, null], ['https://cdn.example/c.jpg?x=1&y=2', null]]);
    expect(reviewTable([item([r(4, 'Good')])]).header.at(-1)).toBe('verified');   // no photos: no photo columns
  });
  it('Judge.me import: picture_urls, separated by commas', () => {
    const t = judgemeTable(withPhotos);
    const at = t.header.indexOf('picture_urls');
    expect(t.rows.map((row) => row[at])).toEqual(['https://cdn.example/a.jpg,https://cdn.example/b.jpg', '', 'https://cdn.example/c.jpg?x=1&y=2']);
  });
  it('photo ZIP: a reviews folder in the product\'s folder, each photo named by its review and its own number', () => {
    const jobs = mediaJobs([{ ...withPhotos[0]!, images: ['https://cdn.example/p.jpg'] }]);
    expect(jobs.map((j) => j.path.split('/').slice(2).join('/'))).toEqual(['Product 1-1.jpg', 'reviews/Product 1-review-1-1.jpg', 'reviews/Product 1-review-1-2.jpg', 'reviews/Product 1-review-3-1.jpg']);
    expect(jobs.at(-1)!.url).toBe('https://cdn.example/c.jpg?x=1&y=2');
  });
  it('carousel: each review\'s photos as small pictures that open the photo; a review without photos has none', () => {
    const html = reviewsWidget(withPhotos);
    expect(html.match(/<img /g)).toHaveLength(3);
    expect(html).toContain('<a href="https://cdn.example/c.jpg?x=1&amp;y=2" target="_blank" rel="noopener nofollow"><img src="https://cdn.example/c.jpg?x=1&amp;y=2" alt="Customer photo" loading="lazy"></a>');
    expect(reviewsWidget([item([r(4, 'Good')])])).not.toContain('wps-photos"');
  });
});

describe('review photos', () => {
  it('Myntra: a product page and a review page give each review its photos, a review without any none', () => {
    const top = myntraStateReviews(fixture('myntra-product-reviews.html'));
    expect(top.map((r) => r.photos?.length ?? 0)).toEqual([3, 1, 3]);
    expect(top[0]!.photos![0]).toBe('https://assets.myntassets.com/assets/images/2026/AUGUST/27/24a62aff1fe94b9f8cd8273f34d2cf98.jpg');
    const page = myntraStateReviews(fixture('myntra-reviews-page-1.html'));
    expect(page.map((r) => r.photos?.length ?? 0)).toEqual([3, 1, 3, 0, 3, 1, 1, 1, 4, 3, 2, 0]);
    expect('photos' in page[3]!).toBe(false);
  });

  it('Flipkart: the photo link with its size filled in', () => {
    const list = flipkartStateReviews(fixture('flipkart-reviews-page-1.html'));
    expect(list.map((r) => r.photos?.length ?? 0)).toEqual([0, 0, 1, 1, 0, 0, 0, 0, 0, 0]);
    expect(list[2]!.photos).toEqual(['https://rukminim1.flixcart.com/blobio/1280/1280/imr/blobio-imr_2e2bd2f49a06494c93a70c2711f325d7.jpg?q=90']);
  });

  it('Judge.me: the customer photos of each review card (1024 px), not the product picture', () => {
    const { html } = JSON.parse(fixture('judgeme-photos.json')) as { html: string };
    const list = htmlReviews(cheerio.load(html), 'https://rileyandhiggs.com/').flat();
    expect(list.map((r) => r.photos?.length ?? 0)).toEqual([2, 0, 0, 0, 0, 0, 1, 1, 1, 0]);
    expect(list[0]!.photos![0]).toBe('https://review-images.judgeme.com/riley-higgs/1793627387__1793627376142-img_9410__original.jpeg?quality=80&width=1024');
  });

  it('Amazon: the photos inside a review block, at their original size', () => {
    const withPhotos = htmlReviews(cheerio.load(fixture('amazon-product.html')), 'https://www.amazon.in/dp/B0BMXPKG62').flat().filter((r) => r.photos);
    expect(withPhotos.map((r) => r.photos)).toEqual([['https://m.media-amazon.com/images/I/81E9AEUGJNL.jpg', 'https://m.media-amazon.com/images/I/81ruZsBdqmL.jpg']]);
  });

  it('Amazon product page (1.13.0): points to its own "all reviews" page, not a related product\'s', () => {
    const html = fixture('amazon-product.html');
    expect(reviewPages(cheerio.load(html), html, 'https://www.amazon.in/MEENAZ-Mangalsutra/dp/B0BMXPKG62')).toEqual({
      kind: 'amazon', allReviews: 'https://www.amazon.in/portal/customer-reviews/B0BMXPKG62/ref=cm_cr_dp_d_show_all_top?_encoding=UTF8&ie=UTF8&reviewerType=all_reviews',
    });
  });

  it('JSON-LD: a review\'s image, as a link, a list or an ImageObject', () => {
    const list = jsonLdReviews([
      { reviewRating: { ratingValue: 5 }, reviewBody: 'One', image: 'https://shop.example/r1.jpg' },
      { reviewRating: { ratingValue: 4 }, reviewBody: 'Two', image: [{ '@type': 'ImageObject', url: 'https://shop.example/r2.jpg' }, 'https://shop.example/r3.jpg'] },
      { reviewRating: { ratingValue: 3 }, reviewBody: 'Three', image: 'not a link' },
    ]);
    expect(list.map((r) => r.photos ?? [])).toEqual([['https://shop.example/r1.jpg'], ['https://shop.example/r2.jpg', 'https://shop.example/r3.jpg'], []]);
  });
});
