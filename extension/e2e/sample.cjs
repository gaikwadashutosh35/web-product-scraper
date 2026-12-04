// End-to-end: the sample shop on the website (1.6.1). The extension reads it with no "Teach this site" profile, and
// an empty page offers it: "Try it on a sample shop" loads it in the same tab, where Chrome asks to allow the site.
// The site folder is served locally, and the live webproductscraper.com addresses are routed to the same files.
const fs = require('fs');
const path = require('path');
const { ROOT, serve, launch, openPanel, settled, status, show, answerScrapeAgain, rows, suite, expectEqual, until } = require('./lib.cjs');

const SITE = path.join(ROOT, 'extension-store', 'landing-site');
const LIVE = 'https://webproductscraper.com';

async function main() {
  const s = suite('the sample shop');
  console.log('the sample shop');
  const server = await serve(SITE);
  const env = await launch('sample');
  // the button opens the live address: answer it from the local copy, so no request leaves the machine
  await env.ctx.route(`${LIVE}/**`, (route) => {
    const rel = new URL(route.request().url()).pathname;
    let file = path.join(SITE, rel);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
    return route.fulfill({ status: 200, contentType: file.endsWith('.html') ? 'text/html; charset=utf-8' : undefined, body: fs.readFileSync(file) });
  });
  try {
    await s.check('the sample shop is read without help: 6 products a page, 2 pages, prices and list prices', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/demo-shop/`);
      const st = await status(panel);
      if (!/Collection page: 6 products/.test(st)) throw new Error(`status: ${st}`);
      expectEqual(await rows(panel), 6, 'rows');
      const text = await panel.evaluate(() => document.body.textContent); // "2 pages" is under Scrape settings since 1.9.0
      for (const want of ['White Leather Sneakers', 'Over-Ear Headphones', 'Northwind', '2499', '3999', '2 pages']) if (!text.includes(want)) throw new Error(`panel text lacks "${want}"`);
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return st;
    });

    await s.check('a sample product page: price, list price, SKU, brand, rating and three photos', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/demo-shop/white-leather-sneakers/`);
      const st = await status(panel);
      if (!/product/i.test(st)) throw new Error(`status: ${st}`);
      const text = await panel.evaluate(() => document.body.innerText);
      for (const want of ['White Leather Sneakers', 'YS-001', 'Your Shop', '2499', '3999', '4.6']) if (!text.includes(want)) throw new Error(`panel text lacks "${want}"`);
      const photos = await panel.evaluate(() => new Set([...document.querySelectorAll('#product-edit img')].map((i) => i.src)).size);
      if (photos < 3) throw new Error(`photos: ${photos}`);
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `${st} · ${photos} photos`;
    });

    await s.check('a Full run marks each product\'s card on the shop page while it is read, and takes the marks away at the end', async () => {
      // an address of its own: the first check's /demo-shop/ tab is still open, and the panel takes the first tab with its address
      const { panel, shop, errors } = await openPanel(env, `${server.base}/demo-shop/?marks=1`);
      // every mark the shop page gets, as it happens
      await shop.evaluate(() => {
        window.__marks = new Set();
        new MutationObserver((ms) => { for (const m of ms) { const v = m.target.getAttribute('data-wps-mark'); if (v) window.__marks.add(v); } }).observe(document.body, { attributes: true, subtree: true, attributeFilter: ['data-wps-mark'] });
      });
      await show(panel, 'scrape');
      await panel.evaluate(() => { const f = document.getElementById('follow'); f.checked = true; f.dispatchEvent(new Event('change')); document.getElementById('delay').value = '1'; document.getElementById('skip-existing').checked = false; });
      const before = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state?.at ?? 0);
      await panel.click('#start'); await answerScrapeAgain(panel);
      await until(() => env.sw.evaluate(async (t) => { const st = (await chrome.storage.local.get('state')).state; return st && !st.running && (st.at ?? 1) !== t && st.done >= 6; }, before), { timeoutMs: 120000, what: 'the Full run' });
      const seen = await until(async () => { const r = await shop.evaluate(() => ({ marks: [...window.__marks].sort(), left: document.querySelectorAll('[data-wps-mark]').length })); return r.left === 0 && r.marks.length ? r : null; }, { timeoutMs: 5000, what: 'the marks to go' }).catch(() => shop.evaluate(() => ({ marks: [...window.__marks].sort(), left: document.querySelectorAll('[data-wps-mark]').length })));
      expectEqual(seen, { marks: ['done', 'reading'], left: 0 }, 'marks on the shop page');
      expectEqual(errors, [], 'panel errors');
      await panel.close(); await shop.close();
      return `marks seen: ${seen.marks.join(', ')}; none left`;
    });

    await s.check('a Full run and then a Quick run of the same page keep one row per product (the same address either way)', async () => {
      const { panel, shop, errors } = await openPanel(env, `${server.base}/demo-shop/?modes=1`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      const runOnce = async (how) => {
        await show(panel, 'scrape');
        await panel.evaluate((how) => { const h = document.getElementById(how); h.checked = true; h.dispatchEvent(new Event('change')); document.getElementById('delay').value = '1'; document.getElementById('skip-existing').checked = false; }, how);
        const state = () => env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
        await panel.click('#start'); await answerScrapeAgain(panel);
        // a run can end with the same message as the one before: wait for it to start, then to stop
        await until(async () => (await state())?.running || null, { timeoutMs: 15000, stepMs: 100, what: `the ${how} run to start` }).catch(() => null);
        return until(async () => { const st = await state(); return st && !st.running && st.done >= 6 ? st : null; }, { timeoutMs: 120000, what: `the ${how} run` });
      };
      const full = await runOnce('follow');
      const quick = await runOnce('how-quick');
      expectEqual([full.items.length, quick.items.length], [6, 6], 'products in the list after Full, then Quick');
      expectEqual(quick.items.filter((it) => it.change === 'new').length, 0, 'none marked new');
      expectEqual(errors, [], 'panel errors');
      await panel.close(); await shop.close();
      return `${quick.items.length} rows · ${quick.message}`;
    });

    await s.check('an empty page offers the sample shop; it opens in the same tab, where Chrome asks to allow the site', async () => {
      const { panel, tabId, errors } = await openPanel(env, `${server.base}/uninstall/`);
      await until(() => panel.evaluate(() => !!document.getElementById('sample-shop')), { what: 'the sample shop button' });
      await panel.click('#sample-shop');
      const url = await until(() => env.sw.evaluate(async (id) => { const t = await chrome.tabs.get(id); return /demo-shop/.test(t.url ?? '') ? t.url : null; }, tabId), { what: 'the tab to load the sample shop' });
      if (!url.startsWith(`${LIVE}/demo-shop/`)) throw new Error(`tab url: ${url}`);
      const allow = await until(() => panel.evaluate(() => (document.getElementById('allow').hidden ? null : document.getElementById('allow').textContent.trim())), { what: 'Chrome to ask to allow the site' });
      if (!/Chrome asks once per site/.test(allow)) throw new Error(`allow bar: ${allow}`);
      expectEqual(await panel.evaluate(() => !!document.getElementById('sample-shop')), false, 'no sample button while a site waits to be allowed');
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `${url} · "${allow.replace(/\s+/g, ' ')}"`;
    });
  } finally {
    await env.close();
    await server.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
