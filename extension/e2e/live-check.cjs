// Live check (not part of npm run e2e: real shops change every day): the built extension on real shop pages.
//   npm run build:extension && node extension/e2e/live-check.cjs [report-dir]
//   LIVE_EXT=<unpacked extension folder> checks another build (e.g. extension-store/test-1.9.0); LIVE_N=<products> sets
//   the size of the Full scrape (3 by default); the scrape's own time is in run.seconds.
// Per shop: read one listing page (rows, and how many rows have name, price, list price, SKU, photo), run a Full
// scrape of 3 products from it with the default 3-second pause, then read one product page. About 5 page loads per
// shop, one shop at a time. A temporary copy of the extension has every site allowed (as if "Allow this site" had been
// pressed). No logins, nothing hidden about the browser: a shop that shows a robot check is reported as blocked.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { EXTENSION, show, until } = require('./lib.cjs');

const SITES = [
  { name: 'Allbirds', kind: 'Shopify', list: 'https://www.allbirds.com/collections/mens' },
  { name: 'Gymshark', kind: 'Shopify', list: 'https://www.gymshark.com/collections/t-shirts-tops/mens' },
  { name: 'Bombay Shaving Company', kind: 'Shopify', list: 'https://www.bombayshavingcompany.com/collections/all' },
  { name: 'Snitch', kind: 'Shopify', list: 'https://www.snitch.co.in/collections/shirts' },
  { name: 'boAt', kind: 'Shopify', list: 'https://www.boat-lifestyle.com/collections/true-wireless-earbuds' },
  { name: 'Amazon.in', kind: 'Marketplace', list: 'https://www.amazon.in/s?k=steel+water+bottle' },
  { name: 'Flipkart', kind: 'Marketplace', list: 'https://www.flipkart.com/search?q=steel+water+bottle' },
  { name: 'Myntra', kind: 'Marketplace', list: 'https://www.myntra.com/men-tshirts' },
  { name: 'Nykaa', kind: 'Marketplace', list: 'https://www.nykaa.com/search/result/?q=lipstick' },
  { name: 'Meesho', kind: 'Marketplace', list: 'https://www.meesho.com/search?q=kurti' },
  { name: 'Decathlon India', kind: 'Retailer', list: 'https://www.decathlon.in/search?query=water%20bottle' },
  { name: 'IKEA India', kind: 'Retailer', list: 'https://www.ikea.com/in/en/search/?q=mug' },
];
const BLOCK = /captcha|are you a robot|not a robot|verify you are (a )?human|access denied|unusual traffic|request blocked|pardon our interruption|bot detection/i;
const OUT = process.argv[2] || path.join(__dirname, '..', '..', 'docs', 'live-check');
const LIVE_N = Number(process.env.LIVE_N || 3);

/** A copy of the built extension with every site allowed, so no permission prompt waits for a click. */
function extensionCopy() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wps-live-ext-'));
  const src = process.env.LIVE_EXT || EXTENSION;
  for (const f of ['sidepanel.html', 'catalogue.html']) fs.copyFileSync(path.join(src, f), path.join(dir, f));
  for (const d of ['dist', 'icons', '_locales', 'website']) if (fs.existsSync(path.join(src, d))) fs.cpSync(path.join(src, d), path.join(dir, d), { recursive: true });
  const m = JSON.parse(fs.readFileSync(path.join(src, 'manifest.json'), 'utf8'));
  m.host_permissions = ['https://*/*', 'http://*/*'];
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m, null, 2));
  return dir;
}

async function launchLive() {
  const ext = extensionCopy();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'wps-live-'));
  const ctx = await chromium.launchPersistentContext(profile, { headless: false, args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1300,900'], viewport: { width: 1300, height: 900 } });
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
  await sw.evaluate(() => chrome.storage.local.set({ gridMode: 'table' }));
  return { ctx, sw, extId: new URL(sw.url()).host, async close() { await ctx.close(); fs.rmSync(profile, { recursive: true, force: true }); fs.rmSync(ext, { recursive: true, force: true }); } };
}

/** The rows on the page table's first page, by column label (photos: whether the cell holds a picture). */
const tableRows = (panel) => panel.evaluate(() => {
  const heads = [...document.querySelectorAll('#grid1 thead th')].map((th) => th.querySelector('span')?.textContent.trim() ?? '');
  return [...document.querySelectorAll('#grid1 tbody tr')].map((tr) => Object.fromEntries(heads.map((h, i) => [h, h === 'image' ? (tr.cells[i]?.querySelector('img') ? 'yes' : '') : (tr.cells[i]?.textContent.trim() ?? '')]).filter(([h]) => h)));
});
/** Wait until the panel is idle: not reading, and the same status twice in a row (shops that rewrite their address or
 * load late make the panel read again, so an exact address is not waited for). */
const idle = (panel, timeoutMs = 60000) => {
  let last = null;
  return until(async () => {
    const st = await panel.evaluate(() => (document.getElementById('grid1').classList.contains('loading') ? '' : document.getElementById('status').textContent.trim()));
    const ok = st && !/^Reading the page|^Waiting for this page|^Starting/.test(st) && st === last;
    last = st;
    return ok ? st : null;
  }, { timeoutMs, stepMs: 1500, what: 'the panel to finish reading' });
};

/** The shop page and the panel pinned to its tab, once the panel is idle. */
async function openLive(env, url) {
  const shop = await env.ctx.newPage();
  await shop.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const tabId = await until(() => env.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id ?? null, shop.url()), { what: 'the shop tab' });
  const panel = await env.ctx.newPage();
  await panel.goto(`chrome-extension://${env.extId}/sidepanel.html?window=1&tab=${tabId}`);
  await idle(panel).catch(() => undefined);
  return { shop, panel };
}
/** The run as the extension's worker has it. */
const crawl = (panel) => panel.evaluate(() => chrome.runtime.sendMessage({ type: 'crawl-status' }));

const fill = (rows, key) => (rows.length ? `${rows.filter((r) => r[key]).length}/${rows.length}` : '-');

async function checkSite(env, site) {
  const r = { ...site, listing: null, run: null, product: null, notes: [] };
  let panel, shop;
  try {
    ({ panel, shop } = await openLive(env, site.list).catch(async (err) => { r.notes.push(`listing not read: ${err.message.split('\n')[0]}`); return { panel: null, shop: null }; }));
    if (!panel) return r;
    const pageText = await shop.evaluate(() => `${document.title} ${document.body?.innerText?.slice(0, 3000) ?? ''}`).catch(() => '');
    if (BLOCK.test(pageText)) { r.blocked = true; r.notes.push('the shop showed a robot check / blocked the test browser'); }
    const status = await panel.evaluate(() => document.getElementById('status').textContent.trim());
    const total = await panel.evaluate(() => Number(document.getElementById('grid1').dataset.total ?? 0));
    const rows = await tableRows(panel);
    r.listing = { url: shop.url(), status, total, name: fill(rows, 'name'), price: fill(rows, 'price'), mrp: fill(rows, 'mrp'), sku: fill(rows, 'sku'), photo: fill(rows, 'image'), sample: rows.slice(0, 3).map((x) => `${x.name ?? '?'} · ${x.price ?? '-'}${x.mrp ? ` (MRP ${x.mrp})` : ''}`) };
    fs.mkdirSync(OUT, { recursive: true });
    await panel.setViewportSize({ width: 420, height: 860 });
    await panel.screenshot({ path: path.join(OUT, `${site.name.replace(/[^\w]+/g, '-').toLowerCase()}-listing.png`) });
    await panel.setViewportSize({ width: 1300, height: 900 });
    const productUrl = rows.map((x) => x['product url']).find((u) => /^https?:/.test(u ?? ''));

    // a Full scrape of 3 products from this page
    if (total > 0 && !r.blocked) {
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await idle(panel).catch(() => undefined);
      await panel.evaluate((N) => {
        document.getElementById('pages-this')?.click();
        const f = document.getElementById('follow'); if (!f.disabled) { f.checked = true; f.dispatchEvent(new Event('change')); }
        const m = document.getElementById('count-max'); m.checked = true; m.dispatchEvent(new Event('change'));
        const n = document.getElementById('max-products'); n.value = String(N); n.dispatchEvent(new Event('input'));
        document.getElementById('skip-existing').checked = false;
      }, LIVE_N);
      await show(panel, 'scrape'); // the Scrape button is in step 2 (1.9.0)
      const runStart = Date.now();
      await panel.click('#start');
      // the list may hold the previous shop's products: start with this shop only
      const asked = await until(() => panel.evaluate(() => document.getElementById('modal').open), { timeoutMs: 3000, stepMs: 300, what: 'a question' }).catch(() => false);
      if (asked) await panel.locator('#modal-actions button', { hasText: 'Clear and start' }).click();
      const st = await until(async () => { const s = await crawl(panel); return s && !s.running && (s.items.length || s.failed.length) ? s : null; }, { timeoutMs: 300000, stepMs: 1500, what: 'the N-product run' }).catch(() => null);
      if (!st) {
        const s = await crawl(panel).catch(() => null);
        const shown = await panel.evaluate(() => document.getElementById('status').textContent.trim());
        r.notes.push(`the N-product run did not finish in 300 s (${s ? `${s.running ? 'running' : 'not running'}, ${s.items.length} items, "${s.message}"` : 'no state'}; panel: ${shown})`);
      }
      else r.run = { seconds: Math.round((Date.now() - runStart) / 100) / 10, message: st.message, items: st.items.slice(0, 3).map((i) => ({ name: i.name, price: i.price, mrp: i.mrp, sku: i.sku, photos: i.images.length, detail: i.detail })), failed: st.failed.map((f) => f.error).slice(0, 3) };
    }

    // one product page
    if (productUrl && !r.blocked) {
      await shop.goto(productUrl, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch((e) => r.notes.push(`product page: ${e.message.split('\n')[0]}`));
      await idle(panel, 45000).catch(() => null);
      const p = await panel.evaluate(() => ({ status: document.getElementById('status').textContent.trim(), name: document.getElementById('name').value, price: document.getElementById('price').value, mrp: document.getElementById('mrp').value, sku: document.getElementById('sku').value, brand: document.getElementById('brand').value, photos: document.querySelectorAll('#images label').length }));
      r.product = { url: shop.url(), ...p };
      const ptext = await shop.evaluate(() => `${document.title} ${document.body?.innerText?.slice(0, 3000) ?? ''}`).catch(() => '');
      if (BLOCK.test(ptext)) r.notes.push('robot check on the product page');
    } else if (!r.blocked) r.notes.push('no product link found on the listing');
  } catch (err) {
    r.notes.push(`error: ${err.message.split('\n')[0]}`);
  } finally {
    await panel?.close().catch(() => undefined);
    await shop?.close().catch(() => undefined);
  }
  return r;
}

(async () => {
  const env = await launchLive();
  const results = [];
  try {
    // LIVE_ONLY="IKEA India,Decathlon India" checks just those shops
    const only = process.env.LIVE_ONLY ? process.env.LIVE_ONLY.split(',').map((x) => x.trim()) : null;
    for (const site of SITES.filter((x) => !only || only.includes(x.name))) {
      const t = Date.now();
      const r = await checkSite(env, site);
      r.seconds = Math.round((Date.now() - t) / 1000);
      results.push(r);
      console.log(JSON.stringify(r));
    }
  } finally {
    await env.close();
  }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`done: ${results.length} shops → ${path.join(OUT, 'results.json')}`);
})().catch((e) => { console.error(e); process.exit(1); });
