// Reading a shop page without opening a tab: the page's HTML as the server sends it, run through the same
// parsers the content script uses. No tab means no page scripts, no ads, no pictures — far less memory, and no
// tabs being opened and closed beside the user's own. Pages that only fill themselves with scripts arrive
// nearly empty; the caller then falls back to a background tab.
import * as cheerio from 'cheerio';
import { extractListingRecords, extractProduct, fetchJsonFetcher } from './extract.js';
import { parseProfile, profileKey, withUsableSelectors, type SiteProfile } from '../../src/profile/profile.js';
import type { ExtractedProduct, ExtractedRecords } from './types.js';

/** The rules the user taught for this host ("Teach this site"), if any; selectors the reader cannot run are dropped. */
export async function savedProfile(hostname: string): Promise<SiteProfile | null> {
  const key = profileKey(hostname);
  const raw = ((await chrome.storage.sync.get(key).catch(() => ({}))) as Record<string, unknown>)[key];
  if (!raw) return null;
  const parsed = parseProfile(raw);
  if (!parsed.ok || parsed.profile.host.toLowerCase() !== hostname.toLowerCase()) return null;
  const probe = cheerio.load('<div></div>');
  return withUsableSelectors(parsed.profile, (sel) => { try { probe(sel); return true; } catch { return false; } });
}

/** The page's HTML and final address, or null when it is not an HTML page that loaded fine. */
async function fetchPage(url: string): Promise<{ html: string; url: string } | null> {
  try {
    // the user's own session (cookies) so the shop answers as it does in their tabs
    const res = await fetch(url, { credentials: 'include', redirect: 'follow' });
    if (!res.ok || !/html/i.test(res.headers.get('content-type') ?? '')) return null;
    return { html: await res.text(), url: res.url || url };
  } catch {
    return null;
  }
}

/** A product page read from its HTML; null when the HTML does not hold a real product (then a tab is needed). */
export async function productWithoutTab(url: string): Promise<ExtractedProduct | null> {
  const page = await fetchPage(url);
  if (!page) return null;
  const $ = cheerio.load(page.html);
  const product = await extractProduct(page.url, page.html, $, $('title').first().text(), fetchJsonFetcher(fetch.bind(globalThis)), await savedProfile(new URL(page.url).hostname));
  // with a price: a page a script builds (Tata CLiQ, FirstCry, The Souled Store) sends a shell with the site's title and
  // logo, which a shop's product address pattern still calls a product page
  const real = product.isProductPage && Boolean(product.fields.name) && product.fields.price !== null;
  return real ? product : null;
}

/** A listing page read from its HTML; null when it shows clearly fewer products than expected (a script-built list). */
export async function listingWithoutTab(url: string, expected: number): Promise<ExtractedRecords | null> {
  const page = await fetchPage(url);
  if (!page) return null;
  const $ = cheerio.load(page.html);
  const listing = await extractListingRecords(page.url, page.html, $, fetchJsonFetcher(fetch.bind(globalThis)), await savedProfile(new URL(page.url).hostname));
  const found = Math.max(listing.records.length, listing.productUrls.length);
  return found > 0 && found >= Math.ceil(expected / 2) ? listing : null;
}
