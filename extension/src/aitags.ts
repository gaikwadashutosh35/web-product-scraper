// AI tags (1.11.0): ask the Web Product Scraper server (scraper/ai-worker, Claude Haiku 5.5) for a category, tags
// and SEO keywords per product. Only name, description and price are sent, and only after the user agreed once.
import type { ScrapedItem } from './types.js';

export const AI_URL = 'https://wps-ai.gaikwadashutosh1999.workers.dev/v1/tags';
export const DESCRIBE_URL = 'https://wps-ai.gaikwadashutosh1999.workers.dev/v1/describe';
export const BATCH = 25;
export const MAX_CATEGORIES = 200;

export type AiTags = NonNullable<ScrapedItem['ai']>;
export interface AiRun { results: Array<{ url: string; ai: AiTags }>; remaining: number | null; error: string | null }

/** The user's category list from Settings: one per line, blanks and repeats dropped. */
export const parseCategories = (text: string): string[] =>
  [...new Set(text.split('\n').map((l) => l.trim().slice(0, 80)).filter(Boolean))].slice(0, MAX_CATEGORIES);

/** Requests of at most BATCH products; a product's id is its place in `items`. Products without a name are left out. */
export function batches(items: ScrapedItem[], install: string, categories: string[]) {
  const named = items.map((it, i) => ({ it, i })).filter(({ it }) => it.name);
  const out = [];
  for (let k = 0; k < named.length; k += BATCH) {
    out.push({
      install,
      ...(categories.length ? { categories } : {}),
      products: named.slice(k, k + BATCH).map(({ it, i }) => ({
        id: String(i), name: it.name!.slice(0, 300),
        ...(it.description ? { description: it.description.slice(0, 1500) } : {}),
        ...(it.price !== null ? { price: it.price } : {}),
      })),
    });
  }
  return out;
}

/** Send the batches one after another; stop at the first refusal (daily limit) or failure and keep what came back. */
async function sendAll<A, R>(url: string, what: string, items: ScrapedItem[], reqs: Array<{ products: unknown[] }>,
  take: (it: ScrapedItem, answer: A) => R, onProgress: (done: number, total: number) => void, send: typeof fetch) {
  const total = reqs.reduce((n, r) => n + r.products.length, 0);
  const run = { results: [] as R[], remaining: null as number | null, error: null as string | null };
  let done = 0;
  onProgress(0, total);
  for (const body of reqs) {
    let res: Response;
    try {
      res = await send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch {
      run.error = `No connection to the ${what} server. Check the internet connection and try again.`;
      break;
    }
    const data = await res.json().catch(() => ({})) as { items?: Array<A & { id: string }>; remaining?: number; error?: string };
    if (typeof data.remaining === 'number') run.remaining = data.remaining;
    if (!res.ok || !Array.isArray(data.items)) { run.error = data.error ?? `The ${what} server answered ${res.status}. Try again later.`; break; }
    for (const r of data.items) {
      const it = items[Number(r.id)];
      if (it) run.results.push(take(it, r));
    }
    done += body.products.length;
    onProgress(done, total);
  }
  return run;
}

export const suggestTags = (items: ScrapedItem[], install: string, categories: string[],
  onProgress: (done: number, total: number) => void, send: typeof fetch = fetch): Promise<AiRun> =>
  sendAll(AI_URL, 'AI tags', items, batches(items, install, categories),
    (it, r: { category: string; tags: string[]; seo_keywords: string[] }) => ({ url: it.url, ai: { category: r.category, tags: r.tags, seo: r.seo_keywords } }),
    onProgress, send);

/** AI descriptions (1.14.0): a short description per product, written from the same name, description and price. */
export const writeDescriptions = (items: ScrapedItem[], install: string,
  onProgress: (done: number, total: number) => void, send: typeof fetch = fetch) =>
  sendAll(DESCRIBE_URL, 'AI descriptions', items, batches(items, install, []),
    (it, r: { description: string }) => ({ url: it.url, description: r.description }), onProgress, send);

// ---- AI review summaries (plan step 2): pros, cons and one line per product, for the reseller ---------------
export const SUMMARY_URL = 'https://wps-ai.gaikwadashutosh1999.workers.dev/v1/summarize';
const SUMMARY_BATCH = 10, MIN_REVIEWS = 3;   // the server refuses more than 10 products, 30 reviews, 600 characters
export const MAX_REVIEWS = 30;

/** Emails, phone numbers (10+ digits) and links typed into a review come out before it is sent. Names typed in the text can't be found this way. */
export const scrub = (s: string): string => s
  .replace(/https?:\/\/\S+|www\.\S+/gi, '')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '')
  .replace(/\+?\d[\d\s-]{8,}\d/g, (m) => (m.replace(/\D/g, '').length >= 10 ? '' : m))
  .replace(/\s+/g, ' ').trim();

/** Each product once (a size / colour row counts as its product), with at least 3 written reviews. */
function reviewed(items: ScrapedItem[]): ScrapedItem[] {
  const seen = new Set<string>();
  return items.map((it) => it.of ?? it).filter((p) => {
    if (seen.has(p.url) || !p.name || (p.reviews ?? []).filter((r) => r.text?.trim()).length < MIN_REVIEWS) return false;
    seen.add(p.url);
    return true;
  });
}

/** Requests of 10 products: name and each written review's stars, title and text (scrubbed, cut to the server's caps). */
export function summaryBatches(items: ScrapedItem[], install: string) {
  const products = reviewed(items).map((p, i) => ({
    id: String(i), name: p.name!.slice(0, 300),
    reviews: p.reviews!.filter((r) => r.text?.trim()).slice(0, MAX_REVIEWS).map((r) => ({
      stars: r.stars !== null && r.stars >= 0 && r.stars <= 5 ? r.stars : null, title: r.title ? scrub(r.title).slice(0, 200) : null, text: scrub(r.text!).slice(0, 600),
    })),
  }));
  const out = [];
  for (let k = 0; k < products.length; k += SUMMARY_BATCH) out.push({ install, products: products.slice(k, k + SUMMARY_BATCH) });
  return out;
}

export interface ReviewSummary { url: string; summary: string; pros: string[]; cons: string[] }
export const summarizeReviews = (items: ScrapedItem[], install: string,
  onProgress: (done: number, total: number) => void, send: typeof fetch = fetch) =>
  sendAll(SUMMARY_URL, 'AI review summaries', reviewed(items), summaryBatches(items, install),
    (it, r: { summary: string; pros: string[]; cons: string[] }): ReviewSummary => ({ url: it.url, summary: r.summary, pros: r.pros, cons: r.cons }), onProgress, send);

/** A random id for this install, made once and kept (it lets the server count the 300 a day). */
export async function installId(): Promise<string> {
  const { aiInstall } = await chrome.storage.local.get('aiInstall');
  if (typeof aiInstall === 'string') return aiInstall;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ aiInstall: id });
  return id;
}
