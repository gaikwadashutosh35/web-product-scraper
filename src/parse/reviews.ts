// Product reviews (1.12.0): the reviews a product page shows. Per review only its stars, title, text, date and verified
// mark; the reviewer's name is never read. Sources: the product's JSON-LD `review`, microdata itemprop="review",
// Judge.me cards (Shopify), Amazon's review blocks and WooCommerce's review list. When a page has several, the one
// with the most reviews is kept (on a tie the one that fills more fields), so the same reviews are never counted twice.
import { load, type CheerioAPI } from 'cheerio';
import type { ProductReview } from '../types.js';
import { upgradeCandidate } from '../images/resolution.js';
import { myntraData } from './adapters/myntra.js';
import { ratingFrom } from './stock.js';
import { cleanText, toNumber } from './text.js';

export const MAX_REVIEWS = 50;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => {
  const t = typeof v === 'string' ? cleanText(v) : null;
  return t ? t.slice(0, max) : null;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');
/**
 * A review date as YYYY-MM-DD: "2026-10-11T10:35:35Z", "2026-10-11 10:35:35 UTC", "10 April 2026", "April 10, 2026";
 * only as exact as the page says otherwise ("Jul, 2025" → 2025-07). "… ago" (Flipkart's "11 months ago") is counted
 * back from `now`, the day the page is read: days and weeks → YYYY-MM-DD, months → YYYY-MM, years → YYYY.
 */
export function reviewDate(v: unknown, now: Date = new Date()): string | null {
  const s = typeof v === 'string' ? v : null;
  if (!s) return null;
  const ago = s.trim().toLowerCase().match(/^(today|yesterday|(a|an|\d+)\s+(day|week|month|year)s?\s+ago)$/);
  if (ago) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const n = ago[1] === 'today' ? 0 : ago[1] === 'yesterday' ? 1 : ago[2] === 'a' || ago[2] === 'an' ? 1 : Number(ago[2]);
    const unit = ago[3] ?? 'day';
    if (unit === 'year') return String(d.getUTCFullYear() - n);
    if (unit === 'month') { d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - n); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`; }
    d.setUTCDate(d.getUTCDate() - n * (unit === 'week' ? 7 : 1));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
  const dmy = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,})\.?,?\s+(\d{4})/);
  if (dmy && month(dmy[2]!) > 0) return `${dmy[3]}-${pad(month(dmy[2]!))}-${pad(Number(dmy[1]))}`;
  const mdy = s.match(/([A-Za-z]{3,})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
  if (mdy && month(mdy[1]!) > 0) return `${mdy[3]}-${pad(month(mdy[1]!))}-${pad(Number(mdy[2]))}`;
  // only a month (Flipkart's "Jul, 2025"): kept as YYYY-MM, no day made up
  const my = s.match(/^\s*([A-Za-z]{3,})\.?,?\s+(\d{4})\s*$/);
  if (my && month(my[1]!) > 0) return `${my[2]}-${pad(month(my[1]!))}`;
  return null;
}

const review = (stars: number | null, title: unknown, body: unknown, date: string | null, verified: boolean | null, photos: string[] = []): ProductReview | null => {
  const r: ProductReview = { stars, title: text(title, 200), text: text(body, 2000), date, verified };
  if (photos.length) r.photos = photos;
  return r.stars === null && !r.title && !r.text ? null : r;
};

/** Photo links from a value that is a link, an object with a `url` (`key`), or a list of either; only http(s) links. */
const photoLinks = (v: unknown, key = 'url'): string[] => (Array.isArray(v) ? v : [v])
  .map((x) => (typeof x === 'string' ? x : isObject(x) ? x[key] : null))
  .filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u));

/** The reviews in a JSON-LD Product's `review` (one object or a list). */
export function jsonLdReviews(value: unknown): ProductReview[] {
  const list = (Array.isArray(value) ? value : [value]).filter(isObject);
  return list.flatMap((r) => {
    const rating = isObject(r.reviewRating) ? r.reviewRating : null;
    const out = review(rating ? ratingFrom(rating.ratingValue, rating.bestRating) : null, r.name ?? r.headline, r.reviewBody ?? r.description, reviewDate(r.datePublished ?? r.dateCreated), null, photoLinks(r.image));
    return out ? [out] : [];
  });
}

/** Stars from text such as "5 out of 5 stars", "Rated 4 out of 5", "4.0/5". */
function starsFromText(s: string | undefined): number | null {
  const m = (s ?? '').match(/(\d+(?:[.,]\d+)?)\s*(?:out of|\/|of)\s*(\d+)/i);
  return m ? ratingFrom(m[1]!.replace(',', '.'), m[2]) : null;
}

/** A review's text with a space where the shop breaks it into paragraphs or lines (Amazon: one <p> per line). */
function bodyText($: CheerioAPI, el: ReturnType<CheerioAPI>): string {
  const e = el.first();
  e.find('br').replaceWith(' ');
  e.find('p, div, li').append(' ');
  return e.text();
}

/** Each list of reviews the page's own markup shows (one list per kind of markup found). */
export function htmlReviews($: CheerioAPI, pageUrl: string): ProductReview[][] {
  const lists: ProductReview[][] = [];
  const keep = (rs: Array<ProductReview | null>) => { const ok = rs.filter((r): r is ProductReview => r !== null); if (ok.length) lists.push(ok); };

  // microdata
  keep($('[itemprop="review"]').toArray().map((el) => {
    const r = $(el);
    const prop = (name: string) => { const e = r.find(`[itemprop="${name}"]`).first(); return e.attr('content') ?? e.text(); };
    const ratingEl = r.find('[itemprop="reviewRating"]').first();
    const rv = (n: string) => { const e = ratingEl.find(`[itemprop="${n}"]`).first(); return e.attr('content') ?? e.text(); };
    return review(ratingEl.length ? ratingFrom(rv('ratingValue'), rv('bestRating') || undefined) : null, prop('name'), prop('reviewBody') || prop('description'), reviewDate(prop('datePublished')), null);
  }));

  // Judge.me (Shopify): only this product's cards when the widget names products
  const path = (() => { try { return new URL(pageUrl).pathname.replace(/\/$/, ''); } catch { return ''; } })();
  keep($('.jdgm-rev').toArray().filter((el) => {
    const u = $(el).attr('data-product-url');
    return !u || !path || u.replace(/\/$/, '').endsWith(path) || path.endsWith(u.replace(/\/$/, ''));
  }).map((el) => {
    const r = $(el);
    const v = r.attr('data-verified-buyer');
    return review(ratingFrom(r.find('.jdgm-rev__rating').attr('data-score')), r.find('.jdgm-rev__title').first().text(), bodyText($, r.find('.jdgm-rev__body')),
      reviewDate(r.find('.jdgm-rev__timestamp').attr('datetime') ?? r.find('.jdgm-rev__timestamp').attr('data-content')), v === 'true' ? true : v === 'false' ? false : null,
      photoLinks(r.find('.jdgm-rev__pics a.jdgm-rev__pic-link').toArray().map((a) => $(a).attr('href') ?? $(a).attr('data-mfp-src'))));
  }));

  // Amazon
  keep($('[data-hook="review"]').toArray().map((el) => {
    const r = $(el);
    const stars = starsFromText(r.find('[data-hook="review-star-rating"], [data-hook="cmps-review-star-rating"]').first().text());
    const title = r.find('[data-hook="reviewTitle"]').first().text() || r.find('[data-hook="review-title"] span').last().text();
    const rich = r.find('[data-hook="reviewRichContentContainer"]');
    const body = rich.length ? bodyText($, rich) : bodyText($, r.find('[data-hook="review-body"]'));
    // photo tiles at 500 px (…._SY500_.jpg): the link without the size token is the original
    const photos = photoLinks(r.find('img[data-hook="review-image-tile"]').toArray().map((img) => { const s = $(img).attr('src'); return s ? upgradeCandidate(s) ?? s : null; }));
    return review(stars, title, body, reviewDate(r.find('[data-hook="review-date"]').first().text()), r.find('[data-hook="avp-badge"]').length > 0, photos);
  }));

  // WooCommerce
  keep($('#reviews .commentlist > li, #reviews ol.commentlist li.review').toArray().map((el) => {
    const r = $(el);
    const star = r.find('.star-rating').first();
    const stars = starsFromText(star.attr('aria-label')) ?? ratingFrom(toNumber(star.find('.rating, strong').first().text()));
    return review(stars, null, bodyText($, r.find('.description')), reviewDate(r.find('time').first().attr('datetime')), r.find('.woocommerce-review__verified, .verified').length > 0);
  }));
  return lists;
}

const filled = (rs: ProductReview[]) => rs.reduce((n, r) => n + [r.stars, r.title, r.text, r.date, r.verified].filter((x) => x !== null).length, 0);

/** One source's reviews: the most reviews (a tie goes to the one filling more fields), each once, at most 50. */
export function pickReviews(sources: ProductReview[][]): ProductReview[] {
  const once = (rs: ProductReview[]) => {
    const seen = new Set<string>();
    return rs.filter((r) => { const k = `${r.stars}|${r.title}|${r.text}|${r.date}`; if (seen.has(k)) return false; seen.add(k); return true; });
  };
  const best = sources.map(once).sort((a, b) => b.length - a.length || filled(b) - filled(a))[0] ?? [];
  return best.slice(0, MAX_REVIEWS);
}

// ---- Reviews mode: more reviews than the product page shows, from the site's own review pages -----------------
export const REVIEWS_ALL = 500;   // "All": at most this many per product

/** Flipkart's review pages carry their reviews in the page data (window.__INITIAL_STATE__), 10 a page. */
export function flipkartStateReviews(html: string, now: Date = new Date()): ProductReview[] {
  const m = html.match(/window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\})\s*;?\s*<\/script>/);
  if (!m) return [];
  let state: unknown;
  try { state = JSON.parse(m[1]!); } catch { return []; }
  const out: ProductReview[] = [];
  const walk = (x: unknown): void => {
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (!isObject(x)) return;
    if ('certifiedBuyer' in x && 'rating' in x && ('text' in x || 'title' in x)) {
      // a photo link leaves its size open ({@width}/{@height}/…?q={@quality}); 1280 is a full-screen size
      const photos = photoLinks(Array.isArray(x.images) ? x.images.map((i) => (isObject(i) ? i.value : null)) : [], 'imageURL')
        .map((u) => u.replace('{@width}', '1280').replace('{@height}', '1280').replace('{@quality}', '90'));
      const one = review(ratingFrom(x.rating), x.title, x.text, reviewDate(x.created, now), x.certifiedBuyer === true ? true : x.certifiedBuyer === false ? false : null, photos);
      if (one) out.push(one);
      return;
    }
    Object.values(x).forEach(walk);
  };
  walk(state);
  return out;
}

/**
 * Myntra's reviews in its page data (window.__myx): a review page's 12 (`reviewsData.reviews`), else a product page's
 * top 3 (`pdpData.ratings.reviewInfo.topReviews`). Myntra reviews have no title and no verified mark.
 */
export function myntraStateReviews(html: string): ProductReview[] {
  const data = myntraData(html) as unknown as { reviewsData?: { reviews?: Json[] }; pdpData?: { ratings?: { reviewInfo?: { topReviews?: Json[] } } } } | null;
  const list = data?.reviewsData?.reviews ?? data?.pdpData?.ratings?.reviewInfo?.topReviews ?? [];
  return list.flatMap((x) => {
    const ms = Number(x.updatedAt ?? x.timestamp);
    const photos = x.images ? photoLinks(x.images) : photoLinks(x.reviewImages ?? [], 'imageUrl');   // review page : product page
    const one = review(ratingFrom(x.userRating), null, x.review ?? x.reviewText, ms > 0 ? new Date(ms).toISOString().slice(0, 10) : null, null, photos);
    return one ? [one] : [];
  });
}

/** Where a product's further reviews are (plain data: it travels between the extension's parts). */
export type ReviewPages =
  | { kind: 'flipkart'; base: string }
  | { kind: 'myntra'; base: string; total: number | null }
  | { kind: 'judgeme'; api: string; shopDomain: string; productId: string; total: number | null; product: string }
  | { kind: 'woo'; next: string }
  /** a review page whose further reviews only load in the open tab (Amazon's "Show 10 more reviews"): `total` in all */
  | { kind: 'inpage'; total: number | null }
  /** an Amazon product page (1.13.0): its "all reviews" page, opened in the user's own (signed-in) tab to read more */
  | { kind: 'amazon'; allReviews: string };

const wooNext = ($: CheerioAPI, pageUrl: string): string | null => {
  const href = $('#reviews .woocommerce-pagination a.next, #reviews nav a.next, #comments a.next.page-numbers, #reviews a.next.page-numbers').first().attr('href');
  if (!href) return null;
  try { const u = new URL(href, pageUrl); u.hash = ''; return u.toString(); } catch { return null; }
};

export function reviewPages($: CheerioAPI, html: string, pageUrl: string): ReviewPages | null {
  let url: URL;
  try { url = new URL(pageUrl); } catch { return null; }
  const fk = url.pathname.match(/^\/([^/]+)\/(?:p|product-reviews)\/(itm[a-z0-9]+)/i);
  const pid = url.searchParams.get('pid');
  if (/(^|\.)flipkart\.com$/i.test(url.hostname) && fk && pid) {
    return { kind: 'flipkart', base: `https://www.flipkart.com/${fk[1]}/product-reviews/${fk[2]}?pid=${encodeURIComponent(pid)}` };
  }
  const my = url.pathname.match(/\/(\d+)\/buy\/?$/);
  if (/(^|\.)myntra\.com$/i.test(url.hostname) && my) {
    // the written reviews (the page's ratings count is larger: ratings without text)
    const info = (myntraData(html) as unknown as { pdpData?: { ratings?: { reviewInfo?: { reviewsCount?: unknown } } } } | null)?.pdpData?.ratings?.reviewInfo;
    return { kind: 'myntra', base: `https://www.myntra.com/reviews/${my[1]}`, total: toNumber(info?.reviewsCount) };
  }
  if (isReviewsPage(pageUrl)) {
    const total = $('[data-hook="cr-filter-info-review-rating-count"]').first().text().match(/\d[\d,]*/)?.[0];
    return { kind: 'inpage', total: total ? Number(total.replace(/,/g, '')) : null };
  }
  // an Amazon product page: its own "See more reviews" link (the page also links related products' review pages, and
  // its star bars link the same page filtered to one star rating)
  const asin = url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10,})(?:[/?]|$)/)?.[1];
  const links = asin ? $(`a[href*="/portal/customer-reviews/${asin}"], a[href*="/product-reviews/${asin}"]`).toArray().map((a) => $(a)) : [];
  const all = (links.find((a) => a.is('#cm_cr_top_reviews_to_arp_button')) ?? links.find((a) => !/filterByStar=/.test(a.attr('href') ?? '')))?.attr('href');
  if (all) { try { return { kind: 'amazon', allReviews: new URL(all, pageUrl).toString() }; } catch { /* not a link */ } }
  if ($('.jdgm-rev-widg, .jdgm-review-widget').length) {
    const domains = (html.match(/[a-z0-9-]+\.myshopify\.com/gi) ?? []).map((d) => d.toLowerCase());
    const counts = new Map<string, number>();
    for (const d of domains) counts.set(d, (counts.get(d) ?? 0) + 1);
    const shopDomain = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const productId = $('.jdgm-review-widget[data-id]').first().attr('data-id') ?? $('.jdgm-widget[data-id]').first().attr('data-id') ?? $('[data-product-id]').first().attr('data-product-id');
    if (shopDomain && productId && /^\d+$/.test(productId)) {
      const total = toNumber($('.jdgm-rev-widg').first().attr('data-number-of-reviews'));
      return { kind: 'judgeme', api: $('.jdgm-paginate').first().attr('data-url') ?? 'https://api.judge.me/reviews/reviews_for_widget', shopDomain, productId, total, product: pageUrl };
    }
  }
  const next = wooNext($, pageUrl);
  return next ? { kind: 'woo', next } : null;
}

/** The address of review page `page` (1 = the first) on Flipkart or Judge.me. */
export function reviewPageUrl(hint: ReviewPages, page: number): string {
  if (hint.kind === 'flipkart') return `${hint.base}&page=${page}`;
  if (hint.kind === 'myntra') return `${hint.base}?page=${page}`;
  if (hint.kind === 'inpage' || hint.kind === 'amazon') return '';
  if (hint.kind === 'judgeme') {
    const d = encodeURIComponent(hint.shopDomain);
    return `${hint.api}?url=${d}&shop_domain=${d}&platform=shopify&page=${page}&per_page=20&product_id=${hint.productId}`;
  }
  return hint.next;
}

/**
 * Up to `max` reviews of one product: Flipkart and Judge.me from their review pages (page 1 repeats the product
 * page's, written differently, so those are used only when the pages cannot be read); WooCommerce from the product
 * page on through its next pages. Stops at `max`, at a page with nothing new, or when the pages run out; `pause`
 * runs between two page requests. `onAdded` (1.13.0) hears each page's new reviews as they are read, with the count so far.
 */
export async function moreReviews(hint: ReviewPages | null, pageReviews: ProductReview[], max: number,
  fetchText: (url: string) => Promise<string>, pause: () => Promise<void>,
  onAdded?: (added: ProductReview[], sofar: number) => void): Promise<ProductReview[]> {
  if (!hint || hint.kind === 'inpage' || hint.kind === 'amazon') return pageReviews.slice(0, max);   // only the open tab can load more
  // Different customers do write the same words ("Good", 5 stars), so single reviews are never merged; a page whose
  // reviews repeat a page already read means the pages ran out (some sites answer every page number with the last).
  const pagesSeen = new Set<string>();
  const out: ProductReview[] = [];
  const add = (rs: ProductReview[]) => {
    const sig = rs.map((r) => `${r.stars}|${r.title}|${r.text}|${r.date}`).join('\n');
    if (!rs.length || pagesSeen.has(sig)) return 0;
    pagesSeen.add(sig);
    const room = Math.max(0, max - out.length);
    const added = rs.slice(0, room);
    out.push(...added);
    if (added.length) onAdded?.(added, out.length);
    return added.length;
  };
  if (hint.kind === 'woo') {
    add(pageReviews);
    let next: string | null = hint.next;
    for (let pages = 0; next && out.length < max && pages < 100; pages++) {
      await pause();
      const html = await fetchText(next).catch(() => '');
      if (!html) break;
      const $ = load(html);
      const lists = htmlReviews($, next);
      if (!add(lists.flat())) break;
      next = wooNext($, next);
    }
    return out;
  }
  const perPage = hint.kind === 'flipkart' ? 10 : hint.kind === 'myntra' ? 12 : 20;
  const lastPage = Math.ceil(Math.min(max, hint.kind === 'judgeme' && hint.total ? hint.total : REVIEWS_ALL) / perPage) + 1;
  for (let page = 1; page <= lastPage && out.length < max; page++) {
    if (page > 1) await pause();
    const text = await fetchText(reviewPageUrl(hint, page)).catch(() => '');
    let found: ProductReview[] = [];
    if (hint.kind === 'flipkart') found = flipkartStateReviews(text);
    else if (hint.kind === 'myntra') found = myntraStateReviews(text);
    else {
      try { const data = JSON.parse(text) as { html?: string }; found = data.html ? htmlReviews(load(data.html), hint.product).flat() : []; } catch { found = []; }
    }
    if (!found.length && page === 1) return pageReviews.slice(0, max);   // the review pages cannot be read: what the page showed
    if (!add(found)) break;
    if (hint.kind === 'judgeme' && hint.total && page * perPage >= hint.total) break;
  }
  return out;
}

// ---- review pages (1.12.0): a shop's "all reviews" page, read as its product ---------------------------------
const REVIEWS_PATH = /\/(?:portal\/customer-reviews|product-reviews)\/([A-Za-z0-9]{10,})/;

/** Amazon's /portal/customer-reviews/<ASIN> and /product-reviews/<ASIN>, Flipkart's /<name>/product-reviews/<itm>. */
export function isReviewsPage(pageUrl: string): boolean {
  try { return REVIEWS_PATH.test(new URL(pageUrl).pathname); } catch { return false; }
}

/** The product a review page is about: its name, its own address, its rating and how many ratings it has. */
export function reviewsPageProduct($: CheerioAPI, pageUrl: string): { name: string | null; url: string; rating: number | null; reviewCount: number | null } {
  const u = new URL(pageUrl);
  const id = u.pathname.match(REVIEWS_PATH)?.[1] ?? '';
  const fk = u.pathname.match(/^\/([^/]+)\/product-reviews\/(itm[a-z0-9]+)/i);
  const pid = u.searchParams.get('pid');
  const url = fk ? `${u.origin}/${fk[1]}/p/${fk[2]}${pid ? `?pid=${encodeURIComponent(pid)}` : ''}` : `${u.origin}/dp/${id}`;
  const title = $('title').first().text().replace(/^.*?customer reviews:\s*/i, '');
  const name = text($('[data-hook="product-link"]').first().text(), 300) ?? text(title === $('title').first().text() ? null : title, 300);
  const count = $('[data-hook="total-review-count"]').first().text().match(/\d[\d,]*/)?.[0];
  return { name, url, rating: starsFromText($('[data-hook="average-star-rating"]').first().text()), reviewCount: count ? Number(count.replace(/,/g, '')) : null };
}
