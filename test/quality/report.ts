// Writes the Phase 6 quality report: docs/07-quality-report.md (for people) and docs/quality/report.json.
//   npm run quality                      evaluate the fixture library, measure, write the report
//   npm run quality -- --update-baseline also store today's per-field scores as the regression floor
// Browser results (npm run e2e / npm run e2e:perf) are read from docs/quality/e2e-results.json when present.
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { columns, jsonRecords, mediaJobs, rows } from '../../extension/src/exports.js';
import { ALL_FIELDS } from '../../extension/src/record.js';
import type { ScrapedItem } from '../../extension/src/types.js';
import { xlsx } from '../../extension/src/xlsx.js';
import { evaluateAll, f1, loadCases, precision, readCase, recall, ROOT, SCORED_FIELDS, type Evaluation, type Tally } from './evaluate.js';

const DOCS = path.join(ROOT, 'docs');
const QUALITY = path.join(DOCS, 'quality');
const BASELINE = path.join(QUALITY, 'baseline.json');
const E2E = path.join(QUALITY, 'e2e-results.json');

const pct = (x: number | null): string => (x === null ? '–' : `${(x * 100).toFixed(x === 1 ? 0 : 1)}%`);
const ms = (x: number): string => (x >= 100 ? `${Math.round(x)} ms` : `${x.toFixed(1)} ms`);
const kb = (bytes: number): string => `${(bytes / 1024).toFixed(1)} KB`;

export interface Baseline { productFields: Record<string, { precision: number | null; recall: number | null }>; cardFields: Record<string, { precision: number | null; recall: number | null }>; images: { precision: number | null; recall: number | null }; cardImages: { precision: number | null; recall: number | null } }

export function baselineOf(ev: Evaluation): Baseline {
  const pr = (t: Tally) => ({ precision: precision(t), recall: recall(t) });
  return {
    productFields: Object.fromEntries(Object.entries(ev.productFields).map(([k, t]) => [k, pr(t)])),
    cardFields: Object.fromEntries(Object.entries(ev.cardFields).map(([k, t]) => [k, pr(t)])),
    images: pr(ev.images),
    cardImages: pr(ev.cardImages),
  };
}

async function timings(): Promise<Array<{ id: string; medianMs: number }>> {
  const out: Array<{ id: string; medianMs: number }> = [];
  for (const c of loadCases().cases) {
    const runs: number[] = [];
    for (let i = 0; i < 6; i++) runs.push((await readCase(c)).ms);
    runs.shift(); // warm-up
    runs.sort((a, b) => a - b);
    out.push({ id: c.id, medianMs: runs[Math.floor(runs.length / 2)]! });
  }
  return out;
}

function bundles(): Array<{ file: string; bytes: number; gzip: number }> {
  const dir = path.join(ROOT, 'extension', 'dist');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => {
    const data = readFileSync(path.join(dir, f));
    return { file: f, bytes: statSync(path.join(dir, f)).size, gzip: gzipSync(data).length };
  });
}

function exportBench(): Array<{ items: number; xlsxMs: number; xlsxKb: number; jsonMs: number; mediaJobs: number; mediaMs: number }> {
  const make = (n: number): ScrapedItem[] => Array.from({ length: n }, (_, i) => ({
    at: n - i, url: `https://shop.example/products/ring-${i}`, sourceWebsite: 'shop.example', platform: 'shopify',
    name: `Diamond Ring ${i} – Solitaire, 18k gold`, sku: `RG-${i}`, externalId: String(i), price: 1000 + i, mrp: 1500 + i, currency: 'INR',
    category: 'Rings', brand: 'Aurum', description: 'A classic solitaire ring. '.repeat(15),
    images: Array.from({ length: 8 }, (_, k) => `https://cdn.shop.example/files/ring-${i}-${k + 1}.jpg`), videos: [],
    detail: true, code: null, status: 'collected', error: null,
  }) as ScrapedItem);
  return [300, 2000].map((n) => {
    const items = make(n);
    let t = performance.now();
    const cols = columns(ALL_FIELDS, undefined, items);
    const file = xlsx('Products', cols.map((c) => c.label), rows(items, cols));
    const xlsxMs = performance.now() - t;
    t = performance.now();
    JSON.stringify(jsonRecords(items, ALL_FIELDS));
    const jsonMs = performance.now() - t;
    t = performance.now();
    const jobs = mediaJobs(items);
    const mediaMs = performance.now() - t;
    return { items: n, xlsxMs, xlsxKb: Math.round(file.length / 1024), jsonMs, mediaJobs: jobs.length, mediaMs };
  });
}

/** Longer runs (PERF_PRODUCTS=900 npm run e2e:perf), shown next to the standard one to tell warm-up from growth. */
function longRuns(e2e: Record<string, { ranAt: string; metrics?: Record<string, unknown>; samples?: Array<Record<string, number | null>> }>): string {
  const runs = Object.entries(e2e).filter(([k, v]) => /^perf-\d+$/.test(k) && v.metrics);
  if (!runs.length) return '';
  const body = runs.map(([, v]) => {
    const m = v.metrics!;
    const peak = m.peak as Record<string, number | null>;
    const base = m.baseline as Record<string, number | null>;
    return [`${m.collected} of ${m.products}`, String(m.wrongRows), `${m.seconds} s`, `${base.browserMb} MB`, `${peak.browserMb} MB`, thirds(v.samples ?? []), `${peak.panelHeapMb} MB`, `${m.storageKb} KB`];
  });
  return `\n### Longer runs\n\n${table(['Products', 'Wrong rows', 'Duration', 'Browser before', 'Browser peak', 'Browser by third (average)', 'Panel heap peak', 'Stored list'], body)}\n`;
}

/** Average browser memory over the first, middle and last third of the samples: level at the end means no steady growth. */
function thirds(samples: Array<Record<string, number | null>>): string {
  const mb = samples.map((x) => x.browserMb).filter((v): v is number => typeof v === 'number');
  if (mb.length < 6) return '–';
  const size = Math.floor(mb.length / 3);
  const avg = (a: number[]) => Math.round(a.reduce((n, v) => n + v, 0) / a.length);
  return `${avg(mb.slice(0, size))} MB, ${avg(mb.slice(size, 2 * size))} MB, ${avg(mb.slice(2 * size))} MB`;
}

function table(headers: string[], body: Array<Array<string | number>>): string {
  // right-align only columns whose every cell is a number, percentage or size
  const numeric = headers.map((_, i) => body.length > 0 && body.every((r) => /^[\d.,% –/-]*(?:ms|KB|MB)?$/.test(String(r[i] ?? '').trim())));
  return [`| ${headers.join(' | ')} |`, `|${headers.map((_, i) => (numeric[i] ? '---:' : '---')).join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

function fieldTable(tallies: Record<string, Tally>): string {
  const body = SCORED_FIELDS.filter((f) => tallies[f]).map((f) => {
    const t = tallies[f]!;
    return [f, pct(precision(t)), pct(recall(t)), pct(f1(t)), t.tp, t.fp, t.fn, t.tn];
  });
  return table(['Field', 'Precision', 'Recall', 'F1', 'Right', 'Wrong / invented', 'Missed / wrong', 'Correctly empty'], body);
}

async function main(): Promise<void> {
  const update = process.argv.includes('--update-baseline');
  const ev = await evaluateAll();
  const times = await timings();
  const dist = bundles();
  const bench = exportBench();
  const e2e = existsSync(E2E) ? (JSON.parse(readFileSync(E2E, 'utf8')) as Record<string, { ranAt: string; checks: Array<{ title: string; ok: boolean; ms: number; detail: unknown }>; metrics?: Record<string, unknown>; samples?: Array<Record<string, number | null>> }>) : {};
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'extension', 'manifest.json'), 'utf8')) as { version: string };
  const { cases, coverageElsewhere } = loadCases();
  mkdirSync(QUALITY, { recursive: true });

  if (update) writeFileSync(BASELINE, `${JSON.stringify(baselineOf(ev), null, 2)}\n`);

  const e2eChecks = Object.entries(e2e).flatMap(([suiteName, s]) => s.checks.map((c) => ({ suite: suiteName, ...c })));
  const e2eFailed = e2eChecks.filter((c) => !c.ok);
  const dynamicOk = (e2e.dynamic?.checks ?? []).length > 0 && (e2e.dynamic?.checks ?? []).every((c) => c.ok);
  const gateRows = ev.gates.map((g) => {
    let result = g.failures.length ? `**fail** (${g.failures.length})` : 'pass';
    if (g.gate === 5) result += dynamicOk ? '; browser checks pass' : e2e.dynamic ? '; **browser checks fail**' : '; browser checks not run';
    return [String(g.gate), g.title, result, g.checked];
  });

  const siteClasses = [...new Set(ev.results.map((r) => r.siteClass))];
  const sum = (ts: Array<Record<string, Tally>>): Tally => ts.flatMap((t) => Object.values(t)).reduce((a, t) => ({ tp: a.tp + t.tp, fp: a.fp + t.fp, fn: a.fn + t.fn, tn: a.tn + t.tn }), { tp: 0, fp: 0, fn: 0, tn: 0 });
  const classRows = siteClasses.map((sc) => {
    const rs = ev.results.filter((r) => r.siteClass === sc);
    const fields = sum(rs.map((r) => r.productFields));
    const cards = sum(rs.map((r) => r.cardFields));
    const imgs = rs.filter((r) => r.images).reduce((a, r) => ({ tp: a.tp + r.images!.tp, fp: a.fp + r.images!.fp, fn: a.fn + r.images!.fn, tn: 0 }), { tp: 0, fp: 0, fn: 0, tn: 0 });
    return [sc, rs.length, `${rs.filter((r) => r.kind.ok).length}/${rs.length}`, pct(f1(fields)), pct(f1(cards)), rs.some((r) => r.images) ? `${pct(precision(imgs))} / ${pct(recall(imgs))}` : '–'];
  });

  const scenarios = new Map<string, string[]>();
  for (const c of cases) for (const sc of c.scenarios) scenarios.set(sc, [...(scenarios.get(sc) ?? []), c.id]);

  const gaps: string[] = [];
  for (const [label, tallies] of [['listing cards', ev.cardFields], ['product pages', ev.productFields]] as const) {
    for (const f of SCORED_FIELDS) {
      const t = tallies[f];
      if (!t) continue;
      const r = recall(t);
      const why = f === 'brand' && label === 'listing cards' ? ' Cards print the brand as an unlabelled line above the title, so reading it would be a guess; product pages read it.' : '';
      if (r !== null && r < 1) gaps.push(`**${f} on ${label}**: recall ${pct(r)} (${t.fn} of ${t.tp + t.fn} not read)${precision(t) === null ? '; nothing is guessed instead' : ''}.${why}`);
      const p = precision(t);
      if (p !== null && p < 1) gaps.push(`**${f} on ${label}**: precision ${pct(p)}, ${t.fp} value(s) wrong or invented.`);
    }
  }

  const perf = e2e.perf?.metrics as Record<string, unknown> | undefined;
  const perfPeak = perf?.peak as Record<string, number | null> | undefined;
  const perfBase = perf?.baseline as Record<string, number | null> | undefined;

  const md = `# 7. Quality report

Generated ${new Date().toISOString().slice(0, 10)} for extension version ${manifest.version} by \`npm run quality\` (browser sections by \`npm run e2e\` and \`npm run e2e:perf\`). Do not edit by hand: change the fixtures or the engine and regenerate.

The fixture library holds **${cases.length} pages** (${cases.filter((c) => c.source === 'real').length} saved from real shops, ${cases.filter((c) => c.source === 'synthetic').length} written for scenarios the real ones do not cover) across **${siteClasses.length} site classes**. Every expected value is written down in \`test/fixtures/matrix/cases.json\` from what the page shows, never from the scraper's output. Pages are read exactly as the extension reads them.

**How to read the numbers.** Precision is the share of values read that are right; a wrong or invented value lowers it. Recall is the share of the page's values that were read. The engine was corrected against this library in Phase 6, so the figures are a regression floor that \`test/quality.test.ts\` enforces, not a promise for shops outside it. Listing figures score four sampled rows per real listing; fill rates below cover every row.

## Summary

${table(['Gate', 'Requirement', 'Result', 'What is checked'], gateRows)}

${ev.gates.flatMap((g) => g.failures.map((f) => `- Gate ${g.gate}, ${f.caseId}: ${f.detail}`)).join('\n') || 'No gate failures.'}

## Field accuracy

### Product pages (${ev.results.filter((r) => r.kind.expected === 'product').length} pages)

${fieldTable(ev.productFields)}

Photos: precision ${pct(precision(ev.images))}, recall ${pct(recall(ev.images))}, ${ev.images.duplicates} duplicate(s), the shop's main photo first on ${ev.images.mainOk} of ${ev.images.mainTotal} pages.

### Listing cards (${ev.results.filter((r) => r.kind.expected === 'listing').length} listings, ${ev.results.reduce((n, r) => n + (r.listing ? loadCases().cases.find((c) => c.id === r.id)!.expect.listing!.rows.length : 0), 0)} sampled rows)

${fieldTable(ev.cardFields)}

Card photo: precision ${pct(precision(ev.cardImages))}, recall ${pct(recall(ev.cardImages))}.

## By site class

${table(['Site class', 'Pages', 'Kind right', 'Product fields F1', 'Card fields F1', 'Photos P / R'], classRows)}

## Pages

${table(['Page', 'Source', 'Read as', 'Rows', 'Fill: name / price / MRP / SKU / photo', 'Misses'], ev.results.map((r) => [
    r.id, r.source, r.kind.ok ? r.kind.actual : `**${r.kind.actual}** (is ${r.kind.expected})`,
    r.listing ? `${r.listing.found} / ${r.listing.expected}` : '–',
    r.listing ? ['name', 'price', 'mrp', 'sku', 'image'].map((k) => pct(r.listing!.fill[k] ?? 0)).join(' / ') : '–',
    r.misses.length ? r.misses.map((m) => `${m.row ? `${m.row}: ` : ''}${m.field} (${m.outcome})`).join('; ') : 'none',
  ]))}

## Scenario coverage

${table(['Scenario', 'Pages'], [...scenarios.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([sc, ids]) => [sc, ids.join(', ')]))}

Covered outside the fixture library:

${Object.entries(coverageElsewhere).map(([k, v]) => `- **${k}**: ${v}`).join('\n')}

## Browser checks (real extension, local shops)

${e2eChecks.length ? table(['Suite', 'Check', 'Result', 'Detail'], e2eChecks.map((c) => [c.suite, c.title, c.ok ? 'pass' : '**fail**', typeof c.detail === 'string' ? c.detail : JSON.stringify(c.detail)])) : 'Not run yet: `npm run build:extension && npm run e2e`.'}
${e2eFailed.length ? `\n**${e2eFailed.length} browser check(s) failed.**\n` : ''}
## Performance

### Bundles (what Chrome loads)

${dist.length ? table(['File', 'Size', 'Gzipped', 'When it loads'], dist.map((d) => [d.file, kb(d.bytes), kb(d.gzip), ({ 'content.js': 'injected into a shop tab when the panel reads it or a run opens a page', 'sidepanel.js': 'the panel page', 'background.js': 'the service worker', 'picker.js': 'only when the user presses Pick' } as Record<string, string>)[d.file] ?? ''])) : 'extension/dist is missing: run `npm run build:extension` first.'}

### Reading one page (median of 5, Node, after warm-up)

${table(['Page', 'Time'], times.map((t) => [t.id, ms(t.medianMs)]))}

The slowest pages are the saved marketplace pages (1–2 MB of HTML). In the browser the content script also serialises the live DOM first.

### Exports (Node, synthetic rows with 8 photos each)

${table(['Rows', 'Excel build', 'Excel size', 'JSON build', 'Media ZIP file list', 'List build'], bench.map((b) => [b.items, ms(b.xlsxMs), `${b.xlsxKb} KB`, ms(b.jsonMs), b.mediaJobs, ms(b.mediaMs)]))}

### A ${perf?.products ?? 300}-product run

${perf ? `${table(['Measure', 'Value'], [
    ['Products collected', `${perf.collected} of ${perf.products} (${perf.listingPages} listing pages, ${perf.concurrency} at a time, ${perf.pauseSeconds} s pause)`],
    ['Rows with a wrong name, price, SKU or photo count', String(perf.wrongRows)],
    ['Failures', String(perf.failed)],
    ['Duration', `${perf.seconds} s (${perf.productsPerMinute} products / minute)`],
    ['Most tabs open at one time (sampled every 5 s)', String(perf.maxTabs)],
    ['Browser memory, all processes', `${perfBase?.browserMb ?? '–'} MB before, ${perfPeak?.browserMb ?? '–'} MB peak`],
    ['Browser memory by third of the run (average)', thirds(e2e.perf?.samples ?? [])],
    ['Panel JavaScript heap', `${perfBase?.panelHeapMb ?? '–'} MB before, ${perfPeak?.panelHeapMb ?? '–'} MB peak`],
    ['Service worker JavaScript heap', perfPeak?.workerHeapMb ? `${perfBase?.workerHeapMb} MB before, ${perfPeak.workerHeapMb} MB peak` : 'not exposed to scripts in a service worker'],
    ['Stored list (chrome.storage.local)', `${perf.storageKb} KB`],
  ])}

A local shop generated by \`extension/e2e/perf-run.cjs\` (JSON-LD product pages, three photos each), so the figures describe the extension, not a shop's server. Run on ${String(e2e.perf?.ranAt ?? '').slice(0, 10)}.` : 'Not run yet: `npm run e2e:perf`.'}
${longRuns(e2e)}

## Known gaps

${[...gaps,
    '**JSON-LD ProductGroup** is read since 1.6.0 (product fields from the group, variants from hasVariant) but only checked by unit tests (test/variants.test.ts): no saved real shop page with a ProductGroup is in the library yet.',
    '**Marketplaces are not in the automated browser checks**: Amazon serves an error page to automated browsers and Flipkart / Amazon terms forbid automated access; their saved pages are in the fixture library.',
    `**Library size**: ${cases.length} pages. Every new shop class, and every bug found on a real shop, should add a page here (gate 7).`,
  ].map((g) => `- ${g}`).join('\n')}

## Regression registry (gate 7)

${ev.regressions.length} bugs are registered in \`test/regressions.json\`, each with the test that guards it; ${ev.regressions.filter((r) => r.present).length} of those tests exist.

${table(['Bug', 'Fixed in', 'Guarded by'], ev.regressions.map((r) => [r.bug, r.fixedIn, `${r.present ? '' : '**missing** '}\`${r.file}\`: ${r.test}`]))}

## Regenerating

\`\`\`bash
npm run build:extension
npm run e2e            # browser checks on the local demo shops
npm run e2e:perf       # optional: the ${perf?.products ?? 300}-product run
npm run quality        # this report; add -- --update-baseline after an intended improvement
\`\`\`
`;

  writeFileSync(path.join(DOCS, '07-quality-report.md'), md);
  const slim = { ...ev, results: ev.results.map(({ items: _items, ...r }) => r) };
  writeFileSync(path.join(QUALITY, 'report.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), version: manifest.version, evaluation: slim, timings: times, bundles: dist, exports: bench }, null, 2)}\n`);
  const failing = ev.gates.filter((g) => g.failures.length).map((g) => g.gate);
  console.log(`wrote docs/07-quality-report.md (${cases.length} pages; gates failing: ${failing.length ? failing.join(', ') : 'none'}; browser checks failing: ${e2eFailed.length})${update ? '; baseline updated' : ''}`);
}

main().catch((err) => { console.error(err); process.exit(1); });
