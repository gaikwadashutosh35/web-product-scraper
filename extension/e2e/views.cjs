// End-to-end (1.9.0): the quieter panel. Four numbered steps (1 Products, 2 Scrape, 3 List, 4 Download), each its own
// screen with a Next button; the tables open as a compact list (photo, name, price) and a labelled Table view button
// shows every column, remembered; Settings opens from the gear and Back returns. Real extension on the sample shop.
const path = require('path');
const { ROOT, serve, launch, openPanel, status, show, answerScrapeAgain, suite, expectEqual, until } = require('./lib.cjs');

async function main() {
  const s = suite('views');
  console.log('views');
  const server = await serve(path.join(ROOT, 'extension-store', 'landing-site'));
  const env = await launch('views');
  // the other checks read the full table; this one starts from the default, the compact list
  await env.sw.evaluate(() => chrome.storage.local.remove('gridMode'));
  try {
    const { panel, errors } = await openPanel(env, `${server.base}/demo-shop/`);
    await status(panel);
    const view = () => panel.evaluate(() => ({ on: document.body.dataset.view, shown: ['page', 'scrape', 'list', 'download', 'settings'].filter((v) => !document.getElementById(`view-${v}`).hidden) }));

    await s.check('the page opens as a compact list: photo, name, price and SKU on each row', async () => {
      const rows = await panel.evaluate(() => [...document.querySelectorAll('#grid1 .plist li')].map((li) => ({ name: li.querySelector('.nm').textContent, meta: `${li.querySelector('.mt').textContent} ${li.querySelector('.pr').textContent}`, photo: !!li.querySelector('img.th') })));
      expectEqual(rows.length, 6, 'rows');
      expectEqual(rows[0].name, 'White Leather Sneakers', 'first name');
      if (!/2,499/.test(rows[0].meta) || !/3,999/.test(rows[0].meta) || !/YS-001/.test(rows[0].meta) || /\.00/.test(rows[0].meta)) throw new Error(`meta: ${rows[0].meta}`);
      expectEqual(rows.every((r) => r.photo), true, 'a photo on every row');
      expectEqual(await panel.evaluate(() => document.querySelector('#grid1 table')), null, 'no table');
      expectEqual(await view(), { on: 'page', shown: ['page'] }, 'only This page shown');
      return `${rows[0].name} · ${rows[0].meta}`;
    });

    await s.check('the side panel is on only for the tab where the icon was clicked: other shop tabs do not get it', async () => {
      // two tabs of the sample shop, the icon clicked on neither (the panel here is opened as a page, not by the icon)
      const other = await env.ctx.newPage();
      await other.goto(`${server.base}/demo-shop/page/2/`);
      await panel.waitForTimeout(800);
      const on = await env.sw.evaluate(async () => {
        const tabs = (await chrome.tabs.query({})).filter((t) => /^https?:/.test(t.url ?? ''));
        const opts = await Promise.all(tabs.map(async (t) => ({ id: t.id, ...(await chrome.sidePanel.getOptions({ tabId: t.id })) })));
        return { tabs: tabs.length, on: opts.filter((o) => o.enabled).length };
      });
      await other.close();
      expectEqual(on.on, 0, `shop tabs with the panel on (of ${on.tabs})`);
      return `${on.tabs} shop tabs, the panel on none`;
    });

    await s.check('four numbered steps, one at a time: Next moves on, any step can be opened, Settings returns', async () => {
      const steps = await panel.evaluate(() => [...document.querySelectorAll('#tabbar [role="tab"]')].map((b) => `${b.querySelector('.n').textContent}${b.querySelector('.l').textContent}`));
      expectEqual(steps, ['1Products', '2Scrape', '3List', '4Download'], 'the step bar');
      expectEqual([await panel.isVisible('#next-scrape'), await panel.isVisible('#start')], [true, false], 'step 1: Next, no Scrape button');
      await panel.click('#next-scrape');
      expectEqual(await view(), { on: 'scrape', shown: ['scrape'] }, 'step 2');
      expectEqual([await panel.isVisible('#start'), await panel.isVisible('#export-page'), await panel.isVisible('#page-from')], [true, false, true], 'step 2: the settings and the Scrape button');
      await panel.click('#tab-list');
      expectEqual(await view(), { on: 'list', shown: ['list'] }, 'step 3');
      expectEqual([await panel.isVisible('#next-download'), await panel.isVisible('#start')], [true, false], 'step 3: Next to Download');
      await panel.click('#next-download');
      expectEqual(await view(), { on: 'download', shown: ['download'] }, 'step 4');
      await panel.click('#open-settings');
      expectEqual(await view(), { on: 'settings', shown: ['settings'] }, 'Settings');
      expectEqual(await panel.isVisible('#tabbar'), false, 'no step bar in Settings');
      await panel.click('#view-back');
      expectEqual((await view()).on, 'download', 'Back from Settings returns to the step it came from');
      return steps.join(' · ');
    });

    await s.check('the step bar shows each step\'s state under its name, and a tick on the steps before this one', async () => {
      const states = () => panel.evaluate(() => [...document.querySelectorAll('#tabbar [role="tab"]')].map((b) => [b.querySelector('.c').textContent, b.classList.contains('done')]));
      await show(panel, 'page');
      expectEqual(await states(), [['6 found', false], ['1 page', false], ['empty', false], ['', false]], 'on step 1');
      await show(panel, 'download');
      expectEqual((await states()).map((x) => x[1]), [true, true, true, false], 'the steps before step 4 are ticked');
      await show(panel, 'page');
      return (await states()).map((x) => x[0] || '–').join(' · ');
    });

    await s.check('step 1 opens with a card for the page: its kind, its page of the listing and how it is read', async () => {
      await show(panel, 'page');
      const card = await panel.evaluate(() => ({ badge: document.getElementById('page-badge').textContent, tags: [...document.querySelectorAll('#page-tags .tag')].map((t) => t.textContent) }));
      expectEqual(card, { badge: 'L', tags: ['Collection page', 'Page 1 of 2', 'Product cards'] }, 'the page card');
      return card.tags.join(' · ');
    });

    await s.check('step 4 shows every format; Export page on step 1 holds this page\'s formats', async () => {
      await show(panel, 'page');
      await panel.click('#export-page summary');
      const page = await panel.evaluate(() => [...document.querySelectorAll('#export-page .menu-pop button')].filter((b) => b.offsetParent).map((b) => b.textContent));
      expectEqual(page, ['Excel (.xlsx)', 'CSV', 'JSON', 'Open in Google Sheets', 'Copy table', 'PDF catalogue'], 'Export page');
      await panel.keyboard.press('Escape');
      expectEqual(await panel.evaluate(() => document.getElementById('export-page').open), false, 'Esc closes it');
      await show(panel, 'download');
      const formats = await panel.evaluate(() => [...document.querySelectorAll('#downloads button')].filter((b) => b.offsetParent).map((b) => (b.querySelector('b') ?? b).textContent));
      expectEqual(formats, ['Excel', 'CSV', 'JSON', 'Open in Google Sheets', 'Copy table', 'Shop import', 'Photos and videos', 'PDF catalogue', 'Website'], 'step 4 formats');
      await panel.click('#downloads .tabs button[data-tab="csv"]');
      // the list is empty here, so the preview says so
      expectEqual(await panel.evaluate(() => [document.querySelector('#downloads [data-tab="csv"]').classList.contains('on'), !document.getElementById('preview').hidden, document.getElementById('preview-note').textContent]), [true, true, 'Nothing to export yet.'], 'a format opens its preview');
      return `${page.length} + ${formats.length} entries`;
    });

    await s.check('PDF catalogue in step 4 shows its details form; the same details are in Settings', async () => {
      await show(panel, 'download');
      await panel.click('#downloads .tabs button[data-tab="pdf"]');
      const here = await panel.evaluate(() => [document.getElementById('view-download').contains(document.getElementById('biz-name')), !document.getElementById('pdf-slot').hidden]);
      expectEqual(here, [true, true], 'the form under PDF catalogue');
      expectEqual(await panel.isVisible('#biz-logo'), true, 'the logo picker is there too');
      await panel.fill('#biz-name', 'Your Shop');
      await panel.dispatchEvent('#biz-name', 'change');
      // saved like any catalogue detail (the list is empty here, so the preview only says there is nothing to export)
      await until(async () => (await panel.evaluate(async () => (await chrome.storage.sync.get('business')).business?.name)) === 'Your Shop', { what: 'the name to be saved' });
      await panel.click('#downloads .tabs button[data-tab="csv"]');
      expectEqual(await panel.isVisible('#biz-name'), false, 'hidden for the other formats');
      await panel.click('#open-settings');
      expectEqual(await panel.evaluate(() => [document.getElementById('view-settings').contains(document.getElementById('biz-name')), document.getElementById('biz-name').value]), [true, 'Your Shop'], 'Settings shows the same details');
      await panel.click('#view-back');
      return 'name typed in step 4 is in Settings';
    });

    await s.check('step 2: pages as This page / All / Choose, then Quick or Full as two cards with their time, then how many', async () => {
      await show(panel, 'scrape');
      const state = () => panel.evaluate(() => ({ on: [...document.querySelectorAll('#pages-seg button')].filter((b) => b.classList.contains('on')).map((b) => b.textContent), times: [document.getElementById('quick-time').textContent, document.getElementById('follow-time').textContent] }));
      const order = await panel.evaluate(() => [...document.querySelectorAll('#run > .q > b')].filter((b) => b.offsetParent).map((b) => b.textContent));   // the ones shown
      expectEqual(order.slice(0, 3), ['Pages', 'Detail', 'How many'], 'the questions in order');   // "What to scrape" sits above them (#what-box)
      expectEqual(await panel.evaluate(() => [...document.querySelectorAll('#pages-seg button')].map((b) => b.textContent)), ['This page', 'All 2 pages', 'Choose…'], 'the page choices');
      expectEqual((await state()).on, ['This page'], 'this page at first');
      await panel.click('#pages-all');
      const all = await state();
      expectEqual(all.on, ['All 2 pages'], 'all pages');
      if (!all.times[0] || !all.times[1] || all.times[0] === all.times[1]) throw new Error(`times: ${all.times}`);
      await panel.click('#pages-choose');
      expectEqual(await panel.evaluate(() => document.activeElement.id), 'page-from', 'Choose… goes to the From box');
      await panel.click('#pages-this');
      return `${all.on} · Quick ${all.times[0]} · Full ${all.times[1]}`;
    });

    await s.check('step 2 estimates the scrape time, longer for Full than for Quick', async () => {
      await show(panel, 'scrape');
      const est = () => panel.evaluate(() => document.getElementById('estimate').textContent);
      await panel.evaluate(() => { const t = document.getElementById('page-to'); t.value = '2'; t.dispatchEvent(new Event('input')); const q = document.getElementById('how-quick'); q.checked = true; q.dispatchEvent(new Event('change')); });
      const quick = await est();
      await panel.evaluate(() => { const f = document.getElementById('follow'); f.checked = true; f.dispatchEvent(new Event('change')); });
      const full = await est();
      if (!/^Estimated time: /.test(quick) || !/^Estimated time: /.test(full)) throw new Error(`estimates: "${quick}" / "${full}"`);
      if (quick === full) throw new Error(`the same estimate for Quick and Full: ${full}`);
      expectEqual([await panel.isVisible('#estimate'), (await show(panel, 'page'), await panel.isVisible('#estimate'))], [true, false], 'shown on step 2 only');
      return `Quick: ${quick} · Full: ${full}`;
    });

    await s.check('code prefix in step 2 is the same setting as in Settings', async () => {
      await show(panel, 'scrape');
      await panel.fill('#code-prefix-2', 'ab');
      const got = await until(() => panel.evaluate(async () => {
        const stored = (await chrome.storage.sync.get('codePrefix')).codePrefix;
        return stored === 'AB' ? [document.getElementById('code-prefix-2').value, document.getElementById('code-prefix').value, stored] : null;
      }), { what: 'the prefix to be saved' });
      expectEqual(got, ['AB', 'AB', 'AB'], 'step 2 box, Settings box, saved');
      await panel.fill('#code-prefix-2', '');
      return 'AB in step 2 = AB in Settings';
    });

    await s.check('scrape again: pressing Scrape with products in the list asks; step 1 clears the list and reads the page again', async () => {
      const items = () => panel.evaluate(async () => ((await chrome.storage.local.get('state')).state?.items ?? []).length);
      const runOnce = async (answer) => {
        await show(panel, 'scrape');
        await panel.evaluate(() => { const q = document.getElementById('how-quick'); q.checked = true; q.dispatchEvent(new Event('change')); document.getElementById('delay').value = '1'; const t = document.getElementById('page-to'); t.value = '1'; t.dispatchEvent(new Event('input')); });
        // every run start is announced to the panel; count them to know this run happened
        const runs = await panel.evaluate(() => { if (window.__runs === undefined) { window.__runs = 0; chrome.runtime.onMessage.addListener((m) => { if (m?.type === 'run-started') window.__runs++; }); } return window.__runs; });
        await panel.click('#start');
        let buttons = null;
        if (answer) {
          await until(() => panel.evaluate(() => document.getElementById('modal').open), { what: 'the question' });
          buttons = await panel.evaluate(() => [...document.querySelectorAll('#modal-actions button')].map((b) => b.textContent));
          await panel.locator('#modal-actions button', { hasText: answer }).click();
        }
        const st = await until(async () => { const r = await panel.evaluate(async () => ({ n: window.__runs, s: (await chrome.runtime.sendMessage({ type: 'crawl-status' })) })); return r.n > runs && !r.s.running && r.s.items.length ? r.s : null; }, { timeoutMs: 60000, what: 'the run' });
        return { st, buttons };
      };
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await show(panel, 'page');
      await until(async () => (await panel.evaluate(() => document.getElementById('again').hidden)) === true, { what: 'no scrape-again line with an empty list' });
      const first = await runOnce(null);
      expectEqual(first.st.items.length, 6, 'first run');
      const again = await runOnce('Clear and scrape again');
      expectEqual(again.buttons, ['Cancel', 'Add to the list', 'Clear and scrape again'], 'the question');
      expectEqual([again.st.items.length, again.st.skipped], [6, 0], 'read again from an empty list, nothing skipped');
      await show(panel, 'page');
      // the panel catches up with the finished run on its next refresh
      const line = await until(() => panel.evaluate(() => { const a = document.getElementById('again'); return !a.hidden && /6 products/.test(a.textContent) ? a.textContent : null; }), { what: 'the scrape-again line' });
      if (!/6 products/.test(line)) throw new Error(`line: ${line}`);
      await panel.click('#again-go');
      await panel.locator('#modal-actions button', { hasText: 'Clear the list' }).click();
      await until(async () => (await items()) === 0, { what: 'an empty list' });
      await until(() => panel.evaluate(() => /Page read again at/.test(document.getElementById('regen-note').textContent)), { what: 'the page read again' });
      expectEqual(await panel.evaluate(() => document.getElementById('again').hidden), true, 'line gone with the list');
      return `${line.trim()} → cleared and read again`;
    });

    await s.check('Table view shows every column and is remembered', async () => {
      await show(panel, 'page');
      await panel.click('#mode1');
      expectEqual(await panel.evaluate(() => document.querySelector('#mode1 .mode-l').textContent), 'List view', 'the button says how to go back');
      const head = await panel.evaluate(() => [...document.querySelectorAll('#grid1 thead th')].map((th) => th.querySelector('span')?.textContent.trim() ?? '').filter(Boolean));
      for (const want of ['name', 'sku', 'price', 'mrp']) if (!head.includes(want)) throw new Error(`header: ${head.join(', ')}`);
      expectEqual(await panel.isVisible('#cols1'), true, 'Columns button in Table view');
      await panel.reload();
      const again = await until(() => panel.evaluate(() => (document.querySelector('#grid1 tbody tr') ? [true, document.getElementById('mode1').getAttribute('aria-pressed')] : null)), { what: 'the page read again' }).catch(() => [false, null]);
      expectEqual(again, [true, 'true'], 'still a table after reopening');
      await panel.click('#mode1');
      expectEqual(await panel.evaluate(() => [!!document.querySelector('#grid1 .plist'), document.getElementById('cols1').offsetParent === null]), [true, true], 'back to the list, Columns hidden');
      expectEqual(errors, [], 'panel errors');
      return head.slice(0, 6).join(', ');
    });

    await s.check('step 4 picks the rows first (All, Ticked, Changed), then lists the files in two groups', async () => {
      await show(panel, 'scrape');
      await panel.evaluate(() => { const q = document.getElementById('how-quick'); q.checked = true; q.dispatchEvent(new Event('change')); document.getElementById('delay').value = '1'; const t = document.getElementById('page-to'); t.value = '1'; t.dispatchEvent(new Event('input')); });
      await panel.click('#start'); await answerScrapeAgain(panel);
      await until(() => env.sw.evaluate(async () => { const s = (await chrome.storage.local.get('state')).state; return s && !s.running && s.items.length === 6; }), { timeoutMs: 60000, what: 'the run' });
      await panel.evaluate(() => { const d = document.getElementById('modal'); if (d.open) d.close(); });
      const pick = () => panel.evaluate(() => ({ labels: [...document.querySelectorAll('#rows-pick button')].map((b) => b.textContent), on: document.querySelector('#rows-pick button.on')?.dataset.rows, off: [...document.querySelectorAll('#rows-pick button')].filter((b) => b.disabled).map((b) => b.dataset.rows), n: document.getElementById('count-dl').textContent }));
      await show(panel, 'download');
      await until(async () => (await pick()).n === '6 rows to download' || null, { what: 'six rows' }).catch(() => null);
      expectEqual(await pick(), { labels: ['All 6', 'Ticked 0', 'Changed 0'], on: 'all', off: ['ticked', 'changed'], n: '6 rows to download' }, 'nothing ticked');
      await show(panel, 'list');
      await panel.click('#mode4');
      for (const n of [1, 2]) await panel.click(`#grid4 tbody tr:nth-child(${n}) td.tick input`);
      await show(panel, 'download');
      expectEqual(await pick(), { labels: ['All 6', 'Ticked 2', 'Changed 0'], on: 'ticked', off: ['changed'], n: '2 rows to download' }, 'two ticked: those');
      await panel.click('#rows-pick button[data-rows="all"]');
      expectEqual((await pick()).n, '6 rows to download', 'All takes every row although two are ticked');
      const groups = await panel.evaluate(() => [...document.querySelectorAll('#downloads .dl')].map((g) => [...g.querySelectorAll('button.fmt b')].map((b) => b.textContent)));
      expectEqual(groups, [['Excel', 'CSV', 'JSON'], ['Shop import', 'Photos and videos', 'PDF catalogue', 'Website']], 'the two groups');
      await show(panel, 'list');
      await panel.click('#mode4');
      return `${(await pick()).labels.join(' / ')} · ${groups.map((g) => g.length).join(' + ')} files`;
    });
  } finally {
    await env.close();
    await server.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
