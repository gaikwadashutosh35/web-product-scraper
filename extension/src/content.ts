// Content script: runs the scraper's own parsers on the page the user is looking at (or a page the collection
// run opened in a background tab). Injected on demand; answers {type: 'extract'} with the product,
// {type: 'links'} with the listing's product / next-page links, {type: 'records'} with the listing as records,
// {type: 'expand'} after scrolling / pressing "load more". It also reports single-page-app URL changes, which
// do not reload the tab and so would otherwise leave the panel showing the previous page.
import * as cheerio from 'cheerio';
import { expandListing, goToPage } from './expand.js';
import { mark } from './mark.js';
import { loadReviews } from './reviewsload.js';
import { extractListing, extractListingRecords, extractProduct, fetchJsonFetcher } from './extract.js';
import { parseProfile, withUsableSelectors, type SiteProfile } from '../../src/profile/profile.js';
import { savedProfile } from './pageread.js';
import { siteConfigFor } from './siteConfigs.js';

declare global {
  interface Window { __rmScraperLoaded?: boolean }
}

/**
 * The site profile to read with: a draft the panel sends while the user is still teaching (`profile` in the
 * message, `null` = read without any), else the one saved for this host. The same lookup serves the panel and
 * the background run, so a saved profile applies to every page a run opens.
 */
async function siteProfile(msg: { profile?: unknown }): Promise<SiteProfile | null> {
  if (!('profile' in msg)) return savedProfile(location.hostname);
  const raw = msg.profile;
  if (!raw) return null;
  const parsed = parseProfile(raw);
  if (!parsed.ok || parsed.profile.host.toLowerCase() !== location.hostname.toLowerCase()) return null;
  // a rule the reading engine cannot run is dropped, so one bad selector never breaks the whole page
  const probe = cheerio.load('<div></div>');
  return withUsableSelectors(parsed.profile, (sel) => { try { probe(sel); return true; } catch { return false; } });
}

/** Listings already scrolled before reading: a shop's config asks for it once per page (cards or photos that fill in as you scroll). */
const scrolledBeforeRead = new Set<string>();

if (!window.__rmScraperLoaded) {
  window.__rmScraperLoaded = true;
  chrome.runtime.onMessage.addListener((msg: { type?: string; rounds?: number; clicks?: number; waitMs?: number; step?: boolean; profile?: unknown; target?: number }, _sender, sendResponse) => {
    if (msg?.type === 'expand') {
      expandListing({ rounds: msg.rounds ?? 0, clicks: msg.clicks ?? 0, waitMs: msg.waitMs ?? 1500, step: msg.step === true })
        .then(sendResponse, (err: unknown) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
      return true;
    }
    if (msg?.type === 'mark') {
      const m = msg as { url?: string; state?: 'reading' | 'done' | 'clear' };
      mark(m.url ?? '', m.state ?? 'clear');
      return false;
    }
    if (msg?.type === 'reviews-load') {
      // a review page (1.12.0): load more of its reviews here, telling the panel how many are shown so far
      const m = msg as { max?: number; pauseMs?: number };
      loadReviews(m.max ?? 50, m.pauseMs ?? 1500, (shown) => { void chrome.runtime.sendMessage({ type: 'reviews-progress', shown }).catch(() => undefined); })
        .then((reviews) => sendResponse({ reviews }), (err: unknown) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
      return true;
    }
    if (msg?.type === 'page-go') {
      goToPage(Number(msg.target) || 1, msg.waitMs ?? 8000)
        .then(sendResponse, (err: unknown) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
      return true;
    }
    if (msg?.type !== 'extract' && msg?.type !== 'links' && msg?.type !== 'records') return false;
    const job = siteProfile(msg).then(async (profile): Promise<unknown> => {
      const read = () => {
        const html = document.documentElement.outerHTML;
        const $ = cheerio.load(html);
        const fetcher = fetchJsonFetcher(fetch.bind(window));
        return msg.type === 'extract' ? extractProduct(location.href, html, $, document.title, fetcher, profile) : msg.type === 'records' ? extractListingRecords(location.href, html, $, fetcher, profile) : extractListing(location.href, html, $, profile);
      };
      const { render } = siteConfigFor(location.href, profile);
      if (msg.type !== 'records' || !render.readScrollRounds || scrolledBeforeRead.has(location.href)) return read();
      // only a listing that shows its cards already: a product page, or one whose cards are still coming, is not scrolled
      const first = await read() as { records: unknown[] };
      if (first.records.length < 2) return first;
      scrolledBeforeRead.add(location.href);
      // after the page's scripts: before them the cards are there but nothing loads their photos yet (Tata CLiQ)
      if (document.readyState !== 'complete') await new Promise((done) => { addEventListener('load', done, { once: true }); setTimeout(done, 10000); });
      await expandListing({ rounds: render.readScrollRounds, clicks: 0, waitMs: 1500, step: render.readScrollSteps });
      return read();
    });
    job.then(sendResponse, (err: unknown) => sendResponse({ error: err instanceof Error ? err.message : String(err) }));
    return true;
  });

  // A shop built as a single-page app swaps the whole listing without a page load. Patching history.pushState
  // here would be useless (a content script runs in its own world, so the page's own call never reaches it);
  // the panel watches the tab's URL instead. These two events do cross into this world and cost nothing.
  const announce = (): void => { try { void chrome.runtime.sendMessage({ type: 'page-url-changed', url: location.href }); } catch { /* panel closed */ } };
  window.addEventListener('popstate', () => setTimeout(announce, 0));
  window.addEventListener('hashchange', announce);
}
