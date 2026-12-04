// End-to-end (1.11.0): AI tags in step 4, with the real extension on the local photo shop. The AI tags server is
// answered here (no request leaves the machine): every product gets the category "Rings" and the tags "gold, ring".
const { serve, launch, openPanel, show, answerScrapeAgain, suite, expectEqual, until } = require('./lib.cjs');

const AI_URL = 'https://wps-ai.gaikwadashutosh1999.workers.dev/v1/tags';

async function main() {
  const s = suite('AI tags');
  console.log('AI tags');
  const server = await serve();
  const env = await launch('aitags');
  const sent = [];
  await env.ctx.route(AI_URL, async (route) => {
    const body = JSON.parse(route.request().postData());
    sent.push(body);
    const items = body.products.map((p) => ({ id: p.id, category: 'Rings', tags: ['gold', 'ring'], seo_keywords: ['gold ring'] }));
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': `chrome-extension://${env.extId}` }, body: JSON.stringify({ items, remaining: 300 - body.products.length }) });
  });
  const URL = `${server.base}/extension-harness/photo-shop/shop.html`;
  const state = () => env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state.items);
  const scrape = async (panel) => {
    await show(panel, 'scrape');
    await panel.evaluate(() => { const f = document.getElementById('follow'); f.checked = false; f.dispatchEvent(new Event('change')); document.getElementById('delay').value = '1'; document.getElementById('skip-existing').checked = false; });
    await panel.click('#start');
    await answerScrapeAgain(panel);
    await until(async () => { const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state); return st && !st.running && st.items.length >= 3 ? st : null; }, { timeoutMs: 30000, what: 'the run' });
  };
  let panel;
  try {
    ({ panel } = await openPanel(env, URL));
    await scrape(panel);
    await show(panel, 'download');

    await s.check('AI tags are off until ticked in step 2; a scrape without the tick sends nothing', async () => {
      const off = await panel.evaluate(() => [document.getElementById('ai-box').offsetParent === null, document.getElementById('ai-on').checked]);
      expectEqual(off, [true, false], 'step 4 block hidden, tick off');
      expectEqual(sent.length, 0, 'requests from the first scrape');
      await show(panel, 'scrape');
      await panel.click('#ai-on');
      expectEqual(await until(() => env.sw.evaluate(async () => (await chrome.storage.sync.get('aiOn')).aiOn ?? null)), true, 'saved');
      expectEqual(await panel.evaluate(() => document.getElementById('ai-cats-wrap').hidden), false, 'categories box shown under the tick');
      await show(panel, 'download');
      expectEqual(await panel.evaluate(() => document.getElementById('ai-box').offsetParent !== null), true, 'step 4 block shown');
      expectEqual(sent.length, 0, 'requests from ticking');
      return 'off by default · tick in step 2 shows the categories box and the step 4 block · nothing sent';
    });

    await s.check('the first scrape with AI tags asks first; Cancel sends nothing', async () => {
      await scrape(panel);
      const text = await until(() => panel.evaluate(() => (document.getElementById('modal').open && /AI/.test(document.getElementById('modal-title').textContent) ? document.getElementById('modal-text').textContent : null)), { what: 'the question after the scrape' });
      if (!/name, description and price of these 3 products/.test(text) || !/Anthropic's Claude/.test(text)) throw new Error(`question: ${text}`);
      await panel.locator('#modal-actions button', { hasText: 'Cancel' }).click();
      await new Promise((r) => setTimeout(r, 800));
      expectEqual(sent.length, 0, 'requests after Cancel');
      expectEqual(await env.sw.evaluate(async () => (await chrome.storage.local.get('aiConsent')).aiConsent ?? null), null, 'consent stored');
      return text.slice(0, 80);
    });

    await s.check('Send them: the products get a category, tags and SEO keywords, and the note says so', async () => {
      await show(panel, 'download');
      await panel.click('#ai-tags');
      await until(() => panel.evaluate(() => document.getElementById('modal').open), { what: 'the question' });
      await panel.locator('#modal-actions button', { hasText: 'Send them' }).click();
      const note = await until(() => panel.evaluate(() => { const t = document.getElementById('ai-note').textContent; return /^Tagged 3 products/.test(t) ? t : null; }), { what: 'the note' });
      expectEqual(sent.length, 1, 'requests');
      expectEqual(Object.keys(sent[0].products[0]).filter((k) => !['id', 'name', 'description', 'price'].includes(k)), [], 'only name, description and price are sent');
      if (!/^[0-9a-f-]{36}$/.test(sent[0].install)) throw new Error(`install id: ${sent[0].install}`);
      // the background writes the list to storage a moment later
      const items = await until(async () => { const it = await state(); return it.every((i) => i.ai) ? it : null; }, { what: 'the stored tags' });
      expectEqual(items.map((i) => i.ai.category), ['Rings', 'Rings', 'Rings'], 'stored categories');
      if (!/297 left today/.test(note)) throw new Error(`note: ${note}`);
      return note;
    });

    await s.check('the tags show in the Shopify import preview', async () => {
      await panel.click('.tabs button[data-tab="store"]');
      const text = await until(() => panel.evaluate(() => { const t = document.getElementById('preview-body').textContent; return /gold, ring/.test(t) ? t : null; }), { what: 'the tags in the preview' });
      return text.includes('Rings') ? 'Type Rings · Tags gold, ring' : text.slice(0, 100);
    });

    await s.check('the second press does not ask again', async () => {
      await panel.click('#ai-tags');
      await until(() => sent.length === 2 || null, { what: 'the second request' });
      expectEqual(await panel.evaluate(() => document.getElementById('modal').open), false, 'question shown');
      return `${sent.length} requests`;
    });

    await s.check('scraping the shop again keeps the tags (and asks nothing, sends nothing: all are tagged)', async () => {
      const before = sent.length;
      await scrape(panel);
      await new Promise((r) => setTimeout(r, 1500));
      expectEqual(sent.length, before, 'requests for products already tagged');
      const items = await state();
      expectEqual(items.map((i) => i.ai?.tags.join(', ')), ['gold, ring', 'gold, ring', 'gold, ring'], 'tags after the new run');
      return `${items.length} products still tagged`;
    });

    await s.check('after agreeing once, a scrape tags its new products by itself, without asking', async () => {
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await until(async () => ((await state()).length === 0) || null, { what: 'the cleared list' });
      // the background worker's own requests are not routed by the browser context: answer them in the worker
      await env.sw.evaluate((url) => {
        self.__aiSent = [];
        const real = self.fetch;
        self.fetch = async (u, init) => {
          if (String(u) !== url) return real(u, init);
          const body = JSON.parse(init.body);
          self.__aiSent.push(body);
          const items = body.products.map((p) => ({ id: p.id, category: 'Rings', tags: ['gold', 'ring'], seo_keywords: ['gold ring'] }));
          return new Response(JSON.stringify({ items, remaining: 290 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
      }, AI_URL);
      await scrape(panel);
      const items = await until(async () => { const it = await state(); return it.length >= 3 && it.every((i) => i.ai) ? it : null; }, { timeoutMs: 20000, what: 'the products tagged after the scrape' });
      const bg = await env.sw.evaluate(() => self.__aiSent.map((b) => b.products.length));
      expectEqual(bg, [3], 'one request for the 3 new products');
      expectEqual(await panel.evaluate(() => document.getElementById('modal').open), false, 'question shown');
      const note = await until(() => panel.evaluate(() => { const t = document.getElementById('ai-note').textContent; return /AI tags added to 3 products/.test(t) ? t : null; }), { what: 'the note from the background' });
      return `${items.length} tagged · ${note}`;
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
