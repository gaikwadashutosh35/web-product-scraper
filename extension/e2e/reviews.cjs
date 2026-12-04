// End-to-end (1.12.0): product reviews on the sample shop (3 made-up reviews per product, each with a made-up name).
// A Full run with "Read reviews" keeps them (never the names); step 4 → Reviews previews and downloads one row per review.
const path = require('path');
const { ROOT, serve, launch, openPanel, show, answerScrapeAgain, suite, expectEqual, until } = require('./lib.cjs');

const SITE = path.join(ROOT, 'extension-store', 'landing-site');
const NAMES = ['Asha', 'Rohan', 'Meera', 'Kabir', 'Sana', 'Vikram'];

async function main() {
  const s = suite('reviews');
  console.log('reviews');
  const server = await serve(SITE);
  const env = await launch('reviews');
  const state = () => env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null);
  let panel;
  // what: 'reviews' (then `how` is the count: 10 / 50 / 100 / 500) or 'products' (then `how` is how-quick / follow)
  const run = async (what, how) => {
    await show(panel, 'scrape');
    await panel.evaluate(([what, how]) => {
      document.getElementById(what === 'reviews' ? 'what-reviews' : 'what-products').click();
      if (what === 'reviews') document.querySelector(`#reviews-seg button[data-n="${how}"]`).click();
      else { const h = document.getElementById(how); h.checked = true; h.dispatchEvent(new Event('change')); }
      document.getElementById('delay').value = '1'; document.getElementById('skip-existing').checked = false;
    }, [what, how]);
    await panel.click('#start'); await answerScrapeAgain(panel);
    await until(async () => (await state())?.running || null, { timeoutMs: 15000, stepMs: 100, what: `the ${how} run to start` }).catch(() => null);
    return until(async () => { const st = await state(); return st && !st.running && st.done >= 6 ? st : null; }, { timeoutMs: 120000, what: `the ${how} run` });
  };
  try {
    ({ panel } = await openPanel(env, `${server.base}/demo-shop/`));

    await s.check('Reviews in step 2: Quick/Full give way to "Reviews per product"', async () => {
      await show(panel, 'scrape');
      await panel.click('#what-reviews');
      const ui = await panel.evaluate(() => [document.getElementById('detail-q').hidden, document.getElementById('reviews-q').hidden, document.querySelector('#reviews-seg .on').textContent]);
      expectEqual(ui, [true, false, '50'], 'Detail hidden, reviews count shown, 50 by default');
      await panel.click('#what-products');
      expectEqual(await panel.evaluate(() => document.getElementById('detail-q').hidden), false, 'Products brings Detail back');
      return 'Products ⇄ Reviews';
    });

    await s.check('the switch above the steps changes every step: Reviews has its own step 3 and step 4', async () => {
      const ui = () => panel.evaluate(() => {
        const vis = (id) => document.getElementById(id).getClientRects().length > 0;
        const step = (v, ids) => { document.getElementById('tab-' + v).click(); return ids.map((id) => vis(id)); };
        return {
          label: document.getElementById('l-list').textContent,
          s2: step('scrape', ['skip-existing', 'ai-on']),
          s3: step('list', ['grid4', 'rlist']),
          s4: step('download', ['downloads', 'downloads-reviews']),
        };
      });
      await panel.click('#what-reviews');
      expectEqual(await ui(), { label: 'Reviews', s2: [false, false], s3: [false, true], s4: [false, true] }, 'Reviews');
      expectEqual(await panel.evaluate(() => [...document.querySelectorAll('#downloads-reviews .dl')].map((g) => [...g.querySelectorAll('button.fmt b')].map((b) => b.textContent))),
        [['Excel', 'CSV', 'JSON'], ['Judge.me import', 'WooCommerce'], ['Review carousel']], 'the review files');
      await panel.click('#what-products');
      expectEqual(await ui(), { label: 'List', s2: [true, true], s3: [true, false], s4: [true, false] }, 'Products');
      return 'step 3 List ⇄ Reviews · step 4 product files ⇄ review files';
    });

    await s.check('a Reviews run keeps each product\'s 3 reviews, no reviewer names, and ends on step 4 → Reviews', async () => {
      // step 3 slides each newly read review in
      await panel.evaluate(() => { window.__slid = 0; new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.classList?.contains('rcard') && n.classList.contains('in')) window.__slid++; }).observe(document.getElementById('rlist'), { childList: true }); });
      const st = await run('reviews', 50);
      const slid = await panel.evaluate(() => window.__slid);
      if (!slid) throw new Error('no review card slid in during the run');
      const end = await until(() => panel.evaluate(() => (document.body.dataset.view === 'download' && document.querySelector('.tabs button[data-tab="reviews"]').classList.contains('on') ? true : null)), { what: 'step 4 with Reviews open' });
      expectEqual(end, true, 'ends on the Reviews download');
      const items = st.items.slice(0, 6);
      expectEqual(items.map((i) => i.reviews?.length ?? 0), [3, 3, 3, 3, 3, 3], 'reviews per product');
      const r = items.find((i) => /Tan Leather Tote/.test(i.name)).reviews[0];
      expectEqual(Object.keys(r).sort(), ['date', 'stars', 'text', 'title', 'verified'], 'fields of a review');
      const all = JSON.stringify(st.items);
      for (const n of NAMES) if (all.includes(`"${n}"`) || all.includes(` ${n} `)) throw new Error(`a reviewer name was kept: ${n}`);
      return `${items.length} products × 3 reviews, ${slid} slid in · e.g. ${r.stars}★ "${r.title}" ${r.date}`;
    });

    await s.check('step 4 → Reviews: one row per review, then the CSV file', async () => {
      await show(panel, 'download');
      // a Reviews run already left it open; pressing it again would close it
      if (!(await panel.evaluate(() => document.querySelector('.tabs button[data-kind="xlsx"]').classList.contains('on')))) await panel.click('.tabs button[data-kind="xlsx"]');
      const note = await until(() => panel.evaluate(() => { const t = document.getElementById('preview-note').textContent; return /reviews? of/.test(t) ? t : null; }), { what: 'the Reviews preview' });
      if (!/^18 reviews of 6 products/.test(note)) throw new Error(`note: ${note}`);
      await panel.evaluate(() => {
        window.__file = null;
        chrome.downloads.download = async (o) => { window.__file = { name: o.filename, text: await (await fetch(o.url)).text() }; return 1; };
      });
      await panel.click('.tabs button[data-kind="csv"]');
      await panel.click('#export-go');
      const file = await until(() => panel.evaluate(() => window.__file), { what: 'the reviews file' });
      await panel.evaluate(() => { const d = document.getElementById('modal'); if (d.open) [...d.querySelectorAll('#modal-actions button')].find((b) => b.textContent === 'Close')?.click(); });
      const lines = file.text.replace(/^﻿/, '').trim().split(/\r?\n/);
      expectEqual(lines[0], 'code,product,product_url,stars,title,text,date,verified', 'header');
      expectEqual(lines.length - 1, 18, 'review rows');
      if (!/^product-reviews-.*\.csv$/.test(file.name)) throw new Error(`file name: ${file.name}`);
      return `${file.name} · ${lines.length - 1} rows`;
    });

    await s.check('step 4 → Reviews for your own store and website: Judge.me and WooCommerce files, a carousel, Copy', async () => {
      const pick = (kind) => panel.click(`.tabs button[data-kind="${kind}"]`);
      const head = () => panel.evaluate(() => [...document.querySelectorAll('#preview-body th')].map((t) => t.textContent));
      await panel.evaluate(() => { window.__clip = null; navigator.clipboard.writeText = async (t) => { window.__clip = t; }; });
      await pick('judgeme');
      expectEqual((await head()).slice(-2), ['product_handle', 'curated'], 'Judge.me columns');
      await panel.click('#export-go');
      const jm = await until(() => panel.evaluate(() => (window.__file?.name?.startsWith('judgeme') ? window.__file : null)), { what: 'the Judge.me file' });
      await panel.evaluate(() => { const d = document.getElementById('modal'); if (d.open) [...d.querySelectorAll('#modal-actions button')].find((b) => b.textContent === 'Close')?.click(); });
      expectEqual(jm.text.replace(/^﻿/, '').trim().split(/\r?\n/).length - 1, 18, 'Judge.me rows');
      await pick('woo');
      expectEqual((await head())[0], 'product_sku', 'WooCommerce first column');
      await pick('widget');
      const frame = await until(() => panel.evaluate(() => document.querySelector('#preview-body iframe.reviews-frame')?.srcdoc ?? null), { what: 'the carousel preview' });
      expectEqual((frame.match(/class="wps-card"/g) ?? []).length, 18, 'carousel cards');
      await panel.click('#reviews-copy');
      const code = await until(() => panel.evaluate(() => window.__clip), { what: 'the copied code' });
      if (!code.startsWith('<div class="wps-reviews"') || !code.includes('Review from')) throw new Error(`copied: ${code.slice(0, 80)}`);
      await pick('csv');
      await panel.evaluate(() => { window.__clip = null; });
      await panel.click('#reviews-copy');
      const tsv = await until(() => panel.evaluate(() => window.__clip), { what: 'the copied reviews' });
      expectEqual(tsv.split('\n').length - 1, 18, 'copied rows');
      return `${jm.name} · carousel of 18 · copied ${code.length} characters of code and 18 rows`;
    });

    await s.check('step 3 in Reviews: a card per review under its product; the stars filter narrows step 4 too', async () => {
      await show(panel, 'list');
      const look = () => panel.evaluate(() => ({ cards: document.querySelectorAll('#rlist .rcard').length, groups: document.querySelectorAll('#rlist .rgroup').length, count: document.getElementById('count4').textContent, c3: document.getElementById('c-list').textContent, c4: document.getElementById('c-download').textContent }));
      expectEqual(await look(), { cards: 18, groups: 6, count: '18 reviews of 6 products', c3: '18', c4: '18 reviews' }, 'all reviews');
      await panel.click('#rstars button[data-s="5"]');
      const five = await look();
      if (!(five.cards > 0 && five.cards < 18) || five.c4 !== `${five.cards} review${five.cards === 1 ? '' : 's'}`) throw new Error(JSON.stringify(five));
      await panel.click('#rstars button[data-s=""]');
      return `18 cards in 6 products · 5★ only: ${five.cards}`;
    });

    await s.check('a review with customer photos (1.13.0): small photos on its card, photo columns and the carousel in step 4, a reviews folder in the photo ZIP', async () => {
      const photos = [`${server.base}/demo-shop/img/black-chelsea-boots-1.webp`, `${server.base}/demo-shop/img/black-chelsea-boots-2.webp`];
      const it = (await state()).items[0];
      await panel.evaluate((item) => chrome.runtime.sendMessage({ type: 'items-upsert', item }), { ...it, reviews: it.reviews.map((r, i) => (i === 0 ? { ...r, photos } : r)) });
      await new Promise((done) => setTimeout(done, 600));   // the list is saved 400 ms after a change
      await panel.reload();   // the panel reads the list again (it refreshes by itself only after its own edits)
      await show(panel, 'scrape');
      await panel.click('#what-reviews');
      await show(panel, 'list');
      await until(() => panel.evaluate(() => (document.querySelectorAll('#rlist .rphotos img').length === 2 ? true : null)), { what: 'two photos on the card' });
      await panel.evaluate(() => document.querySelector('#rlist .rphotos').scrollIntoView({ block: 'center' }));   // they load when seen
      const sizes = await until(() => panel.evaluate(() => {
        const imgs = [...document.querySelectorAll('#rlist .rphotos img')];
        return imgs.every((i) => i.complete && i.naturalWidth > 0) ? imgs.map((i) => Math.round(i.getBoundingClientRect().width)) : null;
      }), { what: 'the photos to load' });
      expectEqual(sizes, [48, 48], 'the photos on the card');
      await show(panel, 'download');
      await panel.click('.fmt[data-tab="reviews"][data-kind="xlsx"]');
      const head = await until(() => panel.evaluate(() => [...document.querySelectorAll('#preview-body th')].map((t) => t.textContent)).then((h) => (h.includes('photo_2') ? h : null)), { what: 'the photo columns' });
      await panel.click('.fmt[data-tab="reviews"][data-kind="widget"]');
      await panel.waitForSelector('.reviews-frame');
      const frame = await (await panel.$('.reviews-frame')).contentFrame();   // the preview is sandboxed: its photos must still load
      const inCarousel = await until(() => frame.evaluate(() => { const im = [...document.querySelectorAll('.wps-photos img')]; return im.length && im.every((i) => i.complete && i.naturalWidth > 0) ? im.length : null; }), { what: 'the photos to load in the carousel preview' });
      expectEqual(inCarousel, 2, 'photos in the carousel');
      await panel.click('#what-products');
      await show(panel, 'download');
      await panel.click('.fmt[data-tab="media"]');
      const note = await until(() => panel.evaluate(() => document.getElementById('preview-note').textContent.match(/Customers' review photos \(2\)[^.]*\./)?.[0] ?? null), { what: 'the photo ZIP note' });
      await panel.click('#what-reviews');
      return `${head.slice(-2).join(' · ')} · ${inCarousel} in the carousel · ${note}`;
    });

    await s.check('the spreadsheet gets a reviews_read column', async () => {
      await panel.click('#what-products');
      await show(panel, 'download');
      await panel.click('.tabs button[data-tab="xlsx"]');
      const head = await until(() => panel.evaluate(() => [...document.querySelectorAll('#preview-body th')].map((t) => t.textContent)).then((h) => (h.includes('reviews_read') ? h : null)), { what: 'the reviews_read column' });
      return head.slice(head.indexOf('reviews_read') - 1, head.indexOf('reviews_read') + 1).join(' · ');
    });

    await s.check('a product page shows its reviews in step 1, copies and downloads them right there', async () => {
      const { panel: p2, shop } = await openPanel(env, `${server.base}/demo-shop/tan-leather-tote/`);
      await p2.click('#what-reviews');
      const card = await until(() => p2.evaluate(() => (document.getElementById('page-reviews').hidden ? null : {
        title: document.getElementById('page-reviews-title').textContent,
        rows: [...document.querySelectorAll('#page-reviews-list li')].map((li) => li.textContent.trim()),
      })), { what: 'the reviews card' });
      expectEqual([card.title, card.rows.length], ['Reviews on this page: 3', 3], 'the card');
      if (NAMES.some((n) => card.rows.join(' ').includes(n))) throw new Error(`a name in the card: ${card.rows.join(' | ')}`);
      await p2.evaluate(() => {
        window.__file = null;
        chrome.downloads.download = async (o) => { window.__file = { name: o.filename, text: await (await fetch(o.url)).text() }; return 1; };
        document.getElementById('page-reviews-kind').value = 'csv';
      });
      await p2.evaluate(() => { window.__clip = null; navigator.clipboard.writeText = async (t) => { window.__clip = t; }; });
      await p2.click('#page-reviews-copy');
      const clip = await until(() => p2.evaluate(() => window.__clip), { what: 'the copied reviews' });
      expectEqual(clip.split('\n').length - 1, 3, 'copied rows');
      await p2.click('#page-reviews-go');
      const file = await until(() => p2.evaluate(() => window.__file), { what: 'the reviews file' });
      const lines = file.text.replace(/^﻿/, '').trim().split(/\r?\n/);
      expectEqual(lines.length - 1, 3, 'review rows');
      if (!lines[1].includes('Tan Leather Tote')) throw new Error(`row: ${lines[1]}`);
      await p2.close(); await shop.close();
      return `${card.title} · ${card.rows[0].slice(0, 40)}… · ${file.name}`;
    });

    await s.check('a later Quick run (no reviews read) keeps the reviews already read', async () => {
      const st = await run('products', 'how-quick');
      expectEqual(st.items.slice(0, 6).map((i) => i.reviews?.length ?? 0), [3, 3, 3, 3, 3, 3], 'reviews after the Quick run');
      return 'still 3 per product';
    });

    await s.check('a product page: step 2 offers Products or Reviews; Reviews keeps its reviews, Products none', async () => {
      const { panel: p3, shop } = await openPanel(env, `${server.base}/demo-shop/red-crossbody-bag/`);
      await p3.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await show(p3, 'scrape');
      await p3.click('#what-reviews');
      const ui = await p3.evaluate(() => [document.getElementById('what-box').hidden, document.getElementById('run').hidden, document.getElementById('start').textContent]);
      expectEqual(ui, [false, true, "Read this product's reviews"], 'switch shown, category questions hidden, the button');
      await p3.click('#start');
      const item = await until(async () => { const st = await state(); return st?.items?.[0]?.reviews?.length ? st.items[0] : null; }, { what: 'the product with its reviews' });
      expectEqual(item.reviews.length, 3, 'reviews kept');
      const st1 = await until(() => p3.evaluate(() => { const t = document.getElementById('status').textContent; return /with \d+ reviews?\./.test(t) ? t : null; }), { what: 'the status' });
      await p3.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await show(p3, 'scrape');
      await p3.click('#what-products');
      expectEqual(await p3.evaluate(() => document.getElementById('start').textContent), 'Add this product to the list', 'Products button');
      await p3.click('#start');
      const plain = await until(async () => { const st = await state(); return st?.items?.length ? st.items[0] : null; }, { what: 'the product' });
      expectEqual(plain.reviews ?? null, null, 'no reviews in a products run');
      await p3.close(); await shop.close();
      return `${st1} · Products: none`;
    });
    await s.check('reading one product\'s reviews (1.13.0): step 3 shows them page by page while they are read, new cards tinted, the count in the status line', async () => {
      const local = await serve();   // the product and its review pages sit in extension-harness/
      try {
        const { panel: p5, shop } = await openPanel(env, `${local.base}/extension-harness/review-pages/product/`);
        await p5.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
        await show(p5, 'scrape');
        await p5.click('#what-reviews');
        await p5.click('#reviews-seg button[data-n="50"]');
        await p5.evaluate(() => { document.getElementById('delay').value = '1'; });
        // every change of step 3's card count while reading: [cards, tinted (new) cards, status line, step 3 shown]
        await p5.evaluate(() => {
          window.__seen = [];
          new MutationObserver(() => {
            const n = document.querySelectorAll('#rlist .rcard').length;
            if (window.__seen.at(-1)?.[0] !== n) window.__seen.push([n, document.querySelectorAll('#rlist .rcard.in').length, document.getElementById('status').textContent, document.body.dataset.view === 'list']);
          }).observe(document.body, { subtree: true, childList: true, characterData: true });
        });
        await p5.click('#start');
        const done = await until(() => p5.evaluate(() => { const t = document.getElementById('status').textContent; return /Added to the list with 9 reviews/.test(t) ? t : null; }), { timeoutMs: 30000, what: 'the 9 reviews to be added' });
        const seen = (await p5.evaluate(() => window.__seen)).filter((x) => x[0] > 0);
        expectEqual(seen.slice(0, 3).map((x) => x[0]), [3, 6, 9], 'cards in step 3, page by page');
        expectEqual(seen.slice(0, 3).map((x) => x[1]), [3, 3, 3], 'the cards just read are tinted');
        expectEqual(seen.slice(0, 3).every((x) => x[3]), true, 'step 3 is shown while reading');
        if (!/^Read 6 reviews/.test(seen[1][2])) throw new Error(`status while reading: ${seen[1][2]}`);
        const item = await until(async () => (await state())?.items?.find((x) => x.reviews?.length === 9) ?? null, { what: 'the product saved with its 9 reviews' });   // saved 400 ms after a change
        expectEqual(item.name, 'Test Linen Shirt', 'the product in the list');
        if (/Asha|Rohan|Meera/.test(JSON.stringify(item.reviews))) throw new Error('a reviewer name was kept');
        await p5.close(); await shop.close();
        return `${seen.slice(0, 3).map((x) => x[0]).join(' → ')} cards · "${seen[1][2]}" · ${done}`;
      } finally { await local.close(); }
    });

    await s.check('an Amazon product page (1.13.0): Read opens its "all reviews" page in the tab and reads all of them there', async () => {
      const local = await serve();   // the product page and its "all reviews" page sit in extension-harness/
      try {
        const { panel: p6, shop } = await openPanel(env, `${local.base}/extension-harness/review-page/dp/B0TEST00001/`);
        await p6.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
        await show(p6, 'scrape');
        await p6.click('#what-reviews');
        await p6.click('#reviews-seg button[data-n="500"]');
        expectEqual(await p6.evaluate(() => [document.getElementById('run-what').textContent, document.getElementById('start').textContent]),
          ['Amazon shows 3 reviews on this page. Reading opens its "all reviews" page in this tab and reads all (up to 500) there.', 'Open all reviews and read'], 'step 2');
        await p6.evaluate(() => { document.getElementById('delay').value = '1'; });
        await p6.click('#start');
        const done = await until(() => p6.evaluate(() => { const t = document.getElementById('status').textContent; return /Added to the list with 35 reviews/.test(t) ? t : null; }), { timeoutMs: 60000, what: 'all 35 reviews' });
        expectEqual(new URL(shop.url()).pathname, '/extension-harness/review-page/portal/customer-reviews/B0TEST00001/', 'the tab is on the product\'s own "all reviews" page');
        const item = await until(async () => (await state())?.items?.find((x) => x.reviews?.length === 35) ?? null, { what: 'the product saved with 35 reviews' });
        expectEqual([item.name, /\/dp\/B0TEST00001/.test(item.url)], ['Test Steel Bottle 1000ml', true], 'saved as the product, from its product page');
        if (/Asha|Rohan|Meera|Kabir|Sana/.test(JSON.stringify(item.reviews))) throw new Error('a reviewer name was kept');
        await p6.close(); await shop.close();
        return `${item.reviews.length} reviews · ${done}`;
      } finally { await local.close(); }
    });

    await s.check('an "all reviews" page is read as its product, and "Show 10 more reviews" is pressed in the tab until all are loaded', async () => {
      const local = await serve();   // the review page sits in extension-harness/
      try {
        const { panel: p4, shop } = await openPanel(env, `${local.base}/extension-harness/review-page/portal/customer-reviews/B0TEST00001/`);
        await p4.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
        const card = await until(() => p4.evaluate(() => (document.getElementById('page-reviews').hidden ? null : document.getElementById('page-reviews-title').textContent)), { what: 'the reviews card' });
        expectEqual(card, 'Reviews on this page: 10', 'step 1 reads the page as one product with its reviews');
        await show(p4, 'scrape');
        await p4.click('#what-reviews');
        await p4.click('#reviews-seg button[data-n="10"]');
        // the page's own count, and the button that loads more here
        expectEqual(await p4.evaluate(() => [document.getElementById('run-what').textContent, document.getElementById('start').textContent]),
          ['This is a review page: 10 of 35 reviews shown. More are loaded in this tab, up to 10.', 'Load and read the reviews'], 'step 2');
        await p4.click('#reviews-seg button[data-n="500"]');
        await p4.click('#start');
        const item = await until(async () => { const st = await state(); return st?.items?.[0]?.reviews?.length === 35 ? st.items[0] : null; }, { timeoutMs: 60000, what: 'all 35 reviews' });
        expectEqual([item.name, item.url, item.rating, item.reviewCount], ['Test Steel Bottle 1000ml', `${local.base}/dp/B0TEST00001`, 4.2, 1204], 'the product');
        const r0 = item.reviews[0];   // compared field by field: storage hands the fields back in its own order
        expectEqual([r0.stars, r0.title, r0.text, r0.date, r0.verified], [2, 'Review title 1', 'Review text 1. Second line 1.', '2026-10-02', true], 'the first review');
        if (/Asha|Rohan|Meera|Kabir|Sana/.test(JSON.stringify(item.reviews))) throw new Error('a reviewer name was kept');
        expectEqual(await shop.evaluate(() => document.querySelectorAll('[data-hook="review"]').length), 35, 'reviews now shown in the tab');
        const st = await until(() => p4.evaluate(() => { const t = document.getElementById('status').textContent; return /35 review/.test(t) ? t : null; }), { what: 'the status' });
        await p4.close(); await shop.close();
        return `${item.reviews.length} reviews · ${st}`;
      } finally { await local.close(); }
    });
  } finally {
    await panel?.close().catch(() => undefined);
    await env.close();
    await server.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
