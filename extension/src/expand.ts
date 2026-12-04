// Dynamic listings: many shops load only the first rows and add the rest when the page is scrolled or a
// "Load more" button is pressed. This runs in the page (content script), does exactly what a reader would do
// with the keyboard, and stops as soon as the page stops growing. It never follows a link, submits a form or
// touches anything outside the page's own "more products" control.

import { PAGER_SELECTOR } from '../../src/parse/pagination.js';

export interface ExpandOptions {
  /** Scroll-to-bottom rounds (0 = do not scroll). */
  rounds: number;
  /** "Load more" presses (0 = do not press). */
  clicks: number;
  /** How long to wait for new rows after each scroll / press. */
  waitMs: number;
  /** Scroll down a screen at a time instead of jumping to the bottom: photos that load only on screen (Tata CLiQ). */
  step?: boolean;
}

export interface ExpandResult {
  scrolls: number;
  clicks: number;
  /** Anchor count before and after: a rough measure of how much the page grew. */
  before: number;
  after: number;
  /** Why it stopped: "done", "no new rows", "no button", "time". */
  stopped: string;
}

/** Text of a control that loads more of the same listing. "Load more reviews" and friends are not it. */
const MORE = /^(?:load|show|view|see|display)\s+(?:\d+\s+)?(?:more|additional|next)\b|^more\s+(?:products|items|results)\b|^load\s*more$/i;
const NOT_MORE = /review|comment|question|answer|colou?r|size|description|detail/i;

const MAX_ROUNDS = 10;
const MAX_CLICKS = 10;
const TIME_BUDGET_MS = 45_000;

/** How many rows the page shows now. Anchors are a cheap stand-in; the panel re-reads the real records afterwards. */
function signal(): number {
  return document.querySelectorAll('a[href]').length;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Wait until the page grows or the wait is over, so a fast shop is not made to wait the full time. */
async function waitForGrowth(from: number, waitMs: number): Promise<number> {
  const until = Date.now() + waitMs;
  let now = signal();
  while (now <= from && Date.now() < until) {
    await sleep(150);
    now = signal();
  }
  // let the images / prices of the new rows render before they are read
  await sleep(200);
  return signal();
}

function visible(el: Element): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && (el as HTMLButtonElement).disabled !== true;
}

/**
 * The page's own "load more" control, if it has one. Only buttons and anchors that stay on the page qualify:
 * an `<a href="/page/2">` is pagination, and clicking it would navigate away from the listing being read.
 */
export function findLoadMore(): HTMLElement | null {
  const nodes = document.querySelectorAll<HTMLElement>('button, [role="button"], input[type="button"], input[type="submit"], a');
  for (const el of nodes) {
    const label = (el.textContent || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
    if (!label || label.length > 40 || !MORE.test(label) || NOT_MORE.test(label)) continue;
    if (el.tagName === 'A') {
      const href = (el as HTMLAnchorElement).getAttribute('href') ?? '';
      if (href && !/^#|^javascript:/i.test(href)) continue; // a real link: that is pagination, not "load more"
    }
    if (!visible(el)) continue;
    return el;
  }
  return null;
}

/** Down to the bottom a screen at a time, so every card is on screen once. */
async function stepDown(deadline: number): Promise<void> {
  for (let y = window.scrollY; y < document.documentElement.scrollHeight && Date.now() < deadline; y += Math.round(window.innerHeight * 0.8)) {
    window.scrollTo({ top: y, behavior: 'auto' });
    await sleep(250);
  }
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
}

/** Scroll and press "load more" until the page stops growing or the budget is used up. */
export async function expandListing(opts: ExpandOptions): Promise<ExpandResult> {
  const rounds = Math.max(0, Math.min(MAX_ROUNDS, Math.floor(opts.rounds)));
  const clicks = Math.max(0, Math.min(MAX_CLICKS, Math.floor(opts.clicks)));
  const waitMs = Math.max(300, Math.min(5000, opts.waitMs));
  const deadline = Date.now() + TIME_BUDGET_MS;
  const before = signal();
  let current = before;
  let scrolled = 0;
  let pressed = 0;
  let stopped = 'done';

  for (let i = 0; i < rounds; i++) {
    if (Date.now() > deadline) { stopped = 'time'; break; }
    if (opts.step) await stepDown(deadline);
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
    scrolled++;
    const after = await waitForGrowth(current, waitMs);
    if (after <= current) { stopped = 'no new rows'; break; }
    current = after;
  }

  for (let i = 0; i < clicks; i++) {
    if (Date.now() > deadline) { stopped = 'time'; break; }
    const button = findLoadMore();
    if (!button) { stopped = pressed ? 'no button' : 'no button found'; break; }
    button.scrollIntoView({ block: 'center' });
    await sleep(120);
    button.click();
    pressed++;
    const after = await waitForGrowth(current, waitMs);
    if (after <= current) { stopped = 'no new rows'; break; }
    current = after;
  }

  window.scrollTo({ top: 0, behavior: 'auto' });
  return { scrolls: scrolled, clicks: pressed, before, after: signal(), stopped };
}

// ---- pagination by the shop's own buttons ------------------------------------------------------------------


const NEXT_CONTROL = /^(?:next|next page|›|»|→|>|>>)$/i;

export interface PageGoResult {
  ok: boolean;
  /** The page now shown, when known (pressing a page number); null after pressing "Next". */
  page: number | null;
  /** "number", "next", "already there", or why nothing could be done. */
  how: string;
}

/** What the listing shows now: every link on the page. A page change replaces the product links. */
function listingSnapshot(): string {
  return [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map((a) => a.href).join('\n');
}

const isDisabled = (el: Element): boolean =>
  (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true' || /\bdisabled\b/i.test(el.getAttribute('class') ?? '');
/** The page being shown: marked on the control itself or on its wrapper (<li class="active"><button>3</button></li>). */
const isCurrent = (el: Element): boolean =>
  [el, el.parentElement].some((x) => !!x && (x.getAttribute('aria-current') === 'page' || x.getAttribute('aria-selected') === 'true' || /\b(?:active|current|selected)\b/i.test(x.getAttribute('class') ?? '')));

/**
 * Go to page `target` of a listing whose pages have no address: press the page number when the pager shows it,
 * otherwise press "Next" once. Only controls inside the pager count, a link that would load another address is
 * never pressed, and the result is confirmed by the listing's links changing within `waitMs`.
 */
export async function goToPage(target: number, waitMs = 8000): Promise<PageGoResult> {
  const pagers = [...document.querySelectorAll(PAGER_SELECTOR)];
  if (!pagers.length) return { ok: false, page: null, how: 'no pager on the page' };
  const controls = pagers.flatMap((p) => [...p.querySelectorAll<HTMLElement>('button, [role="button"], a, li, span')]).filter((el) => {
    if (el.tagName === 'A') { const href = el.getAttribute('href'); if (href && !/^#|^javascript:/i.test(href)) return false; }
    return visible(el);
  });
  const own = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  const numbered = controls.filter((el) => own(el) === String(target) && !el.querySelector('button, a, [role="button"]'));
  let press: HTMLElement | undefined;
  let how = 'number';
  if (numbered.some(isCurrent)) return { ok: true, page: target, how: 'already there' };
  press = numbered.find((el) => !isDisabled(el));
  if (!press) {
    how = 'next';
    press = controls.find((el) => (NEXT_CONTROL.test(own(el)) || /next/i.test(el.getAttribute('aria-label') ?? '')) && !isDisabled(el) && !el.querySelector('button, a, [role="button"]'));
  }
  if (!press) return { ok: false, page: null, how: `no page ${target} or "Next" control (the last page may be reached)` };
  const before = listingSnapshot();
  press.scrollIntoView({ block: 'center' });
  press.click();
  const until = Date.now() + waitMs;
  while (Date.now() < until) {
    await sleep(150);
    if (listingSnapshot() !== before) {
      await sleep(300); // let the new rows finish rendering
      return { ok: true, page: how === 'number' ? target : null, how };
    }
  }
  return { ok: false, page: null, how: `pressed ${how === 'number' ? `page ${target}` : '"Next"'} but the listing did not change in ${Math.round(waitMs / 1000)} s` };
}
