// Phase 6 quality evaluation: runs every page of the fixture library (test/fixtures/matrix/cases.json) through the
// extension's own extraction, exactly as the content script and the side panel do, and scores the result against
// the written-down ground truth: per-field precision / recall, image selection, listing rows, and the seven quality
// gates of spec 12. Used by test/quality.test.ts (the regression floor) and test/quality/report.ts (docs report).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio/slim';
import { assignCodes, columns, jsonRecords, mediaJobs, rows } from '../../extension/src/exports.js';
import { extractListingRecords, extractProduct } from '../../extension/src/extract.js';
import { ALL_FIELDS, recordFor } from '../../extension/src/record.js';
import type { ExtractedProduct, ExtractedRecords, ScrapedItem } from '../../extension/src/types.js';
import type { Fetcher } from '../../src/http/fetcher.js';
import { imageIdentityKey } from '../../src/images/resolution.js';
import { parseProfile, type SiteProfile } from '../../src/profile/profile.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MATRIX_DIR = path.resolve(HERE, '../fixtures/matrix');
export const ROOT = path.resolve(HERE, '../..');

// ---- the manifest ----------------------------------------------------------------------------------------------
type Matcher = string | number | null | { contains: string } | { startsWith: string };
export const SCORED_FIELDS = ['name', 'sku', 'price', 'mrp', 'currency', 'brand', 'category'] as const;
export type ScoredField = (typeof SCORED_FIELDS)[number];

interface RowTruth extends Partial<Record<ScoredField, Matcher>> { urlContains: string; image?: string }
export interface Case {
  id: string;
  source: 'real' | 'synthetic';
  file: string;
  url: string;
  siteClass: string;
  scenarios: string[];
  profile?: unknown;
  expect: {
    kind: 'product' | 'listing';
    fields?: Partial<Record<ScoredField, Matcher>>;
    images?: { stems: string[]; main?: string; mustExclude?: string[] };
    videos?: number;
    listing?: { productCount: number; mustNotInclude?: string[]; nextPages?: number; loadMore?: boolean; rows: RowTruth[] };
    truthNote?: string;
  };
}

export function loadCases(): { cases: Case[]; coverageElsewhere: Record<string, string> } {
  const raw = JSON.parse(readFileSync(path.join(MATRIX_DIR, 'cases.json'), 'utf8')) as { cases: Case[]; coverageElsewhere: Record<string, string> };
  return raw;
}

// ---- reading a page like the panel ---------------------------------------------------------------------------
const offline = { fetchPage: async () => { throw new Error('offline fixture: no network'); } } as unknown as Fetcher;

export interface Reading {
  kind: 'product' | 'listing' | 'none';
  product: ExtractedProduct;
  listing: ExtractedRecords | null;
  ms: number;
}

/** The side panel's decision (sidepanel.ts refresh): own product signals, else ≥2 rows = listing, else a guessed product with name + images. */
export async function readCase(c: Case): Promise<Reading> {
  const html = readFileSync(path.resolve(MATRIX_DIR, c.file), 'utf8');
  let profile: SiteProfile | null = null;
  if (c.profile) {
    const parsed = parseProfile(c.profile);
    if (!parsed.ok) throw new Error(`${c.id}: bad profile: ${parsed.error}`);
    profile = parsed.profile;
  }
  const started = performance.now();
  const product = await extractProduct(c.url, html, cheerio.load(html), c.id, offline, profile);
  const listing = product.isProductPage ? null : await extractListingRecords(c.url, html, cheerio.load(html), offline, profile);
  const ms = performance.now() - started;
  const isProduct = product.isProductPage || ((listing?.records.length ?? 0) < 2 && Boolean(product.fields.name) && product.images.length > 0);
  const kind = isProduct ? 'product' : listing && listing.records.length ? 'listing' : 'none';
  return { kind, product, listing, ms };
}

// ---- comparison ----------------------------------------------------------------------------------------------
const norm = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

export function matches(truth: Matcher, actual: unknown): boolean {
  if (truth === null) return actual === null || actual === undefined || actual === '';
  if (actual === null || actual === undefined || actual === '') return false;
  if (typeof truth === 'number') return typeof actual === 'number' && Math.abs(actual - truth) < 0.005;
  const a = norm(String(actual));
  if (typeof truth === 'string') return a === norm(truth);
  if ('contains' in truth) return a.includes(norm(truth.contains));
  return a.startsWith(norm(truth.startsWith));
}

/** A photo's name without host, folders, size tokens, extension or query: what makes two URLs the same photo. */
export function stem(url: string): string {
  const key = imageIdentityKey(url);
  const last = key.slice(Math.max(key.lastIndexOf('/'), key.lastIndexOf(':')) + 1);
  return last.replace(/\.(?:img|jpe?g|png|gif|webp|avif|svg)$/i, '').toLowerCase();
}

export interface Tally { tp: number; fp: number; fn: number; tn: number }
const emptyTally = (): Tally => ({ tp: 0, fp: 0, fn: 0, tn: 0 });

/** tp: right value; fp: a value where there is none, or a wrong one; fn: no value, or a wrong one (a wrong value is both). */
function score(t: Tally, truth: Matcher, actual: unknown): 'tp' | 'fp' | 'fn' | 'wrong' | 'tn' {
  const empty = actual === null || actual === undefined || actual === '';
  if (truth === null) { if (empty) { t.tn++; return 'tn'; } t.fp++; return 'fp'; }
  if (empty) { t.fn++; return 'fn'; }
  if (matches(truth, actual)) { t.tp++; return 'tp'; }
  t.fp++; t.fn++; return 'wrong';
}

export const precision = (t: Tally): number | null => (t.tp + t.fp ? t.tp / (t.tp + t.fp) : null);
export const recall = (t: Tally): number | null => (t.tp + t.fn ? t.tp / (t.tp + t.fn) : null);
export const f1 = (t: Tally): number | null => {
  const p = precision(t); const r = recall(t);
  return p === null || r === null || p + r === 0 ? (p === null && r === null ? null : 0) : (2 * p * r) / (p + r);
};

// ---- per case ------------------------------------------------------------------------------------------------
export interface Miss { field: string; truth: unknown; actual: unknown; outcome: string; row?: string }
export interface GateFailure { gate: number; caseId: string; detail: string }

export interface CaseResult {
  id: string;
  siteClass: string;
  source: string;
  scenarios: string[];
  kind: { expected: string; actual: string; ok: boolean };
  ms: number;
  productFields: Record<string, Tally>;
  cardFields: Record<string, Tally>;
  images: Tally & { duplicates: number; mainOk: boolean | null; excludedHits: string[]; chosen: string[] } | null;
  cardImages: Tally | null;
  listing: { expected: number; found: number; missingRows: string[]; unwanted: string[]; nextPages: [number | undefined, number]; loadMore: [boolean | undefined, boolean]; fill: Record<string, number> } | null;
  misses: Miss[];
  gateFailures: GateFailure[];
  items: ScrapedItem[];
}

export async function evaluateCase(c: Case): Promise<CaseResult> {
  const reading = await readCase(c);
  const misses: Miss[] = [];
  const gates: GateFailure[] = [];
  const productFields: Record<string, Tally> = {};
  const cardFields: Record<string, Tally> = {};
  const e = c.expect;

  if (reading.kind !== e.kind) gates.push({ gate: 1, caseId: c.id, detail: `read as ${reading.kind}, the page is a ${e.kind}` });

  // product page fields and photos
  let images: CaseResult['images'] = null;
  const items: ScrapedItem[] = [];
  if (e.kind === 'product') {
    const f = reading.product.fields as unknown as Record<string, unknown>;
    for (const [field, truth] of Object.entries(e.fields ?? {}) as Array<[ScoredField, Matcher]>) {
      const t = (productFields[field] ??= emptyTally());
      const outcome = score(t, truth, f[field]);
      if (outcome !== 'tp' && outcome !== 'tn') misses.push({ field, truth, actual: f[field], outcome });
    }
    checkPriceSeparation(c.id, e.fields ?? {}, f.price, f.mrp, gates);
    if (e.images) {
      const chosen = reading.product.images.map((i) => stem(i.upgradeUrl ?? i.url));
      const unique = [...new Set(chosen)];
      const truth = new Set(e.images.stems);
      const tp = unique.filter((s) => truth.has(s)).length;
      const extra = unique.filter((s) => !truth.has(s));
      const duplicates = chosen.length - unique.length;
      const excludedHits = chosen.filter((s) => (e.images!.mustExclude ?? []).some((x) => s.includes(x.toLowerCase())));
      images = { tp, fp: extra.length + duplicates, fn: e.images.stems.filter((s) => !unique.includes(s)).length, tn: 0, duplicates, mainOk: e.images.main ? chosen[0] === e.images.main : null, excludedHits, chosen };
      if (extra.length) misses.push({ field: 'images', truth: e.images.stems, actual: extra, outcome: 'not a photo of this product' });
      if (duplicates) misses.push({ field: 'images', truth: 'each photo once', actual: chosen, outcome: `${duplicates} duplicate(s)` });
      if (images.fn) misses.push({ field: 'images', truth: e.images.stems.filter((s) => !unique.includes(s)), actual: null, outcome: 'photo missed' });
      if (images.mainOk === false) misses.push({ field: 'main image', truth: e.images.main, actual: chosen[0] ?? null, outcome: 'wrong main photo' });
      if (extra.length || excludedHits.length) gates.push({ gate: 3, caseId: c.id, detail: `gallery holds ${[...new Set([...extra, ...excludedHits])].join(', ')}` });
    }
    if (e.videos !== undefined && reading.product.videos.length !== e.videos) misses.push({ field: 'videos', truth: e.videos, actual: reading.product.videos.length, outcome: 'video count' });
    items.push(recordFor(reading.product));
  }

  // listing rows
  let listing: CaseResult['listing'] = null;
  let cardImages: Tally | null = null;
  if (e.kind === 'listing' && e.listing) {
    const recs = reading.listing?.records ?? [];
    items.push(...recs);
    const L = e.listing;
    const unwanted = recs.map((r) => r.url).filter((u) => (L.mustNotInclude ?? []).some((x) => u.includes(x)));
    const missingRows: string[] = [];
    cardImages = emptyTally();
    const rowOf = (row: RowTruth) => recs.find((r) => r.url.includes(row.urlContains));
    for (const row of L.rows) {
      const rec = rowOf(row);
      if (!rec) missingRows.push(row.urlContains);
      const actual = (rec ?? {}) as unknown as Record<string, unknown>;
      for (const field of SCORED_FIELDS) {
        if (!(field in row)) continue;
        const t = (cardFields[field] ??= emptyTally());
        const outcome = score(t, row[field] as Matcher, rec ? actual[field] : null);
        if (outcome !== 'tp' && outcome !== 'tn') misses.push({ field, truth: row[field], actual: rec ? actual[field] : '(row missing)', outcome, row: row.urlContains });
      }
      if (row.image) {
        const s = rec?.images[0] ? stem(rec.images[0]) : null;
        const outcome = score(cardImages, row.image, s);
        if (outcome !== 'tp') misses.push({ field: 'card image', truth: row.image, actual: s, outcome, row: row.urlContains });
      }
      if (rec) checkPriceSeparation(`${c.id} ${row.urlContains}`, row, rec.price, rec.mrp, gates);
      // gate 2: a row must not carry another row's product
      if (rec) {
        for (const other of L.rows) {
          if (other === row) continue;
          if (other.image && rec.images[0] && stem(rec.images[0]) === other.image) gates.push({ gate: 2, caseId: c.id, detail: `row ${row.urlContains} shows the photo of ${other.urlContains}` });
          if (other.name && typeof other.name === 'string' && matches(other.name, rec.name) && !(row.name && matches(row.name, rec.name))) gates.push({ gate: 2, caseId: c.id, detail: `row ${row.urlContains} carries the name of ${other.urlContains}` });
        }
      }
    }
    // gate 4 over every row, not only the sampled ones: a list price at or below its row's price is a mix-up
    for (const r of recs) if (typeof r.mrp === 'number' && typeof r.price === 'number' && r.mrp <= r.price) gates.push({ gate: 4, caseId: c.id, detail: `${r.url}: MRP ${r.mrp} is not above the price ${r.price}` });
    const seen = new Map<string, string>();
    for (const r of recs) {
      const first = r.images[0] ? stem(r.images[0]) : null;
      if (first && seen.has(first) && seen.get(first) !== r.url) gates.push({ gate: 2, caseId: c.id, detail: `two rows share the photo ${first}` });
      if (first) seen.set(first, r.url);
    }
    if (new Set(recs.map((r) => r.url)).size !== recs.length) gates.push({ gate: 2, caseId: c.id, detail: 'the same product URL appears twice' });
    // fill rate over ALL rows (not accuracy: only the sampled rows have ground truth)
    const share = (has: (r: ScrapedItem) => boolean) => (recs.length ? recs.filter(has).length / recs.length : 0);
    const fill = { name: share((r) => Boolean(r.name)), price: share((r) => r.price !== null), mrp: share((r) => r.mrp !== null), sku: share((r) => Boolean(r.sku)), image: share((r) => r.images.length > 0) };
    listing = { expected: L.productCount, found: recs.length, missingRows, unwanted, nextPages: [L.nextPages, reading.listing?.nextPages.length ?? 0], loadMore: [L.loadMore, reading.listing?.loadMore ?? false], fill };
    if (recs.length !== L.productCount) gates.push({ gate: 5, caseId: c.id, detail: `${recs.length} rows read, the page shows ${L.productCount} products` });
    if (unwanted.length) gates.push({ gate: 1, caseId: c.id, detail: `rows for links that are not this listing's products: ${unwanted.slice(0, 3).join(', ')}` });
    if (L.nextPages !== undefined && (reading.listing?.nextPages.length ?? 0) !== L.nextPages) misses.push({ field: 'next pages', truth: L.nextPages, actual: reading.listing?.nextPages ?? [], outcome: 'pagination' });
    if (L.loadMore !== undefined && (reading.listing?.loadMore ?? false) !== L.loadMore) misses.push({ field: 'load more', truth: L.loadMore, actual: reading.listing?.loadMore ?? false, outcome: 'load-more detection' });
  }

  gates.push(...exportGate(c.id, items));
  return { id: c.id, siteClass: c.siteClass, source: c.source, scenarios: c.scenarios, kind: { expected: e.kind, actual: reading.kind, ok: reading.kind === e.kind }, ms: reading.ms, productFields, cardFields, images, cardImages, listing, misses, gateFailures: gates, items };
}

/** Gate 4: the price must never be the list price and the list price never the price; an MRP at or below the price is not an MRP. */
function checkPriceSeparation(where: string, truth: Partial<Record<ScoredField, Matcher>>, price: unknown, mrp: unknown, gates: GateFailure[]): void {
  const tPrice = typeof truth.price === 'number' ? truth.price : null;
  const tMrp = typeof truth.mrp === 'number' ? truth.mrp : null;
  const caseId = where.split(' ')[0]!;
  if (tMrp !== null && typeof price === 'number' && Math.abs(price - tMrp) < 0.005) gates.push({ gate: 4, caseId, detail: `${where}: the price read is the list price ${tMrp}` });
  if (tPrice !== null && typeof mrp === 'number' && Math.abs(mrp - tPrice) < 0.005) gates.push({ gate: 4, caseId, detail: `${where}: the MRP read is the selling price ${tPrice}` });
  if (typeof mrp === 'number' && typeof price === 'number' && mrp <= price) gates.push({ gate: 4, caseId, detail: `${where}: MRP ${mrp} is not above the price ${price}` });
}

/** Gate 6: every export keeps each product's own URL, fields, photos and media folder together. */
export function exportGate(caseId: string, items: ScrapedItem[]): GateFailure[] {
  const out: GateFailure[] = [];
  if (!items.length) return out;
  const fail = (detail: string) => out.push({ gate: 6, caseId, detail });
  const codes = assignCodes(items, 'QA');
  const cols = columns(ALL_FIELDS, codes, items);
  const table = rows(items, cols);
  const ordered = [...items].reverse(); // exports write the oldest first
  const at = (key: string) => cols.findIndex((c) => c.key === key);
  table.forEach((row, i) => {
    const it = ordered[i]!;
    if (row[at('product_url')] !== it.url) fail(`row ${i + 1}: product_url is not the row's product`);
    if (at('name') >= 0 && (row[at('name')] ?? null) !== (it.name ?? null)) fail(`row ${i + 1}: name moved`);
    if (at('price') >= 0 && (row[at('price')] ?? null) !== (it.price ?? null)) fail(`row ${i + 1}: price moved`);
    it.images.forEach((u, k) => { const idx = at(`image_${k + 1}`); if (idx >= 0 && row[idx] !== u) fail(`row ${i + 1}: image_${k + 1} is not the row's photo`); });
    if (at('code') >= 0 && row[at('code')] !== codes?.get(it.url)) fail(`row ${i + 1}: code does not match`);
  });
  const again = assignCodes(items, 'QA');
  for (const it of items) if (codes?.get(it.url) !== again?.get(it.url)) fail(`codes are not stable for ${it.url}`);
  jsonRecords(items, ALL_FIELDS, 'QA').forEach((rec, i) => {
    const it = ordered[i]!;
    if (rec.product_url !== it.url) fail(`json ${i + 1}: product_url moved`);
  });
  const folderOf = new Map<string, string>();
  const jobs = mediaJobs(items);
  for (const job of jobs) {
    const folder = job.path.split('/').slice(0, 2).join('/');
    // 1.13.0: a customer's review photo belongs to the product too (in its reviews folder)
    const owner = ordered.find((it) => it.images.includes(job.url) || it.videos.includes(job.url) || it.reviews?.some((r) => r.photos?.includes(job.url)));
    if (!owner) { fail(`media ZIP file ${job.path} belongs to no product`); continue; }
    const known = folderOf.get(folder);
    if (known && known !== owner.url) fail(`media folder ${folder} mixes two products`);
    folderOf.set(folder, owner.url);
  }
  return out;
}

// ---- the whole library ---------------------------------------------------------------------------------------
export interface Regression { bug: string; fixedIn: string; file: string; test: string }
export interface Evaluation {
  results: CaseResult[];
  productFields: Record<string, Tally>;
  cardFields: Record<string, Tally>;
  images: Tally & { duplicates: number; mainOk: number; mainTotal: number };
  cardImages: Tally;
  gates: Array<{ gate: number; title: string; failures: GateFailure[]; checked: string }>;
  regressions: Array<Regression & { present: boolean }>;
  coverageElsewhere: Record<string, string>;
}

export const GATE_TITLES: Record<number, string> = {
  1: 'Correct product / listing classification',
  2: 'No cross-product mixing',
  3: 'Product gallery excludes unrelated imagery',
  4: 'Current price and MRP remain separate',
  5: 'Dynamic pages match the visible logical products',
  6: 'Exports preserve product / image relationships',
  7: 'Every discovered bug has a regression fixture and test',
};

export async function evaluateAll(): Promise<Evaluation> {
  const { cases, coverageElsewhere } = loadCases();
  const results: CaseResult[] = [];
  for (const c of cases) results.push(await evaluateCase(c));
  const add = (into: Record<string, Tally>, from: Record<string, Tally>) => {
    for (const [k, t] of Object.entries(from)) { const s = (into[k] ??= emptyTally()); s.tp += t.tp; s.fp += t.fp; s.fn += t.fn; s.tn += t.tn; }
  };
  const productFields: Record<string, Tally> = {};
  const cardFields: Record<string, Tally> = {};
  const images = { ...emptyTally(), duplicates: 0, mainOk: 0, mainTotal: 0 };
  const cardImages = emptyTally();
  for (const r of results) {
    add(productFields, r.productFields);
    add(cardFields, r.cardFields);
    if (r.images) { images.tp += r.images.tp; images.fp += r.images.fp; images.fn += r.images.fn; images.duplicates += r.images.duplicates; if (r.images.mainOk !== null) { images.mainTotal++; if (r.images.mainOk) images.mainOk++; } }
    if (r.cardImages) { cardImages.tp += r.cardImages.tp; cardImages.fp += r.cardImages.fp; cardImages.fn += r.cardImages.fn; }
  }

  const regressions = loadRegressions();
  const all = results.flatMap((r) => r.gateFailures);
  const gate7 = regressions.filter((r) => !r.present).map((r) => ({ gate: 7, caseId: r.file, detail: `no test "${r.test}" for: ${r.bug}` }));
  const gates = [1, 2, 3, 4, 5, 6, 7].map((g) => ({
    gate: g,
    title: GATE_TITLES[g]!,
    failures: g === 7 ? gate7 : all.filter((f) => f.gate === g),
    checked: GATE_CHECKS[g]!,
  }));
  return { results, productFields, cardFields, images, cardImages, gates, regressions, coverageElsewhere };
}

const GATE_CHECKS: Record<number, string> = {
  1: 'every fixture is read as the kind of page it is; listing rows never include links outside the listing',
  2: 'no listing row shows another row\'s name or photo; no two rows share a photo or a URL',
  3: 'no photo outside the product\'s own photos is chosen on any product page (recommendations, logos, other variants)',
  4: 'the price read is never the list price, the MRP read is never the selling price, and an MRP is always above the price',
  5: 'every saved listing gives exactly as many rows as products it shows; scroll / load-more / SPA are checked by `npm run e2e`',
  6: 'Excel/CSV rows, JSON records and media-ZIP folders keep each product\'s URL, name, price, photos and code together',
  7: 'every bug in test/regressions.json names a test that exists in its test file',
};

export function loadRegressions(): Array<Regression & { present: boolean }> {
  const file = path.join(ROOT, 'test', 'regressions.json');
  if (!existsSync(file)) return [];
  const list = JSON.parse(readFileSync(file, 'utf8')) as { regressions: Regression[] };
  return list.regressions.map((r) => {
    const target = path.join(ROOT, r.file);
    const present = existsSync(target) && readFileSync(target, 'utf8').includes(r.test);
    return { ...r, present };
  });
}
