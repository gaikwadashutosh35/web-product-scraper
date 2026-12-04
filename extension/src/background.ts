// Service worker: keeps the scraped list, posts products to the image generator when one is configured, and
// runs collection crawls. All of it lives here (not in the sidebar page) so it uses the extension's host
// permissions and keeps going when the sidebar is closed. State is stored in chrome.storage.local because
// Chrome stops an idle worker and the list should survive a browser restart.
import { ALL_FIELDS, applyFields, bodyFor, bodyFromRecord, recordFor, withCardName } from './record.js';
import { jsonRecords } from './exports.js';
import { pageUrlFor } from '../../src/parse/pagination.js';
import { listingWithoutTab, productWithoutTab } from './pageread.js';
import { siteConfigFor } from './siteConfigs.js';
import { productPauseMs } from './estimate.js';
import { faster, slower, speedFor, type Speed } from './speed.js';
import { changeSummary, dropAlerts, withChange } from './changes.js';
import { stockFromAvailable } from '../../src/parse/stock.js';
import { shopifyVariants } from '../../src/parse/shopify.js';
import { shouldWelcome, uninstallUrl, WELCOME_URL } from './install.js';
import { installId, parseCategories, suggestTags, writeDescriptions } from './aitags.js';
import { moreReviews } from '../../src/parse/reviews.js';
import type { CrawlStart, CrawlState, ExtractedProduct, ExtractedRecords, ImportProductBody, ListStart, PopupMessage, ScrapedItem, SendResult, Watch } from './types.js';

const PAGE_LOAD_TIMEOUT_MS = 60_000;
const MAX_CONSECUTIVE_FAILURES = 3;
const MAX_ITEMS = 2000;

let state: CrawlState = idleState();
let stopRequested = false;
let stopWaiters: Array<() => void> = [];

/** Stop: flips the flag and wakes every wait (page load, settle, pause) so the run ends at once. */
function requestStop(): void {
  stopRequested = true;
  for (const w of stopWaiters) w();
  stopWaiters = [];
}
const untilStop = () => new Promise<void>((resolve) => { if (stopRequested) resolve(); else stopWaiters.push(resolve); });
class StoppedError extends Error { constructor() { super('stopped'); this.name = 'StoppedError'; } }
const throwIfStopped = () => { if (stopRequested) throw new StoppedError(); };

function idleState(): CrawlState {
  return { running: false, startUrl: null, total: 0, done: 0, imported: 0, skipped: 0, failed: [], current: null, pages: 0, message: '', items: [] };
}

const loaded = chrome.storage.local
  .get('state')
  .then(({ state: saved }) => {
    if (saved && typeof saved === 'object') state = { ...idleState(), ...(saved as CrawlState), running: false, current: null };
  })
  .catch((err: unknown) => console.error('scraper: could not load the saved list', err));
// writes are coalesced: at most one every 400 ms (the list can hold hundreds of records)
let persistTimer: ReturnType<typeof setTimeout> | null = null;
function persist(): void {
  if (persistTimer) return;
  persistTimer = setTimeout(() => { persistTimer = null; void chrome.storage.local.set({ state }); }, 400);
}
function persistNow(): void {
  if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  void chrome.storage.local.set({ state });
}

// ---- where the sidebar shows: only on the tab where the icon was clicked -------------------------------------
// The panel is disabled by default and enabled for one tab when the user clicks the extension icon on it; it stays with
// that tab while it moves to other pages, and no other tab gets it (not even another tab of the same shop, nor the
// tabs a run opens). Each tab's panel reads its own tab (sidepanel.html?tab=<id>), never the one that is active.
const PANEL_PATH = 'sidepanel.html';
const panelTabs = new Set<number>();
const tabsLoaded = chrome.storage.session.get('panelTabs').then(({ panelTabs: saved }) => { if (Array.isArray(saved)) for (const t of saved) panelTabs.add(t); }).catch(() => undefined);
const savePanelTabs = () => { void chrome.storage.session.set({ panelTabs: [...panelTabs] }); };
const panelPath = (tabId: number) => `${PANEL_PATH}?tab=${tabId}`;

async function updatePanelForTab(tabId: number): Promise<void> {
  await tabsLoaded;
  const enabled = panelTabs.has(tabId);
  await chrome.sidePanel.setOptions(enabled ? { tabId, path: panelPath(tabId), enabled } : { tabId, enabled }).catch(() => undefined);
}

chrome.tabs.onRemoved.addListener((tabId) => { if (panelTabs.delete(tabId)) savePanelTabs(); });

// the extension icon: enable the panel for this tab and open it. Both calls are made synchronously in the click
// handler: sidePanel.open() is only allowed while the user gesture is live, so nothing may be awaited before it.
chrome.action.onClicked.addListener((tab) => {
  const tabId = tab.id;
  if (tabId === undefined) return;
  void chrome.sidePanel.setOptions({ tabId, path: panelPath(tabId), enabled: true }).catch((err: unknown) => console.error('scraper: setOptions failed', err));
  chrome.sidePanel.open({ tabId }).catch((err: unknown) => console.error('scraper: could not open the panel', err));
  void tabsLoaded.then(() => { panelTabs.add(tabId); savePanelTabs(); });
});

chrome.runtime.onInstalled.addListener((details) => {
  // the icon is handled above (per-tab enable + open), not by the automatic panel behaviour
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  void chrome.sidePanel.setOptions({ path: PANEL_PATH, enabled: false });
  void chrome.tabs.query({}).then((tabs) => { for (const t of tabs) if (t.id) void updatePanelForTab(t.id); });
  // before 0.3 the image generator address defaulted to the local API; keep that for an existing install
  if (details.reason === 'update' && details.previousVersion && details.previousVersion < '0.3.0') {
    void chrome.storage.sync.get('api').then(({ api }) => { if (!api) void chrome.storage.sync.set({ api: 'http://127.0.0.1:3001' }); });
  }
  // welcome page once, uninstall feedback page (set again on every update so existing users get it); see install.ts
  void chrome.management.getSelf().then(({ installType }) => {
    if (installType === 'development') return;
    void chrome.runtime.setUninstallURL(uninstallUrl(chrome.runtime.getManifest().version));
    if (shouldWelcome(details.reason, installType)) void chrome.tabs.create({ url: WELCOME_URL });
  });
});
chrome.runtime.onStartup.addListener(() => { void chrome.sidePanel.setOptions({ path: PANEL_PATH, enabled: false }); });

async function post(api: string, body: ImportProductBody): Promise<SendResult> {
  try {
    const res = await fetch(`${api.replace(/\/+$/, '')}/api/import/product`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const text = await res.text();
    let data: unknown = text;
    try { data = JSON.parse(text); } catch { /* keep text */ }
    return { status: res.status, ok: res.ok, data };
  } catch (err) {
    return { status: 0, ok: false, data: { message: `cannot reach the image generator: ${err instanceof Error ? err.message : String(err)}` } };
  }
}

/** Products the user removed (by URL): never added to the list again until it is cleared. Kept with the list. */
let removed = new Set<string>();
const removedLoaded = chrome.storage.local.get('removed').then(({ removed: saved }) => { if (Array.isArray(saved)) removed = new Set(saved.filter((u) => typeof u === 'string')); }).catch(() => undefined);
const saveRemoved = () => void chrome.storage.local.set({ removed: [...removed] });

/** During a run: the shops the list already held when it started, and how prices moved so far. */
let knownSites: Set<string> | null = null;
let changes = { up: 0, down: 0, new: 0 };
/** This run's price drops, for the price-drop alert of a repeat run. */
let drops: Array<{ name: string; prev: number; price: number }> = [];
/** Set while a repeat run with a price-drop alert is going: notify only for drops of at least this many percent. */
let alertDropPct: number | null = null;

/** Reviews stay on a product only when the run was asked to read them. */
/**
 * Reviews runs (1.12.0): up to `max` reviews of the product, following its site's review pages when the product page
 * shows fewer (Flipkart, Judge.me, WooCommerce), with the run's pause between pages. A products run keeps none.
 */
async function withReviews(r: ScrapedItem, product: ExtractedProduct, max: number | undefined, delayMs: number): Promise<ScrapedItem> {
  if (!max) return { ...r, reviews: undefined };
  const fetchText = (url: string) => fetch(url, { credentials: 'omit' }).then((res) => (res.ok ? res.text() : ''));
  const reviews = (product.reviews ?? []).length >= max ? product.reviews!.slice(0, max)
    : await moreReviews(product.reviewPages ?? null, product.reviews ?? [], max, fetchText, () => pause(delayMs));
  throwIfStopped();
  return { ...r, reviews };
}

function addItem(item: ScrapedItem): void {
  if (removed.has(item.url)) return; // the user removed this product: every run skips it
  // a product scraped again replaces its earlier row, marked with how its price moved
  const old = state.items.find((i) => i.url === item.url);
  const read = old?.edits || old?.hidden || old?.collection || old?.site || old?.ai || old?.aiDescription ? { ...item, ...old.edits, edits: old.edits, hidden: old.hidden, site: old.site, ai: old.ai, aiDescription: old.aiDescription, collection: old.edits?.collection ?? old.collection ?? null } : item;
  // read again without "Read reviews": the reviews read before stay
  const kept = !read.reviews && old?.reviews ? { ...read, reviews: old.reviews } : read;
  const marked = withChange(kept, old, Boolean(knownSites?.has(item.sourceWebsite)));
  if (knownSites && (marked.change === 'up' || marked.change === 'down' || marked.change === 'new')) changes[marked.change]++;
  if (knownSites && marked.change === 'down' && marked.prevPrice && marked.price !== null) drops.push({ name: marked.name ?? marked.url, prev: marked.prevPrice, price: marked.price });
  state.items = [marked, ...state.items.filter((i) => i.url !== item.url)].slice(0, MAX_ITEMS);
  persist();
}

/**
 * Keep the record in the list and, when an image generator address is set, send it there and note the outcome.
 * Without an address the record is only collected (public use: view and download from the sidebar).
 */
let apiDownUntil = 0; // after "cannot reach", skip the generator for a minute instead of failing every product

async function collect(api: string, record: ScrapedItem, body: ImportProductBody): Promise<SendResult> {
  if (!api.trim() || record.images.length === 0) {
    addItem({ ...record, status: 'collected', code: null, error: null });
    return { ok: true, status: 0, data: { collected: true } };
  }
  const res = Date.now() < apiDownUntil ? { status: 0, ok: false, data: { message: 'cannot reach the image generator' } } : await post(api, body);
  if (res.status === 0) {
    // the generator is a local, optional tool: when it is off, keep the product in the list and carry on
    apiDownUntil = Date.now() + 60_000;
    addItem({ ...record, status: 'collected', code: null, error: 'image generator not reachable; kept in the list only' });
    return { ok: true, status: 0, data: { collected: true, unreachable: true } };
  }
  const d = res.ok ? res.data : null;
  addItem({
    ...record,
    code: d?.product?.code ?? null,
    status: !res.ok ? 'failed' : d?.imported ? 'imported' : 'skipped',
    error: res.ok ? (d?.imported ? null : d?.message ?? null) : (res.data?.message ?? res.data?.error ?? `HTTP ${res.status}`),
  });
  return res;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** Sleep that ends early when Stop is pressed. */
const pause = (delayMs: number) => Promise.race([sleep(delayMs + Math.random() * delayMs * 0.5), untilStop()]);

/** The tabs of a run are collected in one collapsed tab group so they stay out of the way. */
interface TabGroupRef { id?: number; pending?: Promise<void> }

/** Open `url` in a background tab (in the run's group), wait for it to load, run the content script, ask it `type`, close the tab. */
async function inTab<T>(url: string, type: 'extract' | 'links' | 'records', loadWaitMs: number, group: TabGroupRef, expand?: { rounds: number; clicks: number }): Promise<T> {
  return withTab(url, loadWaitMs, group, async (ask) => {
    // an infinite-scroll / "load more" listing shows only its first rows until the page is grown
    if (expand && (expand.rounds > 0 || expand.clicks > 0)) {
      try { await ask({ type: 'expand', rounds: expand.rounds, clicks: expand.clicks, waitMs: Math.max(1000, loadWaitMs) }); } catch { /* the page is read as it is */ }
      throwIfStopped();
    }
    return ask<T>({ type });
  });
}

type AskTab = <R>(msg: Record<string, unknown>) => Promise<R>;

/**
 * Open `url` in a background tab of the run's group, wait for it to load and settle, inject the content script,
 * and hand `use` a function to message it (as many times as needed). The tab is closed afterwards, whatever happens.
 */
async function withTab<T>(url: string, loadWaitMs: number, group: TabGroupRef, use: (ask: AskTab) => Promise<T>, opts: { visible?: boolean } = {}): Promise<T> {
  // a page that must stay visible (pressing a shop's own page buttons: Myntra only redraws a page that is being looked at)
  // opens in a small window of its own, on top of the user's; a hidden tab in the collapsed group is enough for reading
  const from = opts.visible ? await chrome.windows.getLastFocused().catch(() => null) : null;
  const small = { url, type: 'popup' as const, focused: true, width: 520, height: 760 };
  // near the right edge of the user's window; where Chrome refuses that position (another screen), wherever it puts it
  const win = opts.visible
    ? await chrome.windows.create({ ...small, ...(from?.left !== undefined && from.width ? { left: Math.max(0, from.left + from.width - 560), top: (from.top ?? 0) + 80 } : {}) }).catch(() => chrome.windows.create(small))
    : null;
  const tab = win ? win.tabs![0]! : await chrome.tabs.create({ url, active: false });
  const tabId = tab.id!;
  try {
    if (!win) try {
      // the first tab creates the group; parallel workers wait for it instead of each making their own
      if (group.pending === undefined) {
        group.pending = chrome.tabs.group({ tabIds: [tabId] }).then(async (g) => { group.id = g; await chrome.tabGroups.update(g, { title: 'Scraping', color: 'blue', collapsed: true }); });
        await group.pending;
      } else {
        await group.pending;
        if (group.id !== undefined) await chrome.tabs.group({ tabIds: [tabId], groupId: group.id });
      }
    } catch { /* grouping is cosmetic */ }
    const loaded = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpdated); reject(new Error('page did not finish loading in 60 s')); }, PAGE_LOAD_TIMEOUT_MS);
      function onUpdated(id: number, info: { status?: string }): void {
        if (id !== tabId || info.status !== 'complete') return;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
      chrome.tabs.onUpdated.addListener(onUpdated);
      // the page may already be complete by the time the listener is attached
      chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete') onUpdated(tabId, { status: 'complete' }); }).catch(() => undefined);
    });
    // Stop interrupts the load and the settle wait; the tab is closed by the finally
    await Promise.race([loaded, untilStop()]);
    throwIfStopped();
    await Promise.race([sleep(loadWaitMs), untilStop()]);
    throwIfStopped();
    const ask: AskTab = async <R>(msg: Record<string, unknown>): Promise<R> => {
      // injected again before each message: the content script guards against running twice
      await chrome.scripting.executeScript({ target: { tabId }, files: ['dist/content.js'] });
      const result = (await chrome.tabs.sendMessage(tabId, msg)) as R | { error: string };
      if (result && typeof result === 'object' && 'error' in result) throw new Error((result as { error: string }).error);
      return result as R;
    };
    return await use(ask);
  } finally {
    if (win?.id !== undefined) {
      await chrome.windows.remove(win.id).catch(() => undefined);
      if (from?.id !== undefined) await chrome.windows.update(from.id, { focused: true }).catch(() => undefined);
    }
    await chrome.tabs.remove(tabId).catch(() => undefined);
  }
}

const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim() : null);
/** HTML description to text (no parser in the worker): paragraph breaks kept, tags dropped, common entities decoded. */
function stripTags(html: unknown): string | null {
  if (typeof html !== 'string' || !html.trim()) return null;
  const text = html
    .replace(/<\s*(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
  return text || null;
}

/**
 * Fast path for Shopify: `/products/<handle>.js` has the title, description, variants (SKU, price in cents),
 * every image and the media list with videos. One small request instead of a tab. Null when unavailable.
 */
async function fetchShopifyProduct(url: string, listing: ScrapedItem | null): Promise<ScrapedItem | null> {
  const handle = new URL(url).pathname.match(/\/products\/([^/?#]+)/)?.[1];
  if (!handle) return null;
  try {
    const res = await fetch(new URL(`/products/${handle}.js`, url).toString(), { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const p = (await res.json()) as Record<string, any>;
    const variants: Array<Record<string, any>> = Array.isArray(p.variants) ? p.variants : [];
    const prices = variants.map((v) => Number(v.price)).filter((n) => Number.isFinite(n));
    // the .js endpoint gives paise / cents; compare_at_price is the struck-out list price
    const compareAt = variants.map((v) => Number(v.compare_at_price)).filter((n) => Number.isFinite(n) && n > 0);
    const price = prices.length ? Math.min(...prices) / 100 : listing?.price ?? null;
    const mrp = compareAt.length && price !== null && Math.max(...compareAt) / 100 > price ? Math.max(...compareAt) / 100 : listing?.mrp ?? null;
    const images = (Array.isArray(p.images) ? p.images : []).filter((u: unknown): u is string => typeof u === 'string').map((u: string) => (u.startsWith('//') ? `https:${u}` : u));
    const videos: string[] = [];
    for (const m of (Array.isArray(p.media) ? p.media : []) as Array<Record<string, any>>) {
      if (m.media_type === 'video') {
        const sources: Array<{ url?: string; format?: string; height?: number }> = Array.isArray(m.sources) ? m.sources : [];
        const best = sources.filter((s) => s.format === 'mp4').sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0] ?? sources[0];
        if (best?.url) videos.push(best.url);
      } else if (m.media_type === 'external_video' && typeof m.external_id === 'string') {
        videos.push(m.host === 'vimeo' ? `https://vimeo.com/${m.external_id}` : `https://www.youtube.com/watch?v=${m.external_id}`);
      }
    }
    return {
      at: Date.now(), url, sourceWebsite: new URL(url).hostname, platform: 'shopify',
      name: clean(p.title) ?? listing?.name ?? null,
      sku: clean(variants.find((v) => v.sku)?.sku) ?? listing?.sku ?? null,
      externalId: p.id !== undefined && p.id !== null ? String(p.id) : listing?.externalId ?? null,
      price,
      mrp,
      currency: listing?.currency ?? null,
      category: clean(p.type) ?? listing?.category ?? null,
      brand: clean(p.vendor) ?? listing?.brand ?? null,
      stock: stockFromAvailable(typeof p.available === 'boolean' ? [p.available] : variants.map((v) => v.available)) ?? listing?.stock ?? null,
      // the .js endpoint gives prices in paise / cents
      variants: shopifyVariants(p, true),
      description: stripTags(p.description) ?? listing?.description ?? null,
      images: images.length ? images : listing?.images ?? [],
      videos, detail: true, code: null, status: 'collected', error: null,
    };
  } catch {
    return null;
  }
}

/** Keep one record (listing or page) with the ticked fields; sends it on when an address is set. */
async function keep(start: Pick<CrawlStart, 'fields' | 'api'>, record: ScrapedItem, body: ImportProductBody): Promise<void> {
  const trimmed = applyFields(record, start.fields);
  const res = await collect(start.api, trimmed, body);
  if (!res.ok) throw new Error(res.data?.message ?? res.data?.error ?? `HTTP ${res.status}`);
  if (res.data?.imported || res.data?.collected) state.imported++; else state.skipped++;
  await toWebhook(trimmed.url, start.fields);
}

// ---- webhook: each kept product, as JSON, to an address the user entered in Settings ------------------------
const webhook = { sent: 0, failed: 0 };

/** POST the product's row (as it is now in the list, with its change mark) to the user's webhook, if one is set. A failure never stops the run. */
async function toWebhook(url: string, fields: CrawlStart['fields']): Promise<void> {
  const { webhook: hook } = await chrome.storage.sync.get('webhook').catch(() => ({ webhook: '' }));
  if (typeof hook !== 'string' || !/^https?:\/\//.test(hook)) return;
  const item = state.items.find((i) => i.url === url);
  if (!item) return;
  try {
    const res = await fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(jsonRecords([item], fields)[0]) });
    if (res.ok) webhook.sent++; else webhook.failed++;
  } catch { webhook.failed++; }
}

function noteFailure(url: string, error: string): void {
  state.failed.push({ url, error });
  if (!state.items[0] || state.items[0].url !== url) {
    const failedItem: ScrapedItem = { at: Date.now(), url, sourceWebsite: new URL(url).hostname, platform: '', name: null, sku: null, externalId: null, price: null, mrp: null, currency: null, category: null, brand: null, description: null, images: [], videos: [], detail: false, code: null, status: 'failed', error };
    addItem(failedItem);
  }
}

interface Job { url: string; listing: ScrapedItem | null }
/** Pages read from their HTML vs in a background tab (shown in the result, so a slow, tab-heavy shop is visible). */
interface TabCount { withoutTab: number; inTabs: number }

/** Reset the run state; returns the URLs already in the list (for "skip products already in the list"). */
function beginRun(startUrl: string | null, pages: number): Set<string> {
  state = { ...idleState(), items: state.items, running: true, startUrl, total: 0, pages, message: 'running' };
  stopRequested = false;
  stopWaiters = [];
  knownSites = new Set(state.items.filter((i) => i.status !== 'failed').map((i) => i.sourceWebsite));
  changes = { up: 0, down: 0, new: 0 };
  drops = [];
  webhook.sent = 0; webhook.failed = 0;
  // an open panel follows every run, also those it did not start (repeating runs); no panel open is fine
  chrome.runtime.sendMessage({ type: 'run-started' }).catch(() => undefined);
  return new Set(state.items.filter((i) => i.status !== 'failed').map((i) => i.url));
}

/** The end of the run's message: price moves, webhook, how pages were read, what was skipped. */
function endMessage(count: TabCount, skippedExisting: number): void {
  const moved = changeSummary(changes);
  if (moved) state.message += ` · ${moved}`;
  if (webhook.sent || webhook.failed) state.message += ` · webhook: ${webhook.sent} sent${webhook.failed ? `, ${webhook.failed} failed` : ''}`;
  if (count.withoutTab || count.inTabs) state.message += ` · ${count.withoutTab} page${count.withoutTab === 1 ? '' : 's'} read without a tab${count.inTabs ? `, ${count.inTabs} in a background tab` : ''}`;
  if (skippedExisting) { state.skipped += skippedExisting; state.message += ` · ${skippedExisting} already in the list or removed by you, skipped`; }
}

function endRun(): void {
  knownSites = null;
  state.running = false;
  state.current = null;
  persistNow();
  void autoTag();
  void autoDescribe();
  const pct = alertDropPct;
  alertDropPct = null;
  try {
    const icon = chrome.runtime.getURL('icons/icon128.png');
    if (pct === null) {
      chrome.notifications.create({ type: 'basic', iconUrl: icon, title: `Scraping ${state.message.split(' · ')[0]}`, message: `${state.done} product(s) · added ${state.imported} · skipped ${state.skipped} · failed ${state.failed.length}${changeSummary(changes) ? ` · ${changeSummary(changes)}` : ''}` });
      return;
    }
    // a repeat run with a price-drop alert: only the drops that are big enough, biggest first
    const big = dropAlerts(drops, pct);
    if (big.length) chrome.notifications.create({ type: 'basic', iconUrl: icon, title: `Price drop: ${big.length} product${big.length === 1 ? '' : 's'} ${pct}% or more cheaper`, message: big.slice(0, 3).map((d) => `${d.name.slice(0, 40)}: ${d.prev} → ${d.price} (−${d.pct}%)`).join('\n') + (big.length > 3 ? `\n+ ${big.length - 3} more in the list` : '') });
  } catch { /* notifications are a nicety */ }
}

/**
 * AI tags (1.11.0): when a run ends with "Add AI tags" ticked in step 2, tag the products of the list that have no
 * tags yet (repeat runs included, panel open or not). Only after the user agreed once: before that, the open panel
 * asks and tags them itself. An open panel is told how it went ('ai-note').
 */
/** The run ending was a Reviews run (1.12.0): AI tags are for products, so it adds none. */
let reviewsRun = false;
async function autoTag(): Promise<void> {
  if (reviewsRun) return;
  const { aiOn, aiCategories } = await chrome.storage.sync.get(['aiOn', 'aiCategories']);
  const { aiConsent } = await chrome.storage.local.get('aiConsent');
  if (aiOn !== true || aiConsent !== true) return;
  const todo = state.items.filter((it) => !it.ai && it.name && it.status !== 'failed');
  if (!todo.length) return;
  const tell = (text: string, done: boolean) => chrome.runtime.sendMessage({ type: 'ai-note', text, done }).catch(() => undefined);
  const run = await suggestTags(todo, await installId(), parseCategories(typeof aiCategories === 'string' ? aiCategories : ''),
    (d, t) => { if (d < t) void tell(`Adding AI tags: ${d} of ${t}…`, false); });
  if (run.results.length) {
    const byUrl = new Map(run.results.map((r) => [r.url, r.ai]));
    state.items = state.items.map((x) => (byUrl.has(x.url) ? { ...x, ai: byUrl.get(x.url)! } : x));
    persistNow();
  }
  const left = run.remaining !== null ? ` ${run.remaining} left today.` : '';
  void tell(run.error ? `${run.results.length ? `AI tags added to ${run.results.length} of ${todo.length} products. ` : ''}${run.error}`
    : `AI tags added to ${run.results.length} product${run.results.length === 1 ? '' : 's'}.${left}`, true);
}

/** AI descriptions (1.14.0): the same as autoTag, for "Write AI descriptions" ('aid-note' tells the panel). */
async function autoDescribe(): Promise<void> {
  if (reviewsRun) return;
  const { aidOn } = await chrome.storage.sync.get('aidOn');
  const { aidConsent } = await chrome.storage.local.get('aidConsent');
  if (aidOn !== true || aidConsent !== true) return;
  const todo = state.items.filter((it) => !it.aiDescription && it.name && it.status !== 'failed');
  if (!todo.length) return;
  const tell = (text: string, done: boolean) => chrome.runtime.sendMessage({ type: 'aid-note', text, done }).catch(() => undefined);
  const run = await writeDescriptions(todo, await installId(), (d, t) => { if (d < t) void tell(`Writing AI descriptions: ${d} of ${t}…`, false); });
  if (run.results.length) {
    const byUrl = new Map(run.results.map((r) => [r.url, r.description]));
    state.items = state.items.map((x) => (byUrl.has(x.url) ? { ...x, aiDescription: byUrl.get(x.url)! } : x));
    persistNow();
  }
  const left = run.remaining !== null ? ` ${run.remaining} left today.` : '';
  void tell(run.error ? `${run.results.length ? `AI descriptions written for ${run.results.length} of ${todo.length} products. ` : ''}${run.error}`
    : `AI descriptions written for ${run.results.length} product${run.results.length === 1 ? '' : 's'}.${left}`, true);
}

/** A product page: its HTML first; a tab only when the shop builds the product with scripts. */
async function readProduct(url: string, loadWaitMs: number, group: TabGroupRef, count: TabCount, via?: { tab: boolean }): Promise<ExtractedProduct> {
  const quick = await productWithoutTab(url);
  throwIfStopped();
  if (via) via.tab = !quick; // read without a tab: the pause after it can be shorter
  if (quick) { count.withoutTab++; return quick; }
  count.inTabs++;
  return inTab<ExtractedProduct>(url, 'extract', loadWaitMs, group);
}

async function runCrawl(start: CrawlStart): Promise<void> {
  const existing = beginRun(start.startUrl, 1);
  reviewsRun = Boolean(start.reviews);
  const jobs: Job[] = [];
  const seen = new Set<string>();
  let skippedExisting = 0;
  // a product range ("products 201 to 300") counts positions in the listing's own order, page by page
  const perPage = start.perPage ?? 0;
  const ranged = Boolean(start.productFrom && start.productTo && perPage > 0);
  let pastRange = false;
  const addJobs = (records: ScrapedItem[], productUrls: string[], pageN: number): void => {
    const entries: Job[] = start.follow ? productUrls.map((u) => ({ url: u, listing: records.find((r) => r.url === u) ?? null })) : records.map((r) => ({ url: r.url, listing: r }));
    for (const [k, j] of entries.entries()) {
      if (ranged) {
        const pos = (pageN - 1) * perPage + k + 1;
        if (pos < start.productFrom!) continue;
        if (pos > start.productTo!) { pastRange = true; break; }
      }
      if (seen.has(j.url)) continue;
      seen.add(j.url);
      if ((start.skipExisting && existing.has(j.url)) || removed.has(j.url)) { skippedExisting++; continue; }
      jobs.push(j);
    }
    state.total = Math.min(jobs.length, start.maxProducts);
  };
  const pag = start.pagination ?? { mode: start.nextPages.length ? 'next-link' : 'none', current: 1, total: null, template: null };
  const pageFrom = Math.max(1, start.pageFrom ?? pag.current);
  const pageTo = Math.max(pageFrom, start.pageTo ?? pageFrom + Math.max(0, start.maxPages - 1));
  // the page open in the user's tab was already read by the panel: its products count only when it is in the range
  const here = pag.current;
  /** The last listing page whose products were taken: a "Continue" run starts there (its unused products are new). */
  let lastPage = 0;
  if (here >= pageFrom && here <= pageTo) { addJobs(start.records, start.productUrls, here); lastPage = here; }
  else state.pages = 0;
  const seenListings = new Set([start.startUrl]);
  const nextPages = start.nextPages.filter((u) => !seenListings.has(u));
  const group: TabGroupRef = {};
  const count: TabCount = { withoutTab: 0, inTabs: 0 };
  /** The card of the product on the user's shop page: "Reading…", then a tick; 'clear' at the end (1.10.2). */
  const mark = (url: string, how: 'reading' | 'done' | 'clear'): void => {
    if (start.tabId !== undefined) chrome.tabs.sendMessage(start.tabId, { type: 'mark', url, state: how }).catch(() => undefined);
  };
  // auto speed: this website's remembered speed (or fast), one step slower after each failure, remembered at the end
  const host = new URL(start.startUrl).hostname;
  const speeds = start.autoSpeed ? (await chrome.storage.local.get('speeds').catch(() => ({} as Record<string, unknown>))).speeds : undefined;
  const speed: Speed = start.autoSpeed ? speedFor(speeds, host) : { concurrency: start.concurrency, delayMs: start.delayMs };
  let pushedBack = false;
  if (start.autoSpeed) start = { ...start, delayMs: speed.delayMs };
  /** A listing page: from its HTML when no scrolling / "Load more" is needed and it holds the products, else in a tab. */
  const readListing = async (pageUrl: string, expand: { rounds: number; clicks: number }): Promise<ExtractedRecords> => {
    if (!expand.rounds && !expand.clicks) {
      const quick = await listingWithoutTab(pageUrl, Math.max(start.records.length, start.productUrls.length));
      throwIfStopped();
      if (quick) { count.withoutTab++; return quick; }
    }
    count.inTabs++;
    return inTab<ExtractedRecords>(pageUrl, 'records', start.loadWaitMs, group, expand);
  };
  /** Product addresses of the listing pages read so far (the page open in the tab first), to see a page address repeat them. */
  const listed = new Set(start.productUrls.length ? start.productUrls : start.records.map((r) => r.url));
  let addressesIgnored = false;
  try {
    // 1. the listing pages of the chosen range
    const expand = { rounds: start.scrollRounds, clicks: start.loadMoreClicks };
    const full = (): boolean => stopRequested || jobs.length >= start.maxProducts || pastRange;
    /** The shop's own buttons: one tab, pressing its page number (or "Next") until the last page of the range. */
    const byButtons = async (): Promise<void> => {
      try {
        await withTab(start.startUrl, start.loadWaitMs, group, async (ask) => {
          let n = here;
          while (n < pageTo && !full()) {
            const target = n < pageFrom - 1 ? pageFrom : n + 1;
            state.current = `page ${target} (pressing the shop's page buttons)`;
            persist();
            const moved = await ask<{ ok: boolean; page: number | null; how: string }>({ type: 'page-go', target, waitMs: Math.max(3000, start.loadWaitMs + 3000) });
            if (!moved.ok) { state.failed.push({ url: `${start.startUrl} (page ${target})`, error: moved.how }); break; }
            n = moved.page ?? (moved.how === 'next' ? n + 1 : target);
            throwIfStopped();
            if (n >= pageFrom) {
              if (expand.rounds || expand.clicks) { try { await ask({ type: 'expand', ...expand, waitMs: Math.max(1000, start.loadWaitMs) }); } catch { /* read as it is */ } }
              const listing = await ask<ExtractedRecords>({ type: 'records' });
              state.pages++;
              addJobs(listing.records, listing.productUrls, n);
              lastPage = n;
            }
            persist();
            await pause(start.delayMs);
          }
        }, { visible: true });
      } catch (err) {
        if (!(err instanceof StoppedError)) state.failed.push({ url: start.startUrl, error: err instanceof Error ? err.message : String(err) });
      }
    };
    if (pag.mode === 'url' && pag.template) {
      // by address: every page of the range directly, in order
      for (let n = pageFrom; n <= pageTo && !full(); n++) {
        if (n === here) continue;
        const pageUrl = pageUrlFor(pag.template, n);
        state.current = `page ${n}: ${pageUrl}`;
        persist();
        try {
          const listing = await readListing(pageUrl, expand);
          state.pages++;
          // a page with no products is past the end of the listing (the shop did not say how many pages it has)
          if (!listing.productUrls.length && !listing.records.length) {
            // empty although the shop says it has more pages: its addresses do not give the products, its buttons may
            if (pag.total && n <= pag.total) { addressesIgnored = true; break; }
            state.message = `page ${n} has no products: the listing ends at page ${n - 1}`;
            break;
          }
          // a page address that shows mostly products already seen: the shop shows page 1 at every address (Myntra; a few
          // sponsored products change on each load, so "mostly", not "only"); a real next page shares almost none
          const urls = listing.productUrls.length ? listing.productUrls : listing.records.map((r) => r.url);
          if (urls.filter((u) => listed.has(u)).length * 2 >= urls.length) { addressesIgnored = true; break; }
          for (const u of urls) listed.add(u);
          addJobs(listing.records, listing.productUrls, n);
          lastPage = n;
        } catch (err) {
          if (err instanceof StoppedError) break;
          state.failed.push({ url: pageUrl, error: err instanceof Error ? err.message : String(err) });
        }
        persist();
        await pause(start.delayMs);
      }
      // the addresses gave nothing new: turn the pages with the shop's own Next / page buttons instead
      if (addressesIgnored) await byButtons();
    } else if (pag.mode === 'click') {
      await byButtons();
    } else {
      // next links: one page after the other; pages before the range are opened only to find the next link
      let n = here;
      while (!full() && n < pageTo && nextPages.length) {
        const next = nextPages.shift()!;
        seenListings.add(next);
        n++;
        state.current = `page ${n}: ${next}`;
        persist();
        try {
          const listing = await readListing(next, expand);
          if (n >= pageFrom) { state.pages++; addJobs(listing.records, listing.productUrls, n); lastPage = n; }
          for (const u of listing.nextPages) if (!seenListings.has(u) && !nextPages.includes(u)) nextPages.push(u);
        } catch (err) {
          if (err instanceof StoppedError) break;
          state.failed.push({ url: next, error: err instanceof Error ? err.message : String(err) });
        }
        persist();
        await pause(start.delayMs);
      }
    }
    // 2. the products, `concurrency` at a time
    const hitLimit = jobs.length >= start.maxProducts;
    const queue = jobs.slice(0, start.maxProducts);
    state.total = queue.length;
    persist();
    let consecutiveFailures = 0;
    // worker i stops once auto speed has gone below i + 1 pages at a time
    const worker = async (_: unknown, i: number): Promise<void> => {
      while (!stopRequested && i < speed.concurrency) {
        const job = queue.shift();
        if (!job) return;
        state.current = job.url;
        const via = { tab: true };
        try {
          let record: ScrapedItem;
          let body: ImportProductBody;
          if (!start.follow) {
            record = job.listing!;
            body = bodyFromRecord(record);
          } else {
            mark(job.url, 'reading');
            // a shop whose feeds do not have the prices it shows (Mamaearth's discount app) is read from its pages
            // a Reviews run reads the page itself: the feed has no reviews
            const fast = !start.reviews && start.platform === 'shopify' && siteConfigFor(job.url).site.shopify.useStoreFeeds ? await fetchShopifyProduct(job.url, job.listing) : null;
            throwIfStopped();
            if (fast) {
              record = fast;
              body = bodyFromRecord(record);
            } else {
              const product = await readProduct(job.url, start.loadWaitMs, group, count, via);
              if (!product.fields.name && product.images.length === 0) throw new Error('no product found on the page');
              record = await withReviews(withCardName(recordFor(product), job.listing), product, start.reviews, speed.delayMs);
              body = bodyFor(record, product.images);
            }
          }
          await keep(start, record, body);
          if (start.follow) mark(job.url, 'done');
          consecutiveFailures = 0;
        } catch (err) {
          if (err instanceof StoppedError) return;
          noteFailure(job.url, err instanceof Error ? err.message : String(err));
          if (start.autoSpeed) { Object.assign(speed, slower(speed)); pushedBack = true; }
          if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            state.message = `stopped after ${MAX_CONSECUTIVE_FAILURES} failures in a row (is the site blocking, or the image generator down?)`;
            requestStop();
            return;
          }
        }
        state.done++;
        persist();
        // tabs need the pause between page loads, a page read without a tab half of it; feed requests and listing records none
        if (start.follow && start.platform !== 'shopify' && queue.length) await pause(productPauseMs(speed.delayMs, via.tab));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(10, Math.floor(speed.concurrency) || 1)) }, worker));
    if (start.follow) setTimeout(() => mark('', 'clear'), 1500); // the last tick stays a moment
    if (state.message === 'running' || state.message === 'stopping…') state.message = stopRequested ? 'stopped' : 'finished';
    if (ranged && state.message === 'finished') {
      state.message = `finished products ${start.productFrom}–${start.productTo}`;
      state.range = { from: start.productFrom!, to: start.productTo!, startUrl: start.startUrl };
    } else if (hitLimit && state.message === 'finished') {
      state.message = `reached your limit of ${start.maxProducts} new products`;
      state.limit = { max: start.maxProducts, lastPage: lastPage || pageFrom, pageTo, startUrl: start.startUrl };
    }
    endMessage(count, skippedExisting);
    if (start.autoSpeed && start.follow) {
      state.message += ` · auto speed: ${speed.concurrency} at a time, ${speed.delayMs / 1000} s pause`;
      const next = pushedBack ? speed : faster(speed);
      await chrome.storage.local.set({ speeds: { ...(speeds && typeof speeds === 'object' ? speeds : {}), [host]: next } }).catch(() => undefined);
    }
    if (addressesIgnored) state.message += " · the shop's page addresses did not give the next products, so its Next button was used";
  } finally {
    endRun();
  }
}

/** A pasted link: a product page, or a category whose products are taken. HTML first, one tab when needed. */
async function readLink(url: string, loadWaitMs: number, group: TabGroupRef, count: TabCount): Promise<{ product: ExtractedProduct } | { listing: ExtractedRecords }> {
  const product = await productWithoutTab(url);
  throwIfStopped();
  if (product) { count.withoutTab++; return { product }; }
  const listing = await listingWithoutTab(url, 3);
  throwIfStopped();
  if (listing) { count.withoutTab++; return { listing }; }
  count.inTabs++;
  return withTab(url, loadWaitMs, group, async (ask) => {
    const p = await ask<ExtractedProduct>({ type: 'extract' });
    if (p.isProductPage && p.fields.name) return { product: p };
    const l = await ask<ExtractedRecords>({ type: 'records' });
    if (!l.productUrls.length && !l.records.length) throw new Error('no product or product list found on this page');
    return { listing: l };
  });
}

/** A run over pasted links, possibly on several shops: products are kept, categories add their products to the queue. */
async function runList(start: ListStart): Promise<void> {
  const existing = beginRun(null, 0);
  reviewsRun = Boolean(start.reviews);
  const group: TabGroupRef = {};
  const count: TabCount = { withoutTab: 0, inTabs: 0 };
  type ListJob = Job & { link?: boolean };
  const queue: ListJob[] = [];
  const seen = new Set<string>();
  let skippedExisting = 0;
  let products = 0; // products queued or kept, for "stop after N products"
  let hitLimit = false;
  const add = (j: ListJob): void => {
    if (seen.has(j.url)) return;
    seen.add(j.url);
    if ((start.skipExisting && existing.has(j.url)) || removed.has(j.url)) { skippedExisting++; return; }
    if (!j.link) { if (products >= start.maxProducts) { hitLimit = true; return; } products++; }
    queue.push(j);
    state.total++;
  };
  const addListing = (l: ExtractedRecords): void => {
    // the cards, unless product pages were asked for (or the listing only has links)
    if (start.follow || !l.records.length) for (const u of l.productUrls) add({ url: u, listing: l.records.find((r) => r.url === u) ?? null });
    else for (const r of l.records) add({ url: r.url, listing: r });
  };
  for (const u of start.urls) add({ url: u, listing: null, link: true });
  let busy = 0;
  let consecutiveFailures = 0;
  try {
    const worker = async (): Promise<void> => {
      while (!stopRequested) {
        const job = queue.shift();
        // a category being read by another worker may still add products
        if (!job) { if (!busy) return; await Promise.race([sleep(200), untilStop()]); continue; }
        busy++;
        state.current = job.url;
        let read = true; // a page was loaded, so the pause between page loads applies
        const via = { tab: true };
        try {
          let product: ExtractedProduct | null = null;
          let record: ScrapedItem | null = null;
          if (job.link) {
            const found = await readLink(job.url, start.loadWaitMs, group, count);
            if ('listing' in found) { state.total--; state.pages++; addListing(found.listing); }
            else if (products >= start.maxProducts) { state.total--; hitLimit = true; }
            else { products++; product = found.product; }
          } else if (job.listing && !start.follow) { record = job.listing; read = false; }
          else product = await readProduct(job.url, start.loadWaitMs, group, count, via);
          if (product) {
            if (!product.fields.name && product.images.length === 0) throw new Error('no product found on the page');
            record = await withReviews(withCardName(recordFor(product), job.listing), product, start.reviews, start.delayMs);
            await keep(start, record, bodyFor(record, product.images));
          } else if (record) await keep(start, record, bodyFromRecord(record));
          if (record) state.done++;
          consecutiveFailures = 0;
        } catch (err) {
          if (err instanceof StoppedError) return;
          noteFailure(job.url, err instanceof Error ? err.message : String(err));
          state.done++;
          if (++consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
            state.message = `stopped after ${MAX_CONSECUTIVE_FAILURES} failures in a row (is the site blocking, or the image generator down?)`;
            requestStop();
            return;
          }
        } finally {
          busy--;
        }
        persist();
        if (read && queue.length) await pause(productPauseMs(start.delayMs, via.tab));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(10, Math.floor(start.concurrency) || 1)) }, worker));
    if (state.message === 'running' || state.message === 'stopping…') state.message = stopRequested ? 'stopped' : 'finished';
    if (hitLimit && state.message === 'finished') state.message = `reached your limit of ${start.maxProducts} new products`;
    state.message += ` · ${start.urls.length} link${start.urls.length === 1 ? '' : 's'}`;
    endMessage(count, skippedExisting);
  } finally {
    endRun();
  }
}

// ---- watches: up to 10 collection runs saved and run again every day or week while Chrome is open ------------
// Each watch has its own alarm "repeat-run:<id>". One due while another run is going waits ("repeat-retry:<id>").
const ALARM = 'repeat-run:';
const RETRY = 'repeat-retry:';
const MAX_WATCHES = 10;
type SavedWatch = Omit<Watch, 'next'>;
/** A watch's run is starting (its first page is being read, before the run itself marks the state running). */
let repeating = false;

async function savedWatches(): Promise<SavedWatch[]> {
  const { watches, schedule } = await chrome.storage.local.get(['watches', 'schedule']);
  if (Array.isArray(watches)) return watches as SavedWatch[];
  // 1.6 betas kept one repeat under "schedule" with the alarm "repeat-run": carry it over
  if (schedule && typeof schedule === 'object') {
    const one: SavedWatch = { id: 'w1', ...(schedule as Omit<SavedWatch, 'id'>) };
    await chrome.alarms.clear('repeat-run');
    await chrome.storage.local.set({ watches: [one] });
    await chrome.storage.local.remove('schedule');
    await armWatch(one);
    return [one];
  }
  return [];
}

async function armWatch(w: SavedWatch): Promise<void> {
  const minutes = w.every === 'day' ? 24 * 60 : 7 * 24 * 60;
  await chrome.alarms.create(ALARM + w.id, { delayInMinutes: minutes, periodInMinutes: minutes });
}

/** Every watch with the time of its next run, in the order they were made. */
async function getWatches(): Promise<Watch[]> {
  const list = await savedWatches();
  return Promise.all(list.map(async (w) => ({ ...w, next: (await chrome.alarms.get(ALARM + w.id))?.scheduledTime ?? null })));
}

/** Add a watch, or update the one already watching this listing page. Refused past MAX_WATCHES. */
async function setWatch(start: CrawlStart, every: 'day' | 'week', dropPct: number | null): Promise<{ ok: boolean; message?: string; watches: Watch[] }> {
  const list = await savedWatches();
  const same = list.find((w) => w.start.startUrl === start.startUrl);
  if (!same && list.length >= MAX_WATCHES) return { ok: false, message: `you already have ${MAX_WATCHES} repeating runs; turn one off first`, watches: await getWatches() };
  const w: SavedWatch = { id: same?.id ?? `w${Date.now().toString(36)}`, start, every, dropPct };
  await chrome.storage.local.set({ watches: same ? list.map((x) => (x.id === w.id ? w : x)) : [...list, w] });
  await armWatch(w);
  return { ok: true, watches: await getWatches() };
}

async function removeWatch(id: string): Promise<Watch[]> {
  await chrome.alarms.clear(ALARM + id);
  await chrome.alarms.clear(RETRY + id);
  await chrome.storage.local.set({ watches: (await savedWatches()).filter((w) => w.id !== id) });
  return getWatches();
}

/** A watch's run: its first page read fresh, every product read again so price changes are marked and notified. */
async function repeatRun(id: string): Promise<void> {
  await Promise.all([loaded, removedLoaded]);
  const saved = (await savedWatches()).find((w) => w.id === id);
  if (!saved) return;
  // another run (yours or another watch's) is going: try again in 2 minutes. Checked and claimed with no await
  // in between, so two watches due together cannot both start.
  if (state.running || repeating) { await chrome.alarms.create(RETRY + id, { delayInMinutes: 2 }); return; }
  repeating = true;
  const start = saved.start;
  alertDropPct = saved.dropPct ?? null;
  try {
    const fresh = (await listingWithoutTab(start.startUrl, Math.max(start.records.length, start.productUrls.length)))
      ?? (await inTab<ExtractedRecords>(start.startUrl, 'records', start.loadWaitMs, {}));
    await runCrawl({ ...start, records: fresh.records, productUrls: fresh.productUrls, nextPages: fresh.nextPages, skipExisting: false, tabId: undefined });
  } catch (err) {
    alertDropPct = null;
    state.message = `the repeat run could not read ${start.startUrl}: ${err instanceof Error ? err.message : String(err)}`;
    persistNow();
  } finally {
    repeating = false;
  }
}

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name.startsWith(ALARM)) void repeatRun(a.name.slice(ALARM.length));
  else if (a.name.startsWith(RETRY)) void repeatRun(a.name.slice(RETRY.length));
});

chrome.runtime.onMessage.addListener((msg: PopupMessage, _sender, sendResponse) => {
  // every message gets an answer: a failure is sent back with its reason instead of leaving the panel waiting
  const fail = (err: unknown): void => {
    console.error(`scraper: "${msg?.type}" failed`, err);
    try { sendResponse({ ok: false, error: `${msg?.type}: ${err instanceof Error ? err.message : String(err)}` }); } catch { /* the panel is gone */ }
  };
  Promise.all([loaded, removedLoaded]).then(() => {
    switch (msg?.type) {
      case 'send':
        collect(msg.api, msg.record, msg.body).then(async (res) => { if (res.ok) await toWebhook(msg.record.url, ALL_FIELDS); sendResponse(res); }).catch(fail);
        return;
      case 'crawl-start':
        if (state.running || repeating) { sendResponse({ ok: false, message: 'a run is already in progress' }); return; }
        runCrawl(msg).catch((err: unknown) => { console.error('scraper: run failed', err); state.message = `error: ${err instanceof Error ? err.message : String(err)}`; state.running = false; persist(); });
        sendResponse({ ok: true });
        return;
      case 'list-start':
        if (state.running || repeating) { sendResponse({ ok: false, message: 'a run is already in progress' }); return; }
        runList(msg).catch((err: unknown) => { console.error('scraper: run failed', err); state.message = `error: ${err instanceof Error ? err.message : String(err)}`; state.running = false; persist(); });
        sendResponse({ ok: true });
        return;
      case 'schedule-set':
        setWatch(msg.start, msg.every, msg.dropPct).then(sendResponse, fail);
        return;
      case 'schedule-off':
        removeWatch(msg.id).then(sendResponse, fail);
        return;
      case 'schedule-get':
        getWatches().then(sendResponse, fail);
        return;
      case 'crawl-status':
        sendResponse({ ...state, removed: [...removed] });
        return;
      case 'items-remove': {
        const index = state.items.findIndex((i) => i.url === msg.url);
        const item = index >= 0 ? state.items[index] : null;
        if (item) state.items = state.items.filter((_, i) => i !== index);
        removed.add(msg.url);
        saveRemoved(); persist();
        sendResponse({ ok: true, item, index });
        return;
      }
      case 'reviews-more': {
        const fetchText = (url: string) => fetch(url, { credentials: 'omit' }).then((res) => (res.ok ? res.text() : ''));
        const have = msg.product.reviews ?? [];
        const done = (reviews: typeof have) => sendResponse({ reviews });
        if (have.length >= msg.max) { done(have.slice(0, msg.max)); return; }
        // each page's new reviews go to the panel as they are read (1.13.0), so step 3 fills page by page
        const onAdded = (added: typeof have, sofar: number) => { chrome.runtime.sendMessage({ type: 'reviews-progress', url: msg.product.url, added, sofar }).catch(() => undefined); };
        moreReviews(msg.product.reviewPages ?? null, have, msg.max, fetchText, () => sleep(msg.delayMs), onAdded).then(done, () => done(have));
        return true;   // answered when the pages are read
      }
      case 'items-ai': {
        const byUrl = new Map(msg.results.map((r) => [r.url, r.ai]));
        state.items = state.items.map((x) => (byUrl.has(x.url) ? { ...x, ai: byUrl.get(x.url)! } : x));
        persist();
        sendResponse({ ok: true });
        return;
      }
      case 'items-aid': {
        const byUrl = new Map(msg.results.map((r) => [r.url, r.description]));
        state.items = state.items.map((x) => (byUrl.has(x.url) ? { ...x, aiDescription: byUrl.get(x.url)! } : x));
        persist();
        sendResponse({ ok: true });
        return;
      }
      case 'items-upsert': {
        // Add product / Edit (1.10.0): replace the product in place, or put a new one at the top
        const i = state.items.findIndex((x) => x.url === msg.item.url);
        state.items = i >= 0 ? state.items.map((x, k) => (k === i ? msg.item : x)) : [msg.item, ...state.items];
        removed.delete(msg.item.url);
        saveRemoved(); persist();
        sendResponse({ ok: true });
        return;
      }
      case 'items-restore':
        removed.delete(msg.url);
        if (msg.item && !state.items.some((i) => i.url === msg.url)) {
          const at = Math.max(0, Math.min(msg.index, state.items.length));
          state.items = [...state.items.slice(0, at), msg.item, ...state.items.slice(at)];
        }
        saveRemoved(); persist();
        sendResponse({ ok: true });
        return;
      case 'crawl-stop':
        requestStop();
        state.message = state.running ? 'stopping…' : state.message;
        persist();
        sendResponse({ ok: true });
        return;
      case 'site-allowed': // allowing a site no longer opens the panel on its other tabs (only the icon does)
        sendResponse({ ok: true });
        return;
      case 'items-clear':
        state.items = [];
        removed.clear(); // clearing the list also forgets the removed products
        saveRemoved();
        persistNow(); // at once: a clear must not be lost to a worker that stops right after
        sendResponse({ ok: true });
        return;
      default:
        sendResponse(undefined);
    }
  }).catch(fail);
  return true;
});
