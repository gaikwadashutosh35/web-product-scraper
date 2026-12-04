// End-to-end (1.3, 1.4): the tables' search, column filters, sort, row removal with Undo, ticked rows (bulk remove,
// codes and exports), the Columns menu, paging, removed products skipped by a run, the price markup column and the
// PDF catalogue page. Real extension, the generated 5-product shop.
const { chromium } = require('playwright');
const { launch, openPanel, serve, show, suite, expectEqual, until } = require('./lib.cjs');
const { shopServer } = require('./pages.cjs');

async function main() {
  const shops = await shopServer();
  const env = await launch('table');
  // the catalogue page opens Chrome's print window on its own; record the call instead
  await env.ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
  const s = suite('table');
  console.log('tables: search, filters, sort, remove, markup, PDF');
  const { panel, errors } = await openPanel(env, `${shops.base}/shop`);
  // the rows on the table's current page (5-product shop: all of them)
  const names = (grid) => panel.evaluate((g) => [...document.querySelectorAll(`#grid${g} tbody tr`)].map((tr) => [...tr.cells].map((c) => c.textContent.trim()).find((t) => /^Item \d+$/.test(t)) ?? ''), grid);
  const header = (grid) => panel.evaluate((g) => [...document.querySelectorAll(`#grid${g} thead th`)].map((th) => th.querySelector('span')?.textContent.trim() ?? th.textContent.trim()), grid);
  const cellsOf = (grid, label) => panel.evaluate(([g, l]) => {
    const ths = [...document.querySelectorAll(`#grid${g} thead th`)];
    const i = ths.findIndex((th) => (th.querySelector('span')?.textContent.trim() ?? '').replace(/ [▲▼]$/, '') === l);
    return [...document.querySelectorAll(`#grid${g} tbody tr`)].map((tr) => tr.cells[i]?.textContent.trim() ?? '');
  }, [grid, label]);
  const state = () => env.sw.evaluate(async () => ({ items: ((await chrome.storage.local.get('state')).state?.items ?? []).map((i) => i.name), removed: (await chrome.storage.local.get('removed')).removed ?? [] }));

  try {
    await s.check('search and a price filter narrow the page table; Clear filters brings every row back', async () => {
      expectEqual(await names(1), ['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5'], 'rows at first');
      await panel.fill('#search1', 'item 3');
      expectEqual(await names(1), ['Item 3'], 'search');
      await panel.fill('#search1', '');
      await panel.locator('#grid1 thead th', { hasText: 'price' }).locator('.fx').click();
      await panel.fill('#fp-min', '103');
      expectEqual(await names(1), ['Item 3', 'Item 4', 'Item 5'], 'price from 103');
      const count = await panel.evaluate(() => document.getElementById('vcount1').textContent);
      expectEqual(count, 'Showing 3 of 5 · 1 filter on', 'count line');
      await panel.click('#fp-done');
      await panel.click('#clearview1');
      expectEqual(await names(1), ['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5'], 'after Clear filters');
      return count;
    });

    await s.check('sorting by price, highest first, renumbers the codes in the shown order', async () => {
      await show(panel, 'settings'); // the code prefix is a setting since 1.9.0
      await panel.fill('#code-prefix', 'XX');
      await show(panel, 'page');
      const sortBy = () => panel.locator('#grid1 thead th', { hasText: 'price' }).first().locator('span.sort').click();
      await sortBy(); await sortBy(); // up, then down
      expectEqual(await names(1), ['Item 5', 'Item 4', 'Item 3', 'Item 2', 'Item 1'], 'order');
      expectEqual(await cellsOf(1, 'code'), ['XX-001', 'XX-002', 'XX-003', 'XX-004', 'XX-005'], 'codes follow the order');
      await sortBy(); // off
      expectEqual(await names(1), ['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5'], 'sort off');
      return 'Item 5 = XX-001 when sorted high to low';
    });

    await s.check('removing a row hides it, Undo brings it back', async () => {
      await panel.locator('#grid1 tbody tr', { hasText: 'Item 2' }).locator('.rx').click();
      await until(async () => (await names(1)).length === 4, { what: 'four rows' });
      expectEqual(await names(1), ['Item 1', 'Item 3', 'Item 4', 'Item 5'], 'after removing Item 2');
      expectEqual(await cellsOf(1, 'code'), ['XX-001', 'XX-002', 'XX-003', 'XX-004'], 'codes without a gap');
      await panel.click('#undo1-go');
      await until(async () => (await names(1)).length === 5, { what: 'five rows again' });
      expectEqual((await state()).removed, [], 'nothing remembered after Undo');
      return 'Item 2 removed, then restored';
    });

    // 1.4: tick boxes, the bulk bar, exports of the ticked rows only, the Columns menu
    await s.check('ticked rows get the codes and the exports; Remove takes them all out, one Undo brings them back', async () => {
      const tick = (name) => panel.locator('#grid1 tbody tr', { hasText: name }).locator('td.tick input').check();
      await tick('Item 1'); await tick('Item 3');
      const bar = await panel.evaluate(() => ({ shown: !document.getElementById('bulk1').hidden, text: document.getElementById('bulk1-n').textContent }));
      expectEqual(bar, { shown: true, text: '2 ticked: only these are exported' }, 'bulk bar');
      expectEqual(await cellsOf(1, 'code'), ['XX-001', '', 'XX-002', '', ''], 'codes only on the ticked rows');
      const all = await panel.evaluate(() => { const b = document.querySelector('#grid1 thead th.tick input'); return { checked: b.checked, half: b.indeterminate }; });
      expectEqual(all, { checked: false, half: true }, 'page box half ticked');
      await panel.click('#bulk1-remove');
      await until(async () => (await names(1)).length === 3, { what: 'three rows' });
      expectEqual(await names(1), ['Item 2', 'Item 4', 'Item 5'], 'after removing the ticked rows');
      expectEqual(await panel.evaluate(() => document.getElementById('undo1-text').textContent), 'Removed: 2 products.', 'undo line');
      await panel.click('#undo1-go');
      await until(async () => (await names(1)).length === 5, { what: 'five rows again' });
      expectEqual(await names(1), ['Item 1', 'Item 2', 'Item 3', 'Item 4', 'Item 5'], 'back in place');
      expectEqual((await state()).removed, [], 'nothing remembered after Undo');
      expectEqual(await panel.evaluate(() => document.getElementById('bulk1').hidden), true, 'no ticks after Undo');
      return '2 ticked → XX-001, XX-002; removed together, one Undo';
    });

    await s.check('the Columns menu hides a column (and leaves it out of the data); ticking it brings it back', async () => {
      await panel.click('#cols1');
      await panel.locator('#cols-list label', { hasText: 'SKU' }).locator('input').uncheck();
      await until(async () => !(await header(1)).includes('sku'), { what: 'the sku column gone' });
      const kept = await panel.evaluate(async () => (await chrome.storage.sync.get('fields')).fields);
      expectEqual(kept.includes('sku'), false, 'sku left out of the kept fields');
      await panel.locator('#cols-list label', { hasText: 'SKU' }).locator('input').check();
      await until(async () => (await header(1)).includes('sku'), { what: 'the sku column back' });
      await panel.click('#cols-done');
      return 'sku hidden, then shown again';
    });

    await s.check('a removed product is skipped by the run and stays out of the list', async () => {
      await panel.locator('#grid1 tbody tr', { hasText: 'Item 4' }).locator('.rx').click();
      await until(async () => (await names(1)).length === 4, { what: 'four rows' });
      await panel.evaluate(() => {
        const f = document.getElementById('follow'); f.checked = false; f.dispatchEvent(new Event('change'));
        document.getElementById('delay').value = '1';
        document.getElementById('page-to').value = '1'; document.getElementById('page-to').dispatchEvent(new Event('input'));
      });
      await show(panel, 'scrape');
      await panel.click('#start'); // the panel then shows the list
      const st = await until(async () => { const x = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state); return x && !x.running && x.items.length ? x : null; }, { timeoutMs: 30000, what: 'the run' });
      const listed = st.items.map((i) => i.name).sort();
      expectEqual(listed, ['Item 1', 'Item 2', 'Item 3', 'Item 5'], 'scraped list');
      await until(async () => (await names(4)).length === 4, { what: 'the list grid' });
      return `run kept ${listed.length} of 5; Item 4 skipped`;
    });

    await s.check('removing from the scraped list, then Clear forgets the removed products', async () => {
      await panel.locator('#grid4 tbody tr', { hasText: 'Item 1' }).locator('.rx').click();
      await until(async () => (await names(4)).length === 3, { what: 'three rows in the list' });
      expectEqual((await state()).removed.length, 2, 'Item 4 and Item 1 remembered');
      await panel.click('#clear');
      await panel.locator('#modal-actions button', { hasText: 'Clear the list' }).click();
      await until(async () => (await state()).items.length === 0, { what: 'an empty list' });
      expectEqual((await state()).removed, [], 'removed products forgotten');
      await until(async () => (await names(1)).length === 5, { what: 'page table with all 5 again' });
      return 'list cleared, removed products forgotten';
    });

    await s.check('a 10% markup adds a "your price" column, rounded up', async () => {
      await show(panel, 'settings');
      await panel.selectOption('#markup-kind', 'pct');
      await panel.fill('#markup-value', '10');
      await until(async () => (await header(1)).includes('your price'), { what: 'the your price column' });
      expectEqual(await cellsOf(1, 'your price'), ['112', '113', '114', '115', '116'], '101..105 + 10%, rounded up');
      const stored = await panel.evaluate(async () => (await chrome.storage.sync.get('markup')).markup);
      expectEqual(stored, { kind: 'pct', value: 10 }, 'saved setting');
      return '₹101 → 112';
    });

    await s.check('the PDF catalogue: page-1 header with logo and links, a WhatsApp button per product, prices optional', async () => {
      const fill = async (id, v) => { await panel.fill(id, v); await panel.dispatchEvent(id, 'change'); };
      await fill('#biz-name', 'Your Shop');
      await fill('#biz-whatsapp', '98765 43210');
      await fill('#biz-address', 'Shop 4, MG Road\nPune 411001');
      await fill('#biz-email', 'hello@yourshop.example');
      await fill('#biz-website', 'yourshop.example');
      await fill('#biz-instagram', '@yourshop');
      await fill('#biz-gst', '27ABCDE1234F1Z5');
      // a logo: a 1x1 PNG
      await panel.setInputFiles('#biz-logo', { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64') });
      await until(() => panel.evaluate(() => !document.getElementById('biz-logo-preview').hidden), { what: 'the logo preview' });
      await show(panel, 'page');
      await panel.fill('#search1', 'item');
      await panel.locator('#grid1 thead th', { hasText: 'price' }).first().locator('.fx').click();
      await panel.fill('#fp-max', '103'); await panel.click('#fp-done');
      const open = async () => {
        await show(panel, 'page');
        await panel.click('#export-page summary');
        const [cat] = await Promise.all([env.ctx.waitForEvent('page'), panel.click('#chip-pdf')]);
        await cat.waitForLoadState('domcontentloaded');
        await until(() => cat.evaluate(() => (window.__printed || 0) > 0), { timeoutMs: 30000, what: 'the print window' });
        return cat;
      };
      let cat = await open();
      const got = await cat.evaluate(() => ({
        cards: [...document.querySelectorAll('.card .title')].map((d) => d.textContent),
        codes: [...document.querySelectorAll('.card .code')].map((d) => d.textContent),
        prices: [...document.querySelectorAll('.card .price')].map((d) => d.childNodes[0].textContent),
        wa: [...document.querySelectorAll('.card a.wa')].map((a) => a.href),
        name: document.querySelector('.head .name')?.textContent, addr: document.querySelector('.head .addr')?.textContent, gst: document.querySelector('.head .gst')?.textContent,
        links: [...document.querySelectorAll('.head .contacts a')].map((a) => a.href),
        logo: (document.querySelector('.head .logo')?.src ?? '').slice(0, 22),
      }));
      expectEqual(got.cards, ['Item 1', 'Item 2', 'Item 3'], 'cards: only the filtered rows');
      expectEqual(got.codes, ['XX-001', 'XX-002', 'XX-003'], 'codes');
      expectEqual(got.prices, ['₹112', '₹113', '₹114'], 'your price on the cards');
      expectEqual(got.wa[0].split('?text=')[0], 'https://wa.me/919876543210', 'WhatsApp number of the first product');
      expectEqual(decodeURIComponent(got.wa[0].split('?text=')[1]), "Hi, I'm interested in XX-001 Item 1, ₹112. Is it available?", 'WhatsApp message of the first product: text only, no links');
      expectEqual({ name: got.name, addr: got.addr, gst: got.gst }, { name: 'Your Shop', addr: 'Shop 4, MG Road\nPune 411001', gst: 'GSTIN: 27ABCDE1234F1Z5' }, 'page-1 header');
      expectEqual(got.links, ['https://wa.me/919876543210?text=Hi%2C%20I%20saw%20your%20catalogue.', 'mailto:hello@yourshop.example', 'https://yourshop.example/', 'https://instagram.com/yourshop'], 'header links');
      expectEqual(got.logo, 'data:image/png;base64,', 'logo');
      await cat.close();
      // prices off: no prices on the cards, none in the message
      await show(panel, 'settings'); await panel.uncheck('#biz-prices');
      cat = await open();
      const off = await cat.evaluate(() => ({ prices: document.querySelectorAll('.card .price').length, wa: decodeURIComponent(document.querySelector('.card a.wa').href.split('text=')[1]) }));
      expectEqual(off.prices, 0, 'no prices');
      expectEqual(off.wa.split('\n')[0], "Hi, I'm interested in XX-001 Item 1. Is it available?", 'message without price');
      await cat.close();
      expectEqual(errors, [], 'panel errors');
      return `${got.cards.length} cards; WhatsApp ${got.wa.length}/3; header with logo, address, GST, 4 links; prices off works`;
    });

    // 1.3.0 (deodap.in search): a search app draws the results a few seconds after the page has loaded
    await s.check('products drawn after the page has loaded are read once they appear', async () => {
      const http = require('http');
      const late = http.createServer((req, res) => {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><title>Search</title></head><body><h1>Search results</h1><ul id="results"></ul>
<script>setTimeout(() => { document.getElementById('results').innerHTML = [1, 2, 3, 4].map((i) => '<li class="card" data-product-id="P' + i + '"><a href="/item/' + i + '"><img src="/img.png" alt="Late ' + i + '"></a><div>Late ' + i + '</div><div class="price">₹' + (200 + i) + '</div></li>').join(''); }, 2500);</script></body></html>`);
      }).listen(0);
      try {
        const { panel: p2 } = await openPanel(env, `http://localhost:${late.address().port}/search?q=late`);
        const firstStatus = await p2.evaluate(() => document.getElementById('status').textContent);
        await until(() => p2.evaluate(() => document.querySelectorAll('#grid1 tbody tr').length === 4), { timeoutMs: 15000, what: 'the late products' });
        const st = await p2.evaluate(() => document.getElementById('status').textContent);
        await p2.close();
        return `first: "${firstStatus.trim()}" → then: "${st.trim()}"`;
      } finally { late.close(); }
    });

    // the brand filter on a search page with many brands: a list to tick, with counts, searchable, several at once
    await s.check('the brand filter lists the brands with counts; ticking two keeps exactly their products', async () => {
      const files = await serve();
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(e.message));
        await page.goto(`${files.base}/extension-harness/harness.html?mode=listing&fixtures=decathlon&pages=22`);
        await until(() => page.evaluate(() => document.querySelectorAll('#grid1 .plist li').length > 10), { what: 'the jackets list' });
        await page.click('#mode1'); // the brand filter is in Table view
        await until(() => page.evaluate(() => document.querySelectorAll('#grid1 tbody tr').length > 10), { what: 'the jackets table' });
        const total = await page.evaluate(() => Number(document.getElementById('grid1').dataset.total));
        // 1.4: the table is paged (25 rows), with a rows-per-page choice
        const pagerText = () => page.evaluate(() => ({ rows: document.querySelectorAll('#grid1 tbody tr').length, range: document.querySelector('#pager1 .range')?.textContent ?? '' }));
        if (total > 25) {
          expectEqual(await pagerText(), { rows: 25, range: `1–25 of ${total}` }, 'first page');
          await page.selectOption('#pagesize1', '10');
          expectEqual(await pagerText(), { rows: 10, range: `1–10 of ${total}` }, '10 per page');
          await page.click('#pager1 button[aria-label="Next page"]');
          expectEqual((await pagerText()).range, `11–20 of ${total}`, 'page 2');
        }
        await page.locator('#grid1 thead th', { hasText: 'brand' }).first().locator('.fx').click();
        const opts = await page.evaluate(() => [...document.querySelectorAll('#fp-list label')].map((l) => ({ v: l.children[1].textContent, n: Number(l.children[2].textContent.replace(/[()]/g, '')) })));
        if (opts.length < 3) throw new Error(`brand list: ${JSON.stringify(opts)}`);
        expectEqual(opts.reduce((a, o) => a + o.n, 0) <= total, true, 'counts add up to at most the rows');
        expectEqual([...opts].sort((a, b) => b.n - a.n).map((o) => o.n), opts.map((o) => o.n), 'most frequent first');
        const [a, b] = opts;
        await page.fill('#fp-find', a.v.slice(0, 4));
        const narrowed = await page.evaluate(() => [...document.querySelectorAll('#fp-list label span:first-of-type')].map((x) => x.textContent));
        if (!narrowed.includes(a.v) || narrowed.length >= opts.length) throw new Error(`find narrowed to ${JSON.stringify(narrowed)}`);
        await page.fill('#fp-find', '');
        await page.locator('#fp-list label', { hasText: a.v }).first().locator('input').check();
        await page.locator('#fp-list label', { hasText: b.v }).first().locator('input').check();
        await page.click('#fp-done');
        const rows = await page.evaluate(() => Number(document.getElementById('grid1').dataset.total));
        expectEqual(rows, a.n + b.n, `rows for ${a.v} + ${b.v}`);
        expectEqual(pageErrors, [], 'page errors');
        return `${opts.length} brands; ${a.v} (${a.n}) + ${b.v} (${b.n}) = ${rows} of ${total} rows`;
      } finally { await browser.close(); await files.close(); }
    });
  } finally {
    await env.close();
    await shops.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
