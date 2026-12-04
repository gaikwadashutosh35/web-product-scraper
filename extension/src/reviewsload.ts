// Review pages (1.12.0), in the open tab: press the page's own "show more reviews" button (Amazon's "Show 10 more
// reviews", a shop's "Load more reviews") until enough reviews are shown, then read them all. The page stays the
// user's: only that button is pressed, a pause between presses, and it stops when nothing new appears.
import * as cheerio from 'cheerio';
import { htmlReviews } from '../../src/parse/reviews.js';
import type { ProductReview } from '../../src/types.js';

const REVIEW_BLOCKS = '[data-hook="review"], .jdgm-rev, #reviews .commentlist > li, [itemprop="review"]';
const MORE_TEXT = /^(?:show|load|see|view|read)\s+(?:\d+\s+)?more(?:\s+customer)?\s+reviews?$|^more reviews$/i;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const visible = (e: HTMLElement) => e.offsetParent !== null || e.getClientRects().length > 0;

/** How many reviews the page shows now (each review block once, by its id where it has one). */
export function shownReviews(doc: Document = document): number {
  const blocks = [...doc.querySelectorAll<HTMLElement>(REVIEW_BLOCKS)];
  return new Set(blocks.map((b, i) => b.id || `#${i}`)).size;
}

/** The page's own "more reviews" button: Amazon's and Judge.me's by name, else a button or link that says so (never one that leaves the page). */
export function moreReviewsButton(doc: Document = document): HTMLElement | null {
  const known = doc.querySelector<HTMLElement>('[data-hook="show-more-button"], .jdgm-paginate__load-more');
  if (known && visible(known)) return known;
  return [...doc.querySelectorAll<HTMLElement>('button, a, [role="button"]')].find((e) => {
    if (!MORE_TEXT.test((e.innerText || e.textContent || '').trim()) || !visible(e)) return false;
    const href = e.getAttribute('href');
    return e.tagName !== 'A' || !href || href === '#' || href.startsWith('javascript:');
  }) ?? null;
}

/** Press "more" until `max` reviews are shown, the button is gone, or a press brings nothing new (10 s); then read them. */
export async function loadReviews(max: number, pauseMs: number, onProgress: (shown: number) => void): Promise<ProductReview[]> {
  let shown = shownReviews();
  for (let presses = 0; shown < max && presses < 200; presses++) {
    const button = moreReviewsButton();
    if (!button) break;
    button.click();
    const before = shown;
    for (const start = Date.now(); Date.now() - start < 10_000 && shown <= before;) { await sleep(300); shown = shownReviews(); }
    if (shown <= before) break;
    onProgress(shown);
    await sleep(pauseMs);
  }
  const $ = cheerio.load(document.documentElement.outerHTML);
  // a review the page shows twice (its id repeated) counts once
  const seen = new Set<string>();
  $('[data-hook="review"][id]').each((_, el) => { const id = $(el).attr('id')!; if (seen.has(id)) $(el).remove(); else seen.add(id); });
  const lists = htmlReviews($, location.href);
  return (lists.sort((a, b) => b.length - a.length)[0] ?? []).slice(0, max);
}
