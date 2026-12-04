// End-to-end: "From page … to page …" on the three kinds of pagination, with the real extension.
// A local server generates the shops: page numbers in the address, next links without numbers, and buttons
// without addresses. Every shop has 5 products per page, numbered across pages, so a range has an exact answer.
const http = require('http');
const { launch, openPanel, status, show, answerScrapeAgain, rows, suite, expectEqual, until } = require('./lib.cjs');

const PER_PAGE = 5;
const idsOn = (page) => Array.from({ length: PER_PAGE }, (_, k) => (page - 1) * PER_PAGE + k + 1);
const card = (i, href) => `<div class="card" data-product-id="P${i}"><a href="${href}"><img src="/img.png" alt="Item ${i}"></a><div>Item ${i}</div><div class="price">₹${100 + i}</div></div>`;

let saleRound = 1;
const hookPosts = [];
const seenPresses = [];

function shopServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      const html = (title, body) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`); };
      if (u.pathname === '/img.png') { res.writeHead(200, { 'content-type': 'image/png' }); res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64')); return; }
      // 1. page number in the address, 12 pages, "Page N of 12", numbers 1-5 and a Next link
      if (u.pathname === '/shop') {
        const n = Math.max(1, Number(u.searchParams.get('page') || 1));
        const numbers = [1, 2, 3, 4, 5].map((k) => (k === n ? `<span class="current">${k}</span>` : `<a href="/shop?page=${k}">${k}</a>`)).join(' ');
        html(`Shop page ${n}`, `<h1>Rings</h1><div class="grid">${idsOn(n).map((i) => card(i, `/item/${i}`)).join('')}</div>
          <nav class="pagination"><span>Page ${n} of 12</span> ${numbers} ${n < 12 ? `<a href="/shop?page=${n + 1}">Next</a>` : ''}</nav>`);
        return;
      }
      // 2. next links only, with an opaque cursor instead of a page number
      if (u.pathname === '/list') {
        const n = Math.max(1, Number((u.searchParams.get('after') || 'c1').slice(1)));
        html(`List ${n}`, `<h1>Chains</h1><div class="grid">${idsOn(n).map((i) => card(i, `/item/${i}`)).join('')}</div>${n < 6 ? `<a rel="next" href="/list?after=c${n + 1}">Older</a>` : ''}`);
        return;
      }
      // 3. an app: the pager is buttons, the address never changes
      if (u.pathname === '/app') {
        html('App shop', `<h1>Bangles</h1><div class="grid" id="grid"></div><nav class="pagination" id="pager"></nav>
<script>
  const PER = ${PER_PAGE}, PAGES = 4;
  function show(n) {
    const ids = Array.from({ length: PER }, (_, k) => (n - 1) * PER + k + 1);
    setTimeout(() => {
      document.getElementById('grid').innerHTML = ids.map((i) => '<div class="card" data-product-id="P' + i + '"><a href="/item/' + i + '"><img src="/img.png" alt="Item ' + i + '"></a><div>Item ' + i + '</div><div class="price">₹' + (100 + i) + '</div></div>').join('');
      document.getElementById('pager').innerHTML = '<span>Page ' + n + ' of ' + PAGES + '</span> '
        + Array.from({ length: PAGES }, (_, k) => '<li class="' + (k + 1 === n ? 'active' : '') + '"><button type="button" data-n="' + (k + 1) + '">' + (k + 1) + '</button></li>').join('')
        + ' <button type="button" id="next"' + (n === PAGES ? ' disabled' : '') + '>Next</button>';
      document.querySelectorAll('#pager button[data-n]').forEach((b) => b.onclick = () => show(Number(b.dataset.n)));
      document.getElementById('next').onclick = () => show(n + 1);
    }, n === 1 ? 0 : 250);
  }
  show(1);
</script>`);
        return;
      }
      // 3b. like Myntra: every page has an address (?p=N, rel=next, "Page N of 6"), but the server always sends page 1's
      // products (with one that changes on each load, as Myntra's sponsored items do); only the shop's own Next control
      // (an <li>, no link) loads the next page
      if (u.pathname === '/stuck') {
        const n = Math.max(1, Number(u.searchParams.get('p') || 1));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Stuck shop</title>${n < 6 ? `<link rel="next" href="/stuck?p=${n + 1}">` : ''}</head><body>
<h1>Tees</h1><div class="grid" id="grid">${(n === 1 ? idsOn(1) : [...idsOn(1).slice(0, 4), 900 + n]).map((i) => card(i, `/item/${i}`)).join('')}</div>
<ul class="pagination-container"><li class="pagination-meta" id="meta">Page ${n} of 6</li><li class="pagination-next" id="next">Next</li></ul>
<script>
  let page = 1;
  document.getElementById('next').onclick = () => {
    if (page >= 6) return;
    page++;
    fetch('/seen?vis=' + document.visibilityState + '&w=' + window.outerWidth);
    setTimeout(() => {
      const ids = Array.from({ length: ${PER_PAGE} }, (_, k) => (page - 1) * ${PER_PAGE} + k + 1);
      document.getElementById('grid').innerHTML = ids.map((i) => '<div class="card" data-product-id="P' + i + '"><a href="/item/' + i + '"><img src="/img.png" alt="Item ' + i + '"></a><div>Item ' + i + '</div><div class="price">₹' + (100 + i) + '</div></div>').join('');
      document.getElementById('meta').textContent = 'Page ' + page + ' of 6';
    }, 250);
  };
</script></body></html>`);
        return;
      }
      // 3c. page addresses that come back empty (products drawn later by a script) while the shop says "Page 1 of 6"
      // and its Next control works: the run must not end at page 1
      if (u.pathname === '/blank') {
        const n = Math.max(1, Number(u.searchParams.get('p') || 1));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<!doctype html><html><head><meta charset="utf-8"><title>Blank shop</title>${n < 6 ? `<link rel="next" href="/blank?p=${n + 1}">` : ''}</head><body>
<h1>Caps</h1><div class="grid" id="grid">${n === 1 ? idsOn(1).map((i) => card(i, `/item/${i}`)).join('') : ''}</div>
<ul class="pagination-container"><li class="pagination-meta" id="meta">Page ${n} of 6</li><li class="pagination-next" id="next">Next</li></ul>
<script>
  let page = 1;
  document.getElementById('next').onclick = () => {
    if (page >= 6) return;
    page++;
    setTimeout(() => {
      const ids = Array.from({ length: ${PER_PAGE} }, (_, k) => (page - 1) * ${PER_PAGE} + k + 1);
      document.getElementById('grid').innerHTML = ids.map((i) => '<div class="card" data-product-id="P' + i + '"><a href="/item/' + i + '"><img src="/img.png" alt="Item ' + i + '"></a><div>Item ' + i + '</div><div class="price">₹' + (100 + i) + '</div></div>').join('');
      document.getElementById('meta').textContent = 'Page ' + page + ' of 6';
    }, 250);
  };
</script></body></html>`);
        return;
      }
      // where the /stuck shop's Next was pressed: visible or not, and how wide the window was
      if (u.pathname === '/seen') { seenPresses.push({ vis: u.searchParams.get('vis'), w: Number(u.searchParams.get('w')) }); res.writeHead(204); res.end(); return; }
      // a webhook receiver: collects what the extension posts
      if (u.pathname === '/hook' && req.method === 'POST') {
        let body = ''; req.on('data', (c) => { body += c; }); req.on('end', () => { try { hookPosts.push(JSON.parse(body)); } catch { hookPosts.push({ bad: body }); } res.writeHead(200); res.end('ok'); });
        return;
      }
      // 4. a shop whose prices change: round 2 raises item 2, lowers item 4 and adds item 6
      if (/^\/sale-round[12]$/.test(u.pathname)) { saleRound = Number(u.pathname.slice(-1)); res.writeHead(204); res.end(); return; }
      if (u.pathname === '/sale') {
        const ids = saleRound === 1 ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6];
        const priceOf = (i) => 100 + i + (saleRound === 2 && i === 2 ? 10 : 0) - (saleRound === 2 && i === 4 ? 10 : 0);
        html('Sale', `<h1>Sale</h1><div class="grid">${ids.map((i) => `<div class="card" data-product-id="P${i}"><a href="/item/${i}"><img src="/img.png" alt="Item ${i}"></a><div>Item ${i}</div><div class="price">₹${priceOf(i)}</div></div>`).join('')}</div>`);
        return;
      }
      // 5. product pages with structured data, for the list of links
      if (u.pathname.startsWith('/prod/')) {
        const n = Number(u.pathname.split('/')[2]);
        const ld = { '@context': 'https://schema.org', '@type': 'Product', name: `Gold Ring ${n}`, sku: `GR-${n}`, image: `http://${req.headers.host}/img.png`, offers: { '@type': 'Offer', price: String(500 + n), priceCurrency: 'INR', availability: n === 2 ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock' }, aggregateRating: { '@type': 'AggregateRating', ratingValue: '4.5', reviewCount: String(10 + n) } };
        html(`Gold Ring ${n}`, `<script type="application/ld+json">${JSON.stringify(ld)}</script><h1>Gold Ring ${n}</h1><img src="/img.png" alt="Gold Ring ${n}"><div class="price">₹${500 + n}</div>`);
        return;
      }
      // 6. a product with sizes, published as a schema.org ProductGroup
      if (u.pathname === '/group/tee') {
        const v = (size, price, stock) => ({ '@type': 'Product', sku: `TEE-${size}`, size, offers: { '@type': 'Offer', price: String(price), priceCurrency: 'INR', availability: `https://schema.org/${stock}` } });
        const ld = { '@context': 'https://schema.org', '@type': 'ProductGroup', name: 'Cotton Tee', variesBy: ['https://schema.org/size'], image: `http://${req.headers.host}/img.png`, hasVariant: [v('S', 400, 'InStock'), v('M', 420, 'InStock'), v('L', 450, 'OutOfStock')] };
        html('Cotton Tee', `<script type="application/ld+json">${JSON.stringify(ld)}</script><h1>Cotton Tee</h1><img src="/img.png" alt="Cotton Tee">`);
        return;
      }
      if (u.pathname.startsWith('/item/')) { html('Item', '<h1>Item</h1>'); return; }
      res.writeHead(404); res.end();
    });
    server.listen(0, '127.0.0.1', () => resolve({ base: `http://localhost:${server.address().port}`, close: () => new Promise((r) => server.close(r)) }));
  });
}

/** Set the range in step 2, keep listing data only (no product pages), start, and return the collected item numbers. */
async function runRange(env, panel, from, to) {
  // empty the list the way a user does, so each range is checked on its own
  await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
  await panel.waitForTimeout(300);
  await panel.evaluate(({ from, to }) => {
    const set = (id, v) => { const el = document.getElementById(id); el.value = String(v); el.dispatchEvent(new Event('input')); };
    set('page-from', from); set('page-to', to);
    const follow = document.getElementById('follow'); follow.checked = false; follow.dispatchEvent(new Event('change'));
    document.getElementById('delay').value = '1';
    document.getElementById('settle').value = '0';
    document.getElementById('skip-existing').checked = false;
  }, { from, to });
  const note = await panel.evaluate(() => document.getElementById('pages-note').textContent);
  await show(panel, 'scrape'); await panel.click('#start'); await answerScrapeAgain(panel);
  // this run's own result: finished, started on this page, and holding rows (the list was emptied above)
  const startUrl = panel.url().includes('tab=') ? await panel.evaluate(() => document.getElementById('page').textContent.trim()) : null;
  const state = await until(async () => {
    const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
    return st && !st.running && st.startUrl === startUrl && (st.items.length > 0 || st.failed.length > 0) ? st : null;
  }, { timeoutMs: 90000, stepMs: 1000, what: 'the run to finish' });
  const items = state.items.map((i) => Number(/Item (\d+)/.exec(i.name ?? '')?.[1])).sort((a, b) => a - b);
  // every card prints ₹(100 + its number): a wrong price means the card was misread
  const wrongPrices = state.items.filter((i) => i.price !== 100 + Number(/Item (\d+)/.exec(i.name ?? '')?.[1])).map((i) => `${i.name}: ${i.price}`);
  if (wrongPrices.length) throw new Error(`wrong prices: ${wrongPrices.slice(0, 5).join(', ')}`);
  return { items, state, note };
}

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);

async function main() {
  const server = await shopServer();
  const env = await launch('pages');
  const s = suite('pages');
  console.log('page ranges');
  try {
    await s.check('page range by address: pages 3 to 5 give exactly their products', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/shop`);
      expectEqual(await rows(panel), 5, 'rows on page 1');
      const total = await panel.evaluate(() => document.getElementById('page-total').textContent);
      expectEqual(total, 'of 12', 'total pages shown');
      const { items, state, note } = await runRange(env, panel, 3, 5);
      expectEqual(items, range(11, 25), 'items of pages 3-5');
      expectEqual(state.failed, [], 'failures');
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `${items.length} products (items 11-25); ${note.split(',')[0]}`;
    });

    await s.check('page range by next links: pages 2 to 3, page 1 left out', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/list`);
      const info = await panel.evaluate(() => document.getElementById('pagination-info').textContent);
      if (!/next/i.test(info)) throw new Error(`step 2 says: ${info}`);
      const { items, state } = await runRange(env, panel, 2, 3);
      expectEqual(items, range(6, 15), 'items of pages 2-3');
      expectEqual(state.failed, [], 'failures');
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `${items.length} products (items 6-15)`;
    });

    await s.check("page range by the shop's buttons: pages 2 to 4 of an app without page addresses", async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/app`);
      await until(async () => (await rows(panel)) === 5 || (await panel.evaluate(() => { document.getElementById('regenerate').click(); return false; })), { timeoutMs: 15000, stepMs: 1500, what: 'the app listing read' });
      const info = await panel.evaluate(() => document.getElementById('pagination-info').textContent);
      if (!/buttons/i.test(info)) throw new Error(`step 2 says: ${info}`);
      const { items, state } = await runRange(env, panel, 2, 4);
      expectEqual(items, range(6, 20), 'items of pages 2-4');
      expectEqual(state.failed, [], 'failures');
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `${items.length} products (items 6-20)`;
    });

    await s.check('a shop whose page addresses all show page 1 (Myntra): the run turns pages with its Next control', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/stuck`);
      expectEqual(await rows(panel), 5, 'rows on page 1');
      // count the small windows the run opens (the test browser makes every page the same size, so the shop cannot tell)
      await env.sw.evaluate(() => { self.__popups = 0; chrome.windows.onCreated.addListener((w) => { if (w.type === 'popup') self.__popups++; }); });
      const { items, state } = await runRange(env, panel, 2, 3);
      expectEqual(items, range(6, 15), 'items of pages 2-3, none of page 1 twice');
      // the shop's Next is pressed in a window of its own, visible (Myntra redraws only a page being looked at)
      expectEqual([await env.sw.evaluate(() => self.__popups), seenPresses.length >= 2 && seenPresses.every((x) => x.vis === 'visible')], [1, true], 'Next pressed in one visible window of its own');
      expectEqual(await env.sw.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['popup'] })).length), 0, 'the window is closed afterwards');
      expectEqual(state.failed, [], 'failures');
      if (!/Next/.test(state.message)) throw new Error(`message: ${state.message}`);
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `${items.length} products (items 6-15) · "${state.message}"`;
    });

    await s.check('a page address that comes back empty while the shop lists more pages: the run turns pages with its Next control', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/blank`);
      expectEqual(await rows(panel), 5, 'rows on page 1');
      const { items, state } = await runRange(env, panel, 1, 3);
      expectEqual(items, range(1, 15), 'items of pages 1-3');
      expectEqual(state.failed, [], 'failures');
      if (!/Next/.test(state.message)) throw new Error(`message: ${state.message}`);
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `${items.length} products (items 1-15) · "${state.message}"`;
    });

    await s.check('stop after N products, then Continue adds the next N without duplicates', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/shop`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await panel.waitForTimeout(300);
      await panel.evaluate(() => {
        const set = (id, v) => { const el = document.getElementById(id); el.value = String(v); el.dispatchEvent(new Event('input')); };
        set('page-from', 1); set('page-to', 12); set('max-products', 7);
        const quick = document.getElementById('how-quick'); quick.checked = true; quick.dispatchEvent(new Event('change'));
        document.getElementById('delay').value = '1';
        document.getElementById('settle').value = '0';
        document.getElementById('skip-existing').checked = true;
      });
      const label = await panel.evaluate(() => document.getElementById('start').textContent);
      await show(panel, 'scrape'); await panel.click('#start'); await answerScrapeAgain(panel);
      const finished = (n) => until(async () => {
        const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
        return st && !st.running && st.items.length >= n ? st : null;
      }, { timeoutMs: 90000, stepMs: 1000, what: `${n} products in the list` });
      const first = await finished(7);
      if (!first.limit) throw new Error(`no limit recorded: ${first.message}`);
      const offer = await until(async () => panel.evaluate(() => (document.getElementById('continue-box').hidden ? null : document.getElementById('continue-run').textContent)), { timeoutMs: 10000, stepMs: 500, what: 'the Continue offer' });
      expectEqual(offer, 'Continue: products 8–14', 'continue button');
      await panel.click('#continue-run');
      const second = await finished(14);
      const nums = second.items.map((i) => Number(/Item (\d+)/.exec(i.name ?? '')?.[1])).sort((a, b) => a - b);
      expectEqual(nums, range(1, 14), 'items after Continue');
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `"${label}" → 7, then ${offer} → items 1-14, none twice`;
    });

    await s.check('a product range (8 to 17) reads exactly those products, then Next gives 18 to 27', async () => {
      const { panel, errors } = await openPanel(env, `${server.base}/shop`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await panel.waitForTimeout(300);
      await panel.evaluate(() => {
        const quick = document.getElementById('how-quick'); quick.checked = true; quick.dispatchEvent(new Event('change'));
        const set = (id, v) => { const el = document.getElementById(id); el.value = String(v); el.dispatchEvent(new Event('input')); };
        set('prod-from', 8); set('prod-to', 17);
        document.getElementById('delay').value = '1';
        document.getElementById('settle').value = '0';
        document.getElementById('skip-existing').checked = true;
      });
      const shown = await panel.evaluate(() => ({ from: document.getElementById('page-from').value, to: document.getElementById('page-to').value, note: document.getElementById('pages-note').textContent, label: document.getElementById('start').textContent }));
      expectEqual([shown.from, shown.to], ['2', '4'], 'pages chosen for products 8-17');
      await show(panel, 'scrape'); await panel.click('#start'); await answerScrapeAgain(panel);
      const finished = (n) => until(async () => {
        const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
        return st && !st.running && st.items.length >= n ? st : null;
      }, { timeoutMs: 90000, stepMs: 1000, what: `${n} products in the list` });
      const first = await finished(10);
      const nums = (st) => st.items.map((i) => Number(/Item (\d+)/.exec(i.name ?? '')?.[1])).sort((a, b) => a - b);
      expectEqual(nums(first), range(8, 17), 'items of products 8-17');
      const offer = await until(async () => panel.evaluate(() => (document.getElementById('continue-box').hidden ? null : document.getElementById('continue-run').textContent)), { timeoutMs: 10000, stepMs: 500, what: 'the Next offer' });
      expectEqual(offer, 'Next: products 18–27', 'next button');
      await panel.click('#continue-run');
      const second = await finished(20);
      expectEqual(nums(second), range(8, 27), 'items after Next');
      expectEqual(errors, [], 'panel errors');
      await panel.close();
      return `"${shown.label}" on pages ${shown.from}-${shown.to} → items 8-17; ${offer} → 18-27`;
    });

    await s.check('a re-run marks price changes: up, down and new products', async () => {
      const runSale = async (panel) => {
        await panel.evaluate(() => {
          const quick = document.getElementById('how-quick'); quick.checked = true; quick.dispatchEvent(new Event('change'));
          document.getElementById('delay').value = '1';
          document.getElementById('skip-existing').checked = false;
        });
        const before = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state?.message ?? '');
        await show(panel, 'scrape'); await panel.click('#start'); await answerScrapeAgain(panel);
        return until(async () => {
          const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
          return st && !st.running && st.message !== before && /finished|limit/.test(st.message) ? st : null;
        }, { timeoutMs: 60000, stepMs: 1000, what: 'the sale run' });
      };
      let { panel, errors, shop } = await openPanel(env, `${server.base}/sale`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await panel.waitForTimeout(300);
      const first = await runSale(panel);
      expectEqual(first.items.filter((i) => i.change && i.change !== 'same').length, 0, 'nothing marked on the first visit');
      // the second visit must read the page again: close the first tab (the helper finds the shop tab by its address)
      await panel.close(); await shop.close();
      await fetch(`${server.base}/sale-round2`);
      ({ panel, errors, shop } = await openPanel(env, `${server.base}/sale`));
      const second = await runSale(panel);
      const by = (n) => second.items.find((i) => i.name === `Item ${n}`);
      expectEqual([by(2).change, by(2).prevPrice, by(2).price], ['up', 102, 112], 'item 2');
      expectEqual([by(4).change, by(4).prevPrice, by(4).price], ['down', 104, 94], 'item 4');
      expectEqual(by(6).change, 'new', 'item 6');
      expectEqual(by(1).change, 'same', 'item 1');
      if (!/1 price up, 1 down, 1 new/.test(second.message)) throw new Error(`message: ${second.message}`);
      const cell = await until(async () => panel.evaluate(() => [...document.querySelectorAll('#grid4 td.chg-up')].map((td) => td.textContent)[0] ?? null), { timeoutMs: 8000, stepMs: 500, what: 'the change column' });
      // 1.10.2: step 3 counts what changed, and the finished run is a "ready" card with a way to the downloads
      const counts = () => panel.evaluate(() => ({ shown: !document.getElementById('stats').hidden, n: ['down', 'up', 'new'].map((k) => document.querySelector(`#stat-${k} b`).textContent) }));
      await until(async () => (await counts()).n.join() === '1,1,1' || null, { timeoutMs: 8000, stepMs: 500, what: 'the counts' }).catch(() => null);
      expectEqual(await counts(), { shown: true, n: ['1', '1', '1'] }, 'cheaper, dearer, new');
      const ready = await panel.evaluate(() => ({ done: document.getElementById('progress').classList.contains('done'), title: document.getElementById('run-title').textContent, go: !document.getElementById('run-download').hidden }));
      if (!ready.done || !/^\d+ products? ready$/.test(ready.title) || !ready.go) throw new Error(`done card: ${JSON.stringify(ready)}`);
      await panel.click('#run-download');
      expectEqual(await panel.evaluate(() => document.body.dataset.view), 'download', 'Download goes to step 4');
      expectEqual(errors, [], 'panel errors');
      await panel.close(); await shop.close();
      return `${second.message.split(' · ').find((p) => /up/.test(p))}; grid shows "${cell}"`;
    });

    await s.check('a webhook gets every kept product as JSON, and Copy table copies the rows', async () => {
      const { panel, errors, shop } = await openPanel(env, `${server.base}/shop`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await panel.evaluate((hook) => chrome.storage.sync.set({ webhook: hook }), `${server.base}/hook`);
      hookPosts.length = 0;
      const { items, state } = await runRange(env, panel, 1, 1);
      await panel.evaluate(() => chrome.storage.sync.remove('webhook'));
      expectEqual(hookPosts.map((p) => p.name).sort(), items.map((n) => `Item ${n}`).sort(), 'products posted');
      if (!/webhook: 5 sent/.test(state.message)) throw new Error(`message: ${state.message}`);
      await panel.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
      // the panel refreshes its list every 1.5 s: copy once it shows the whole run
      await until(async () => /^5 records/.test(await panel.evaluate(() => document.getElementById('count4').textContent)), { timeoutMs: 8000, stepMs: 300, what: 'the list to show 5 rows' });
      await show(panel, 'download');
      await panel.click('#copy4');
      const note = await until(async () => panel.evaluate(() => document.getElementById('copy-note').textContent || null), { timeoutMs: 5000, stepMs: 300, what: 'the copy note' });
      if (!/^Copied 5 rows/.test(note)) throw new Error(`copy: ${note}`);
      expectEqual(errors, [], 'panel errors');
      await panel.close(); await shop.close();
      return `5 JSON posts (${Object.keys(hookPosts[0]).slice(0, 4).join(', ')}…); "${note}"`;
    });

    await s.check('a list of links: product pages are read, a category adds its products, junk and repeats are ignored', async () => {
      const { panel, errors, shop } = await openPanel(env, `${server.base}/shop`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await panel.waitForTimeout(300);
      const before = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state?.message ?? '');
      await panel.evaluate((base) => {
        document.getElementById('list-box').open = true;
        document.getElementById('list-urls').value = [`${base}/prod/1`, 'not a link', `${base}/prod/2`, `${base}/shop?page=2`, `${base}/prod/1`].join('\n');
        document.getElementById('list-full').checked = false;
        document.getElementById('delay').value = '1';
        document.getElementById('skip-existing').checked = false;
      }, server.base);
      await show(panel, 'scrape'); await panel.click('#list-start');
      const state = await until(async () => {
        const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
        return st && !st.running && st.message !== before && /links/.test(st.message) ? st : null;
      }, { timeoutMs: 60000, stepMs: 1000, what: 'the list run' });
      const names = state.items.map((i) => i.name).sort();
      expectEqual(names, ['Gold Ring 1', 'Gold Ring 2', 'Item 10', 'Item 6', 'Item 7', 'Item 8', 'Item 9'], 'products from the links');
      const ring2 = state.items.find((i) => i.name === 'Gold Ring 2');
      expectEqual([ring2.price, ring2.stock, ring2.rating, ring2.reviewCount], [502, 'out of stock', 4.5, 12], 'product page price, stock and rating');
      // the Shop import tab previews the Shopify file and offers it
      await until(async () => /^7 records/.test(await panel.evaluate(() => document.getElementById('count4').textContent)), { timeoutMs: 8000, stepMs: 300, what: 'the list to show 7 rows' });
      await show(panel, 'download');
      await panel.click('.tabs button[data-tab="store"]');
      const store = await panel.evaluate(() => ({ head: [...document.querySelectorAll('#preview-body th')].slice(0, 3).map((t) => t.textContent), go: document.getElementById('export-go').textContent, note: document.getElementById('preview-note').textContent }));
      expectEqual([store.head, store.go], [['Title', 'URL handle', 'Description'], 'Download Shopify CSV'], 'Shop import tab');
      const stockCol = await panel.evaluate(() => [...document.querySelectorAll('#grid4 th')].some((t) => /stock/.test(t.textContent)));
      expectEqual(stockCol, true, 'stock column in the list');
      expectEqual(state.failed, [], 'failures');
      if (!/^finished · 3 links/.test(state.message)) throw new Error(`message: ${state.message}`);
      expectEqual(errors, [], 'panel errors');
      await panel.close(); await shop.close();
      return state.message;
    });

    await s.check('Variants ticked: a product with sizes becomes a row per size, with its own price and stock', async () => {
      const { panel, errors, shop } = await openPanel(env, `${server.base}/shop`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await panel.waitForTimeout(300);
      const before = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state?.message ?? '');
      await panel.evaluate((base) => {
        document.getElementById('list-box').open = true;
        document.getElementById('list-urls').value = `${base}/group/tee`;
        document.getElementById('delay').value = '1';
      }, server.base);
      await show(panel, 'scrape'); await panel.click('#list-start');
      const state = await until(async () => {
        const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
        return st && !st.running && st.message !== before && /links?/.test(st.message) ? st : null;
      }, { timeoutMs: 60000, stepMs: 1000, what: 'the list run' });
      expectEqual(state.items.map((i) => [i.name, i.price, (i.variants ?? []).length]), [['Cotton Tee', 400, 3]], 'one product with 3 variants');
      const total = () => panel.evaluate(() => Number(document.getElementById('grid4').dataset.total));
      await until(async () => (await total()) === 1, { timeoutMs: 8000, stepMs: 300, what: 'one row before the tick' });
      const tick = (on) => panel.evaluate((on) => {
        const label = [...document.querySelectorAll('#fields-settings label')].find((l) => /^Variants/.test(l.textContent.trim()));
        const box = label.querySelector('input'); box.checked = on; box.dispatchEvent(new Event('change'));
      }, on);
      await tick(true);
      await until(async () => (await total()) === 3, { timeoutMs: 8000, stepMs: 300, what: 'a row per size' });
      const cells = await panel.evaluate(() => [...document.querySelectorAll('#grid4 tbody tr')].map((tr) => tr.textContent));
      await tick(false); // the tick is saved: leave it off for the other checks
      if (!cells.some((c) => /Size: L/.test(c) && /450/.test(c) && /out of stock/.test(c))) throw new Error(`rows: ${JSON.stringify(cells)}`);
      expectEqual(errors, [], 'panel errors');
      await panel.close(); await shop.close();
      return `1 product → 3 rows (${cells.map((c) => (/Size: \w/.exec(c) ?? [''])[0]).join(', ')})`;
    });

    await s.check('Repeat: two watches, each comes back by itself, marks price changes and alerts on drops; a busy one waits; Turn off clears them', async () => {
      await fetch(`${server.base}/sale-round1`);
      const { panel, errors, shop } = await openPanel(env, `${server.base}/sale`);
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await panel.waitForTimeout(300);
      const lastMessage = () => env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state?.message ?? '');
      const finished = (before, what) => until(async () => {
        const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
        return st && !st.running && st.message !== before && /finished/.test(st.message) ? st : null;
      }, { timeoutMs: 60000, stepMs: 1000, what });
      await panel.evaluate(() => {
        const quick = document.getElementById('how-quick'); quick.checked = true; quick.dispatchEvent(new Event('change'));
        document.getElementById('delay').value = '1';
        document.getElementById('repeat').value = 'day';
        document.getElementById('drop-pct').value = '5';
      });
      let before = await lastMessage();
      await show(panel, 'scrape'); await panel.click('#start'); await answerScrapeAgain(panel);
      await finished(before, 'the first run');
      const watchRows = () => panel.evaluate(() => [...document.querySelectorAll('#watch-list .banner .t')].map((t) => t.textContent));
      const banner = (await until(async () => { const r = await watchRows(); return r.length ? r : null; }, { timeoutMs: 5000, stepMs: 300, what: 'the watch list' }))[0];
      if (!/^Every day: localhost\/sale/.test(banner)) throw new Error(`watch: ${banner}`);
      const ids = () => env.sw.evaluate(async () => ((await chrome.storage.local.get('watches')).watches ?? []).map((w) => w.id));
      const [saleId] = await ids();
      // the prices move, and the alarm is brought forward instead of waiting a day
      await fetch(`${server.base}/sale-round2`);
      before = await lastMessage();
      // catch what the repeat run notifies (item 4 falls 104 → 94, about 10%; item 2 goes up)
      await env.sw.evaluate(() => { self.__notes = []; chrome.notifications.create = (o) => { self.__notes.push(o); }; });
      await env.sw.evaluate((id) => chrome.alarms.create(`repeat-run:${id}`, { when: Date.now() + 300 }), saleId);
      const second = await finished(before, 'the repeat run');
      if (!/1 price up, 1 down, 1 new/.test(second.message)) throw new Error(`repeat: ${second.message}`);
      const notes = await env.sw.evaluate(() => self.__notes);
      expectEqual(notes.map((n) => `${n.title} | ${n.message}`), ['Price drop: 1 product 5% or more cheaper | Item 4: 104 → 94 (−10%)'], 'notifications of the repeat run');
      await panel.close(); await shop.close();
      // a second watch, on another listing page, every week
      const b = await openPanel(env, `${server.base}/shop`);
      await b.panel.evaluate(() => {
        const quick = document.getElementById('how-quick'); quick.checked = true; quick.dispatchEvent(new Event('change'));
        document.getElementById('delay').value = '1';
        document.getElementById('repeat').value = 'week';
      });
      before = await lastMessage();
      await show(b.panel, 'scrape'); await b.panel.click('#start'); await answerScrapeAgain(b.panel);
      await finished(before, 'the second watch\'s first run');
      const rowsNow = await until(async () => { const r = await b.panel.evaluate(() => [...document.querySelectorAll('#watch-list .banner .t')].map((t) => t.textContent)); return r.length === 2 ? r : null; }, { timeoutMs: 5000, stepMs: 300, what: 'two watches listed' });
      if (!/^Every week: localhost\/shop/.test(rowsNow[1])) throw new Error(`watches: ${JSON.stringify(rowsNow)}`);
      // both due at once: one runs, the other waits for it
      const both = await ids();
      before = await lastMessage();
      await env.sw.evaluate((list) => { for (const id of list) chrome.alarms.create(`repeat-run:${id}`, { when: Date.now() + 300 }); }, both);
      const retry = await until(async () => env.sw.evaluate(async (list) => { for (const id of list) if (await chrome.alarms.get(`repeat-retry:${id}`)) return id; return null; }, both), { timeoutMs: 10000, stepMs: 300, what: 'the busy watch to wait' });
      await finished(before, 'the first of the two');
      await env.sw.evaluate((id) => chrome.alarms.clear(`repeat-retry:${id}`), retry);
      // Turn off each
      for (let k = 0; k < 2; k++) await b.panel.click('#watch-list .banner button');
      await until(async () => b.panel.evaluate(() => document.getElementById('watches').hidden), { timeoutMs: 5000, stepMs: 300, what: 'the list to empty' });
      const left = await env.sw.evaluate(async () => [((await chrome.storage.local.get('watches')).watches ?? []).length, (await chrome.alarms.getAll()).filter((a) => a.name.startsWith('repeat')).length]);
      expectEqual(left, [0, 0], 'watches and alarms after Turn off');
      expectEqual([...errors, ...b.errors], [], 'panel errors');
      await b.panel.close(); await b.shop.close();
      return `${banner.split('(')[0].trim()} → ${second.message.split(' · ').find((p) => /up/.test(p))}; alert: "${notes[0].message}"; + ${rowsNow[1].split('(')[0].trim()}; busy one waited`;
    });

    await s.check('a range past the last page is refused before the run', async () => {
      const { panel } = await openPanel(env, `${server.base}/shop`);
      await panel.evaluate(() => { const t = document.getElementById('page-to'); t.value = '40'; t.dispatchEvent(new Event('input')); });
      const note = await panel.evaluate(() => ({ text: document.getElementById('pages-note').textContent, cls: document.getElementById('pages-note').className }));
      if (!/12 pages/.test(note.text) || !/err/.test(note.cls)) throw new Error(`note: ${JSON.stringify(note)}`);
      await show(panel, 'scrape'); await panel.click('#start'); await answerScrapeAgain(panel);
      await panel.waitForTimeout(800);
      const st = await status(panel);
      if (!/Pages:/.test(st)) throw new Error(`status: ${st}`);
      await panel.close();
      return note.text;
    });
  } finally {
    await env.close();
    await server.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
module.exports.shopServer = shopServer;
