// End-to-end: "Teach this site" with real clicks on a shop the scraper cannot read by itself
// (extension-harness/teach-shop: hashed class names, no structured data, product URLs no platform knows).
const { serve, launch, openPanel, status, show, rows, suite, expectEqual, until } = require('./lib.cjs');

async function main() {
  const server = await serve();
  const BASE = `${server.base}/extension-harness/teach-shop`;
  const LIST = `${BASE}/shop.html?category=rings`;
  // cards without prices: not read by itself (1.10.0 reads plain cards that show a price, as shop.html's)
  const UNREAD = `${BASE}/new.html`;
  const P1 = `${BASE}/item/1001-alpha-ring.html`;
  const P2 = `${BASE}/item/1002-beta-ring.html`;
  const env = await launch('teach');
  const s = suite('teach');
  console.log('teach this site');
  const { shop, panel, errors } = await openPanel(env, UNREAD);
  panel.on('dialog', (d) => void d.accept());

  const ruleLabels = () => panel.evaluate(() => [...document.querySelectorAll('#teach-rules .rule b')].map((b) => b.textContent));
  const pick = async (label, click) => {
    await panel.evaluate(() => { document.getElementById('teach').open = true; });
    const row = panel.locator('#teach-rules .rule').filter({ has: panel.locator('b', { hasText: new RegExp(`^${label}$`) }) });
    await row.locator('button', { hasText: 'Pick' }).click();
    // click only once the picker is listening, else the click reaches the shop itself
    const overlay = shop.locator('[data-web-product-scraper="picker"]');
    await overlay.waitFor({ state: 'attached' });
    await click();
    await overlay.waitFor({ state: 'detached' });
    // the rule shows its selector once the draft holds it
    await until(() => row.locator('code').count(), { what: `the ${label} rule in the draft` });
  };
  const stored = () => env.sw.evaluate(async () => (await chrome.storage.sync.get('profile:localhost'))['profile:localhost'] ?? null);

  try {
    await s.check('unrecognised listing offers the Product card rule', async () => {
      const open = await panel.evaluate(() => document.getElementById('teach').open);
      const labels = await ruleLabels();
      if (!open) throw new Error('the teach section did not open on an unrecognised page');
      if (!labels.includes('Product card') || !labels.includes('Price')) throw new Error(`rules offered: ${labels.join(', ')}`);
      return labels.join(', ');
    });

    await shop.goto(LIST);
    await until(async () => (await rows(panel)) === 3, { what: 'the plain cards read' }).catch(() => undefined);

    await s.check('picking a card reads every row without navigating the shop', async () => {
      await pick('Product card', () => shop.click('.q7Rt span >> nth=1'));
      expectEqual(shop.url(), LIST, 'shop URL after the picking click');
      await until(async () => (await rows(panel)) === 3, { what: '3 rows' }).catch(() => undefined);
      expectEqual(await rows(panel), 3, 'rows');
      await pick('Next page', () => shop.click('a.Mm2k'));
      expectEqual(shop.url(), LIST, 'shop URL after picking the next link');
      await panel.click('#teach-save');
      const p = await until(async () => { const v = await stored(); return v?.selectors?.productList ? v : null; }, { what: 'the saved profile' }).catch(() => stored());
      if (!p?.selectors?.productList || !p.productUrlPatterns?.length) throw new Error(`saved profile incomplete: ${JSON.stringify(p)}`);
      return `3 rows; product URL rule ${p.productUrlPatterns[0]}`;
    });

    await s.check('picked fields and photos read the product, the recommendation photo stays out', async () => {
      await shop.goto(P1);
      await until(async () => (await status(panel)).includes('Alpha Ring'), { what: 'product page read' });
      await pick('Name', () => shop.click('.aB3dE'));
      await pick('Price', () => shop.click('.Vv8q'));
      await pick('Photos', () => shop.click('.gL4ry li:nth-child(2) img'));
      expectEqual(await shop.title(), 'Alpha Ring', 'the shop did not react to the clicks');
      const read = () => panel.evaluate(() => ({ price: document.getElementById('price').value, photos: document.querySelectorAll('#images label').length }));
      const got = await until(async () => { const g = await read(); return g.price === '1299' && g.photos === 3 ? g : null; }, { what: 'the product read with the draft' }).catch(read);
      expectEqual(got, { price: '1299', photos: 3 }, 'product read with the draft');
      await panel.click('#teach-save');
      await until(async () => (await stored())?.selectors?.name, { what: 'the profile saved with the product rules' });
      return got;
    });

    await s.check('a saved profile reads another product page and counts it', async () => {
      await shop.goto(P2);
      await until(async () => (await status(panel)).includes('Beta Ring'), { what: 'second product read' });
      const got = await panel.evaluate(() => ({ name: document.getElementById('name').value, price: document.getElementById('price').value, photos: document.querySelectorAll('#images label').length, state: document.getElementById('teach-state').textContent.trim() }));
      expectEqual({ name: got.name, price: got.price, photos: got.photos }, { name: 'Beta Ring', price: '899', photos: 3 }, 'second product');
      if (!/worked on 1 other page/.test(got.state)) throw new Error(`teach state: ${got.state}`);
      return got.state;
    });

    await s.check('a run uses the saved profile in background tabs', async () => {
      await shop.goto(LIST);
      await until(async () => (await rows(panel)) === 3, { what: 'listing read' });
      await panel.evaluate(() => {
        const follow = document.getElementById('follow'); follow.checked = true; follow.dispatchEvent(new Event('change'));
        document.getElementById('delay').value = '1';
        document.getElementById('settle').value = '0.5';
      });
      await show(panel, 'scrape');
      await panel.click('#start');
      const state = await until(async () => {
        const st = (await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state ?? null));
        return st && !st.running && st.items?.length >= 3 ? st : null;
      }, { timeoutMs: 60000, stepMs: 1000, what: 'the run to finish' });
      const items = state.items.map((i) => [i.name, i.price, i.images.length]).sort((a, b) => a[1] - b[1]);
      expectEqual(items, [['Gamma Ring', 499, 3], ['Beta Ring', 899, 3], ['Alpha Ring', 1299, 3]], 'run results');
      return `${state.done}/${state.total} products, ${state.failed.length} failed`;
    });

    await s.check('settings rejects a broken profile and deletes one', async () => {
      await show(panel, 'settings');
      await panel.locator('#profiles .rule button', { hasText: 'Edit' }).first().click();
      await panel.locator('.profile-edit textarea').fill(JSON.stringify({ host: 'localhost', selectors: { name: 'div[' } }));
      await panel.locator('.profile-edit button', { hasText: 'Save' }).click();
      const hint = () => panel.evaluate(() => document.querySelector('.profile-edit .hint')?.textContent ?? '');
      const msg = await until(hint, { what: 'the rejection message' }).catch(hint);
      if (!/not a valid CSS selector/.test(msg)) throw new Error(`no rejection message: ${msg}`);
      await panel.locator('#profiles .rule button', { hasText: 'Delete' }).first().click();
      await until(async () => (await stored()) === null, { what: 'the profile deleted' }).catch(() => undefined);
      expectEqual(await stored(), null, 'profile after delete');
      expectEqual(errors, [], 'panel errors');
      return msg;
    });
  } finally {
    await env.close();
    await server.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
