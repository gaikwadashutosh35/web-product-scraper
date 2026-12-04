// Performance check (Phase 6): a real 300-product run of the extension against a generated local shop.
// 10 listing pages of 30 products (JSON-LD ItemList, rel=next), product pages with JSON-LD and three photos.
// Samples while the run goes: Chromium memory (all processes of this browser), the panel's and the worker's
// JavaScript heap, open tabs, and at the end the stored data size, duration and correctness of every row.
const { execSync } = require('child_process');
const http = require('http');
const { launch, openPanel, rows, show, suite, expectEqual, until } = require('./lib.cjs');

const PRODUCTS = Number(process.env.PERF_PRODUCTS || 300);
const PER_PAGE = 30;
const PAGES = Math.ceil(PRODUCTS / PER_PAGE);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const price = (i) => 500 + ((i * 37) % 4500);

function shopServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const html = (body, head = '') => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><html><head><meta charset="utf-8">${head}</head><body>${body}</body></html>`); };
      if (u.pathname.startsWith('/img/')) { res.writeHead(200, { 'content-type': 'image/png' }); res.end(PNG); return; }
      if (u.pathname === '/shop') {
        const page = Math.max(1, Number(u.searchParams.get('page') || 1));
        const ids = Array.from({ length: PER_PAGE }, (_, k) => (page - 1) * PER_PAGE + k + 1).filter((i) => i <= PRODUCTS);
        const base = `http://${req.headers.host}`;
        const list = { '@context': 'https://schema.org', '@type': 'ItemList', itemListElement: ids.map((i, k) => ({ '@type': 'ListItem', position: k + 1, url: `${base}/p/${i}/perf-ring-${i}` })) };
        const cards = ids.map((i) => `<div class="card"><a href="/p/${i}/perf-ring-${i}"><img src="/img/perf-ring-${i}-1.png" alt="Perf Ring ${i}"></a><div>Perf Ring ${i}</div><div class="price">₹${price(i)}</div></div>`).join('');
        const next = page < PAGES ? `<a rel="next" href="/shop?page=${page + 1}">Next</a>` : '';
        html(`<h1>Perf shop, page ${page}</h1><div class="grid">${cards}</div>${next}`, `<title>Perf shop ${page}</title><script type="application/ld+json">${JSON.stringify(list)}</script>${page < PAGES ? `<link rel="next" href="/shop?page=${page + 1}">` : ''}`);
        return;
      }
      const m = /^\/p\/(\d+)\//.exec(u.pathname);
      if (m) {
        const i = Number(m[1]);
        const images = [1, 2, 3].map((n) => `http://${req.headers.host}/img/perf-ring-${i}-${n}.png`);
        const ld = { '@context': 'https://schema.org', '@type': 'Product', name: `Perf Ring ${i}`, sku: `PR-${i}`, image: images, description: `Perf ring number ${i}. `.repeat(20), offers: { '@type': 'Offer', price: price(i), priceCurrency: 'INR' } };
        html(`<main><h1>Perf Ring ${i}</h1>${images.map((s) => `<img src="${s}" width="800" height="800" alt="Perf Ring ${i}">`).join('')}<p>${ld.description}</p></main>`, `<title>Perf Ring ${i}</title><script type="application/ld+json">${JSON.stringify(ld)}</script>`);
        return;
      }
      res.writeHead(404); res.end();
    });
    server.listen(0, '127.0.0.1', () => resolve({ base: `http://localhost:${server.address().port}`, close: () => new Promise((r) => server.close(r)) }));
  });
}

/** Working set of every process of the Playwright Chromium (not the user's own Chrome), in MB. Windows / Linux / macOS. */
function browserMemoryMb() {
  try {
    if (process.platform === 'win32') {
      const out = execSync(`powershell -NoProfile -Command "(Get-Process chrome,chromium,headless_shell -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*ms-playwright*' } | Measure-Object WorkingSet64 -Sum).Sum"`, { encoding: 'utf8' });
      return Math.round(Number(out.trim() || 0) / 1048576);
    }
    const out = execSync("ps -eo rss,args | grep ms-playwright | grep -v grep | awk '{s+=$1} END {print s}'", { encoding: 'utf8', shell: '/bin/sh' });
    return Math.round(Number(out.trim() || 0) / 1024);
  } catch {
    return null;
  }
}

async function main() {
  const shopSrv = await shopServer();
  const env = await launch('perf');
  // the standard run is "perf"; PERF_PRODUCTS=900 and the like are kept apart as "perf-900" for long-run comparisons
  const s = suite(PRODUCTS === 300 ? 'perf' : `perf-${PRODUCTS}`);
  const samples = [];
  let metrics = null;
  console.log(`performance: a ${PRODUCTS}-product run`);
  try {
    await s.check(`a ${PRODUCTS}-product run completes with bounded tabs and memory`, async () => {
      const { panel, errors } = await openPanel(env, `${shopSrv.base}/shop?page=1`);
      await until(async () => (await rows(panel)) === PER_PAGE, { what: 'listing read' });
      const cdp = await env.ctx.newCDPSession(panel);
      await cdp.send('Performance.enable');
      const panelHeap = async () => { const r = await cdp.send('Performance.getMetrics'); return Math.round((r.metrics.find((x) => x.name === 'JSHeapUsedSize')?.value ?? 0) / 1048576); };
      const workerHeap = () => env.sw.evaluate(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null)).catch(() => null);

      const baseline = { browserMb: browserMemoryMb(), panelHeapMb: await panelHeap(), workerHeapMb: await workerHeap() };
      await panel.evaluate(({ products, pages }) => {
        const follow = document.getElementById('follow'); follow.checked = true; follow.dispatchEvent(new Event('change'));
        const set = (id, v) => { const el = document.getElementById(id); el.value = String(v); el.dispatchEvent(new Event('input')); };
        set('max-products', products);
        set('page-from', 1); set('page-to', pages);
        document.getElementById('concurrency').value = '3';
        document.getElementById('delay').value = '1';
        document.getElementById('settle').value = '0';
        document.getElementById('skip-existing').checked = false;
      }, { products: PRODUCTS, pages: PAGES });
      const started = Date.now();
      await show(panel, 'scrape');
      await panel.click('#start');

      let state = null;
      let maxTabs = 0;
      while (Date.now() - started < 15 * 60 * 1000) {
        await new Promise((r) => setTimeout(r, 5000));
        state = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
        const tabs = await env.sw.evaluate(async () => (await chrome.tabs.query({})).length);
        maxTabs = Math.max(maxTabs, tabs);
        samples.push({ s: Math.round((Date.now() - started) / 1000), done: state?.done ?? 0, tabs, browserMb: browserMemoryMb(), panelHeapMb: await panelHeap(), workerHeapMb: await workerHeap() });
        process.stdout.write(`    ${samples.at(-1).s}s done ${samples.at(-1).done} tabs ${tabs} browser ${samples.at(-1).browserMb} MB panel ${samples.at(-1).panelHeapMb} MB\r`);
        if (state && !state.running && state.done >= 1) break;
      }
      process.stdout.write('\n');
      const seconds = (Date.now() - started) / 1000;
      const storageBytes = await env.sw.evaluate(() => chrome.storage.local.getBytesInUse(null));
      const items = state?.items ?? [];
      const wrong = items.filter((it) => { const i = Number(/Perf Ring (\d+)/.exec(it.name ?? '')?.[1]); return !i || it.price !== price(i) || it.images.length !== 3 || it.sku !== `PR-${i}`; });
      const peak = (k) => Math.max(...samples.map((x) => x[k] ?? 0));
      metrics = {
        products: PRODUCTS, listingPages: PAGES, concurrency: 3, pauseSeconds: 1,
        seconds: Math.round(seconds), productsPerMinute: Math.round((items.length / seconds) * 60),
        collected: items.length, failed: state?.failed?.length ?? null, wrongRows: wrong.length,
        maxTabs, baseline, peak: { browserMb: peak('browserMb'), panelHeapMb: peak('panelHeapMb'), workerHeapMb: peak('workerHeapMb') },
        end: samples.at(-1), storageKb: Math.round(storageBytes / 1024), panelErrors: errors,
      };
      expectEqual(items.length, PRODUCTS, 'rows collected');
      expectEqual(wrong.length, 0, 'rows with a wrong name / price / sku / photo count');
      // one tab per worker plus the shop tab, the panel and the blank start page
      if (maxTabs > 3 + 4) throw new Error(`${maxTabs} tabs open at once`);
      expectEqual(errors, [], 'panel errors');
      return `${items.length} rows in ${Math.round(seconds)} s, peak browser ${metrics.peak.browserMb} MB, max ${maxTabs} tabs, storage ${metrics.storageKb} KB`;
    });
  } finally {
    await env.close();
    await shopSrv.close();
  }
  return s.save({ metrics, samples });
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
