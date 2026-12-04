// How long a scrape takes (1.9.0): the estimate in step 2 before it starts, and the time left while it runs. The times
// follow what a run does: a listing page is a page load plus the pause between page loads (the pause adds up to half
// again at random), a product page read without a tab is a page fetch plus half the pause, a few at a time.

/** One page fetched without a tab, and one turn of the shop's own pager, in seconds (typical). */
const PAGE_S = 1.5;
const PRESS_S = 1;
/** Opening the background tab whose page buttons are pressed. */
const TAB_S = 4;
/** A Shopify product from its feed: no page, no pause. */
const FEED_S = 0.4;

export interface EstimateInput {
  pages: number;
  products: number;
  /** Full: each product page is read. */
  follow: boolean;
  platform: string;
  paging: 'url' | 'next-link' | 'click' | 'none';
  delayS: number;
  concurrency: number;
}

/** The pause after a product page: the full pause after a page load in a tab, half of it (at least 1 s) after a plain fetch. */
export function productPauseMs(delayMs: number, viaTab: boolean): number {
  return viaTab ? delayMs : Math.max(1000, delayMs / 2);
}

export function estimateSeconds(e: EstimateInput): number {
  const pause = (ms: number) => (ms / 1000) * 1.25;
  const more = Math.max(0, e.pages - 1);
  const listing = e.paging === 'click' ? (more ? TAB_S + more * (PRESS_S + pause(e.delayS * 1000)) : 0) : e.paging === 'none' ? 0 : more * (PAGE_S + pause(e.delayS * 1000));
  if (!e.follow) return listing;
  const rounds = Math.ceil(e.products / Math.max(1, e.concurrency));
  const each = e.platform === 'shopify' ? FEED_S : PAGE_S + pause(productPauseMs(e.delayS * 1000, false));
  return listing + rounds * each;
}

/** "a few seconds", "about 20 s", "about 3 min", "about 1 h 7 min". */
export function formatDuration(s: number): string {
  if (s < 10) return 'a few seconds';
  if (s < 60) return `about ${Math.round(s / 5) * 5} s`;
  const min = Math.round(s / 60);
  if (min < 60) return `about ${min} min`;
  return `about ${Math.floor(min / 60)} h ${min % 60} min`;
}

/** Seconds left at the pace so far, once a few products are done; null before that and at the end. */
export function timeLeft(elapsedMs: number, done: number, total: number): number | null {
  if (done < 3 || done >= total) return null;
  return Math.round((elapsedMs / done) * (total - done) / 1000);
}
