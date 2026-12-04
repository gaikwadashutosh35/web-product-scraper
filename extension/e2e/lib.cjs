// Shared helpers for the extension's end-to-end checks (Phase 6). Everything runs locally: a small static server
// serves the scraper folder (demo shops under extension-harness/), and Chromium loads the real unpacked extension
// from extension/ (its manifest already grants http://localhost/*). No marketplace is contacted.
//
//   npm run build:extension && npm run e2e          dynamic listings + teaching (about 2 minutes)
//   npm run e2e:perf                                 a 300-product run with memory samples (about 6 minutes)
const { chromium } = require('playwright');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const EXTENSION = path.join(ROOT, 'extension');
const RESULTS = path.join(ROOT, 'docs', 'quality', 'e2e-results.json');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.cjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.css': 'text/css' };

/** Serve `root` on a free localhost port. Query strings are ignored, so ?page=2 serves the same file. */
function serve(root = ROOT) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      let file = path.join(root, rel);
      if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html'); // /demo-shop/ → its index.html, like the live site
      if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({ base: `http://localhost:${port}`, port, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

/** Chromium with the real extension loaded, in a throw-away profile. */
async function launch(name) {
  if (!fs.existsSync(path.join(EXTENSION, 'dist', 'content.js'))) throw new Error('extension/dist is missing: run npm run build:extension first');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), `wps-e2e-${name}-`));
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: false,
    args: ['--headless=new', `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`, '--window-size=1300,900'],
    viewport: { width: 1300, height: 900 },
  });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
  const extId = new URL(sw.url()).host;
  // 1.9.0: the tables open as a compact list by default; these checks read the full table
  await sw.evaluate(() => chrome.storage.local.set({ gridMode: 'table' }));
  return {
    ctx,
    sw,
    extId,
    async close() { await ctx.close(); fs.rmSync(profile, { recursive: true, force: true }); },
  };
}

/** Open a shop page and the side panel (window mode) pinned to its tab; resolves once the panel has read the page. */
async function openPanel(env, url) {
  const shop = await env.ctx.newPage();
  await shop.goto(url, { waitUntil: 'domcontentloaded' });
  const tabId = await until(() => env.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id ?? null, shop.url()), { what: `a tab for ${url}` });
  const panel = await env.ctx.newPage();
  const errors = [];
  panel.on('pageerror', (e) => errors.push(e.message));
  await panel.goto(`chrome-extension://${env.extId}/sidepanel.html?window=1&tab=${tabId}`);
  await settled(panel, shop.url());
  return { shop, panel, tabId, errors };
}

/**
 * Wait until the panel has finished reading `url`: it shows that address, no read is in progress (#grid1 loses
 * .loading only after the teach section is redrawn) and it is not waiting to read a still-empty page again.
 */
const settled = (panel, url, timeoutMs = 30000) => until(() => panel.evaluate((u) => {
  const st = document.getElementById('status').textContent.trim();
  return document.getElementById('page').textContent.trim() === u && !document.getElementById('grid1').classList.contains('loading')
    && st !== 'Reading the page…' && !st.startsWith('Waiting for this page') ? st : null;
}, url), { timeoutMs, what: `the panel to read ${url}` });

/** 1.9.0: the panel shows one step at a time (1 Products, 2 Scrape, 3 List, 4 Download, and Settings): open the one a check works in. */
const show = (panel, view) => until(() => panel.evaluate((v) => {
  const id = { page: 'tab-page', scrape: 'tab-scrape', list: 'tab-list', download: 'tab-download', settings: 'open-settings' }[v];
  if (document.body.dataset.view !== v) document.getElementById(id).click(); // the panel may still be starting: tried again
  return document.body.dataset.view === v;
}, view), { stepMs: 200, what: `the ${view} view` });

/** 1.9.0: pressing Scrape while the list has products asks "Clear and scrape again" / "Add to the list": answer it when asked. */
const answerScrapeAgain = async (panel, label = 'Add to the list') => {
  const asked = await until(() => panel.evaluate(() => document.getElementById('modal').open && /already has products/.test(document.getElementById('modal-title').textContent)), { timeoutMs: 1500, stepMs: 150 }).catch(() => false);
  if (asked) await panel.locator('#modal-actions button', { hasText: label }).click();
};

const status = (panel) => panel.evaluate(() => document.getElementById('status').textContent.trim());
/** Rows the page table holds (all its pages: the table shows 25 at a time). */
const rows = (panel) => panel.evaluate(() => Number(document.getElementById('grid1').dataset.total ?? 0));

/** A named check. The name is what test/regressions.json refers to, so keep it stable. */
function suite(name) {
  const checks = [];
  return {
    async check(title, fn) {
      const started = Date.now();
      try {
        const detail = await fn();
        checks.push({ title, ok: true, ms: Date.now() - started, detail: detail ?? null });
        console.log(`  ✓ ${title}${detail ? `  (${typeof detail === 'string' ? detail : JSON.stringify(detail)})` : ''}`);
      } catch (err) {
        checks.push({ title, ok: false, ms: Date.now() - started, detail: err instanceof Error ? err.message : String(err) });
        console.log(`  ✗ ${title}\n      ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    save(extra = {}) {
      fs.mkdirSync(path.dirname(RESULTS), { recursive: true });
      const all = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, 'utf8')) : {};
      all[name] = { ranAt: new Date().toISOString(), checks, ...extra };
      fs.writeFileSync(RESULTS, `${JSON.stringify(all, null, 2)}\n`);
      return checks.every((c) => c.ok);
    },
  };
}

function expectEqual(actual, expected, what) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${what}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

async function until(fn, { timeoutMs = 15000, stepMs = 250, what = 'condition' } = {}) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}

module.exports = { ROOT, EXTENSION, RESULTS, serve, launch, openPanel, settled, status, show, answerScrapeAgain, rows, suite, expectEqual, until };
