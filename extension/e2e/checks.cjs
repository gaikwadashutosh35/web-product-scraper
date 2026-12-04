// End-to-end (1.8.0): the check above the downloads. Five products go into the list (one without a price, two that
// share a SKU, one without a SKU); the line counts them, "Show them" narrows the list to the flagged rows with the
// reason beside each name, and "Show all" brings every row back, with the exports' columns unchanged.
const path = require('path');
const { ROOT, serve, launch, openPanel, status, show, suite, expectEqual, until } = require('./lib.cjs');

const product = (n, o = {}) => ({
  at: n, url: `https://shop.example/p/${n}`, sourceWebsite: 'shop.example', platform: 'generic', name: `Item ${n}`, sku: `SKU-${n}`, externalId: null,
  price: 100 + n, mrp: null, currency: 'INR', category: null, brand: null, description: null, images: [`https://shop.example/img/${n}.jpg`],
  videos: [], detail: true, code: null, status: 'collected', error: null, ...o,
});
const LIST = [product(1), product(2, { price: null }), product(3, { sku: 'SAME' }), product(4, { sku: 'SAME' }), product(5, { sku: null })];

async function main() {
  const s = suite('export check');
  console.log('export check');
  const server = await serve(path.join(ROOT, 'extension-store', 'landing-site'));
  const env = await launch('checks');
  try {
    const { panel, errors } = await openPanel(env, `${server.base}/demo-shop/`);
    await status(panel);
    await panel.evaluate(async (items) => { for (const item of items) await chrome.runtime.sendMessage({ type: 'items-restore', url: item.url, item, index: 0 }); }, LIST);
    await panel.reload();
    await show(panel, 'list');
    const names = () => panel.evaluate(() => [...document.querySelectorAll('#grid4 tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent.trim()).find((t) => /^Item \d$/.test(t))).sort());
    const header = () => panel.evaluate(() => [...document.querySelectorAll('#grid4 thead th')].map((th) => th.querySelector('span')?.textContent.trim() ?? ''));
    const line = () => panel.evaluate(() => document.getElementById('checks-text').textContent);

    await s.check('the line above the downloads counts the rows worth a look, and the products without a SKU', async () => {
      await until(async () => (await names()).length === 5, { what: 'five rows in the list' });
      const text = await line();
      expectEqual(text, '5 rows · 3 need a look: 1 without a price, 2 with the same SKU as another product · 1 without SKU.', 'summary');
      expectEqual(await panel.evaluate(() => document.getElementById('checks-show').textContent), 'Show them', 'button');
      return text;
    });

    await s.check('"Show them" lists only those rows, with the reason beside the name', async () => {
      await panel.click('#checks-show');
      await until(async () => (await names()).length === 3, { what: 'three rows' });
      expectEqual(await names(), ['Item 2', 'Item 3', 'Item 4'], 'flagged rows');
      const h = await header();
      if (h.indexOf('needs a look') !== h.indexOf('name') + 1) throw new Error(`header: ${h.join(' | ')}`);
      const reasons = await panel.evaluate(() => {
        const i = [...document.querySelectorAll('#grid4 thead th')].findIndex((th) => th.querySelector('span')?.textContent.trim() === 'needs a look');
        return [...document.querySelectorAll('#grid4 tbody tr')].map((tr) => tr.cells[i].textContent.trim()).sort();
      });
      expectEqual(reasons, ['no price', 'same SKU as another product', 'same SKU as another product'], 'reasons');
      expectEqual(await line(), 'Showing only the 3 rows that need a look; the downloads take these rows too.', 'line');
      return reasons.join(' · ');
    });

    await s.check('"Show all" brings every row back; the Excel columns never include the check', async () => {
      await panel.click('#checks-show');
      await until(async () => (await names()).length === 5, { what: 'five rows again' });
      if ((await header()).includes('needs a look')) throw new Error('reason column still shown');
      await show(panel, 'download');
      await panel.click('#downloads .tabs button[data-tab="xlsx"]');
      const note = await panel.evaluate(() => document.getElementById('preview-note').textContent);
      if (!/of 5 row/.test(note)) throw new Error(`preview: ${note}`);
      const cols = await panel.evaluate(() => [...document.querySelectorAll('#preview-body thead th')].map((th) => th.textContent));
      if (cols.some((c) => /look|issue|check/i.test(c))) throw new Error(`export columns: ${cols.join(', ')}`);
      expectEqual(errors, [], 'panel errors');
      return note;
    });
  } finally {
    await env.close();
    await server.close();
  }
  return s.save();
}

if (require.main === module) main().then((ok) => process.exit(ok ? 0 : 1), (err) => { console.error(err); process.exit(1); });
module.exports = main;
