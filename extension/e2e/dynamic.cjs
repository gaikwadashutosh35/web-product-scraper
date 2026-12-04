// End-to-end: listings that grow (quality gate 5) and single-page navigation, with the real extension.
const { serve, launch, openPanel, status, rows, suite, expectEqual, until } = require('./lib.cjs');

async function main() {
  const server = await serve();
  const env = await launch('dynamic');
  const s = suite('dynamic');
  console.log('dynamic listings');
  try {
    await s.check('infinite scroll: rows grow with scroll rounds', async () => {
      const { shop, panel, errors } = await openPanel(env, `${server.base}/extension-harness/dynamic-shop/infinite.html`);
      expectEqual(await rows(panel), 20, 'rows before scrolling');
      await panel.evaluate(() => { document.getElementById('scroll-rounds').value = '3'; document.getElementById('expand-now').click(); });
      const after = await until(async () => ((await rows(panel)) === 60 ? 60 : null), { timeoutMs: 30000, what: '60 rows' });
      // gate 5: the panel shows exactly the products the page now shows
      const visible = await shop.evaluate(() => document.querySelectorAll('#grid .card').length);
      expectEqual(after, visible, 'rows vs cards on the page');
      expectEqual(errors, [], 'panel errors');
      await shop.close(); await panel.close();
      return `20 → ${after} rows, ${visible} cards on the page`;
    });

    await s.check('load more: rows grow with button presses, reviews button untouched', async () => {
      const { shop, panel, errors } = await openPanel(env, `${server.base}/extension-harness/dynamic-shop/loadmore.html`);
      expectEqual(await rows(panel), 12, 'rows before pressing');
      await panel.evaluate(() => { document.getElementById('load-more').value = '5'; document.getElementById('expand-now').click(); });
      const after = await until(async () => ((await rows(panel)) === 36 ? 36 : null), { timeoutMs: 30000, what: '36 rows' });
      const visible = await shop.evaluate(() => document.querySelectorAll('#grid .card').length);
      expectEqual(after, visible, 'rows vs cards on the page');
      expectEqual(await shop.title(), 'Load-more earrings – Demo Shop', 'the reviews button must not be pressed');
      expectEqual(errors, [], 'panel errors');
      await shop.close(); await panel.close();
      return `12 → ${after} rows; stopped when the button went away`;
    });

    await s.check('a page that draws its products late is read again, not left as one product', async () => {
      const url = `${server.base}/extension-harness/dynamic-shop/late.html`;
      const { shop, panel, errors } = await openPanel(env, url);
      const st = await until(async () => { const t = await status(panel); return t.startsWith('Collection page') ? t : null; }, { timeoutMs: 15000, what: 'the collection after the cards appear' })
        .catch(async () => { throw new Error(`still "${await status(panel)}"`); });
      expectEqual(await rows(panel), 8, 'rows');
      expectEqual(errors, [], 'panel errors');
      await shop.close(); await panel.close();
      return st;
    });

    await s.check('scrolling a screen at a time loads photos that appear only on screen', async () => {
      const url = `${server.base}/extension-harness/dynamic-shop/lazy-photos.html`;
      const loaded = (shop) => shop.evaluate(() => [...document.querySelectorAll('#grid img')].filter((i) => i.getAttribute('src')).length);
      // the shop in front, as beside the side panel (here the panel is a tab of its own, which hides the shop)
      const expand = (shop, tabId, step) => shop.bringToFront().then(() => env.sw.evaluate(([id, st]) => chrome.tabs.sendMessage(id, { type: 'expand', rounds: 1, clicks: 0, waitMs: 300, step: st }), [tabId, step]));
      const jump = await openPanel(env, url);
      await expand(jump.shop, jump.tabId, false);
      const byJump = await loaded(jump.shop);
      await jump.shop.close(); await jump.panel.close();
      const { shop, panel, tabId, errors } = await openPanel(env, url);
      await expand(shop, tabId, true);
      const bySteps = await loaded(shop);
      expectEqual(bySteps, 40, 'photos loaded, a screen at a time');
      if (byJump >= 40) throw new Error('the jump to the bottom loaded every photo: the page does not test anything');
      expectEqual(errors, [], 'panel errors');
      await shop.close(); await panel.close();
      return `jump: ${byJump}/40 photos, a screen at a time: ${bySteps}/40`;
    });

    await s.check('SPA navigation: the panel follows history.pushState', async () => {
      const { shop, panel, errors } = await openPanel(env, `${server.base}/extension-harness/spa-test.html`);
      expectEqual(await status(panel), 'Collection page: 2 products found.', 'status before');
      await shop.click('#more');
      const st = await until(async () => { const t = await status(panel); return t.includes('4 products') ? t : null; }, { timeoutMs: 10000, what: '4 products after pushState' });
      const shown = await panel.evaluate(() => document.getElementById('page').textContent.trim());
      if (!shown.endsWith('?page=2')) throw new Error(`panel shows ${shown}, not the new URL`);
      expectEqual(errors, [], 'panel errors');
      await shop.close(); await panel.close();
      return `${st} at ${shown.split('/').pop()}`;
    });
  } finally {
    await env.close();
    await server.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
