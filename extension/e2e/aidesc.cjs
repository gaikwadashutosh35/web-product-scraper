// End-to-end (1.14.0): AI descriptions, with the real extension on the local photo shop. The AI server is answered
// here (no request leaves the machine): every product gets the description "Handmade gold ring <id>.".
const { serve, launch, openPanel, show, answerScrapeAgain, suite, expectEqual, until } = require('./lib.cjs');

const URL_DESCRIBE = 'https://wps-ai.gaikwadashutosh1999.workers.dev/v1/describe';

async function main() {
  const s = suite('AI descriptions');
  console.log('AI descriptions');
  const server = await serve();
  const env = await launch('aidesc');
  const sent = [];
  await env.ctx.route(URL_DESCRIBE, async (route) => {
    const body = JSON.parse(route.request().postData());
    sent.push(body);
    const items = body.products.map((p) => ({ id: p.id, description: `Handmade gold ring ${p.id}.` }));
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

    await s.check('AI descriptions are off until ticked in step 2; ticking sends nothing', async () => {
      expectEqual(await panel.evaluate(() => [document.getElementById('aid-box').offsetParent === null, document.getElementById('aid-on').checked]), [true, false], 'step 4 block hidden, tick off');
      await show(panel, 'scrape');
      await panel.click('#aid-on');
      expectEqual(await until(() => env.sw.evaluate(async () => (await chrome.storage.sync.get('aidOn')).aidOn ?? null)), true, 'saved');
      await show(panel, 'download');
      expectEqual(await panel.evaluate(() => document.getElementById('aid-box').offsetParent !== null), true, 'step 4 block shown');
      expectEqual(await panel.evaluate(() => document.getElementById('ai-box').offsetParent === null), true, 'AI tags block still hidden');
      expectEqual(sent.length, 0, 'requests');
      return 'off by default · the tick shows the step 4 block · nothing sent';
    });

    await s.check('the first press asks first, with its own question; Cancel sends nothing', async () => {
      await panel.click('#aid-write');
      const text = await until(() => panel.evaluate(() => (document.getElementById('modal').open ? document.getElementById('modal-text').textContent : null)), { what: 'the question' });
      if (!/write a short description/.test(text) || !/name, description and price of these 3 products/.test(text) || !/Anthropic's Claude/.test(text)) throw new Error(`question: ${text}`);
      await panel.locator('#modal-actions button', { hasText: 'Cancel' }).click();
      await new Promise((r) => setTimeout(r, 500));
      expectEqual(sent.length, 0, 'requests after Cancel');
      expectEqual(await env.sw.evaluate(async () => (await chrome.storage.local.get('aidConsent')).aidConsent ?? null), null, 'consent stored');
      return text.slice(0, 80);
    });

    await s.check('Send them: each product keeps its own description and gets Claude\'s beside it', async () => {
      await panel.click('#aid-write');
      await until(() => panel.evaluate(() => document.getElementById('modal').open), { what: 'the question' });
      await panel.locator('#modal-actions button', { hasText: 'Send them' }).click();
      const note = await until(() => panel.evaluate(() => { const t = document.getElementById('aid-note').textContent; return /^Wrote descriptions for 3 products/.test(t) ? t : null; }), { what: 'the note' });
      expectEqual(sent.length, 1, 'requests');
      expectEqual(Object.keys(sent[0].products[0]).filter((k) => !['id', 'name', 'description', 'price'].includes(k)), [], 'only name, description and price are sent');
      expectEqual('categories' in sent[0], false, 'category list sent');
      const items = await until(async () => { const it = await state(); return it.every((i) => i.aiDescription) ? it : null; }, { what: 'the stored descriptions' });
      if (!items.every((i) => /^Handmade gold ring \d\.$/.test(i.aiDescription))) throw new Error(`stored: ${items.map((i) => i.aiDescription)}`);
      if (items.some((i) => /^Handmade gold ring/.test(i.description ?? ''))) throw new Error('the shop\'s description was replaced');
      if (!/297 left today/.test(note)) throw new Error(`note: ${note}`);
      return note;
    });

    await s.check('the Shopify import preview carries Claude\'s description', async () => {
      await panel.click('.tabs button[data-tab="store"]');
      await until(() => panel.evaluate(() => /Handmade gold ring/.test(document.getElementById('preview-body').textContent) || null), { what: 'the description in the preview' });
      return 'Description: Handmade gold ring …';
    });

    await s.check('the PDF catalogue gets Claude\'s description', async () => {
      await env.sw.evaluate(() => chrome.storage.session.remove('catalogue'));
      const before = env.ctx.pages().length;
      await panel.click('.tabs button[data-tab="pdf"]');
      await panel.click('#export-go');
      const items = await until(() => env.sw.evaluate(async () => (await chrome.storage.session.get('catalogue')).catalogue?.items ?? null), { what: 'the catalogue items' });
      for (const p of env.ctx.pages().slice(before)) await p.close().catch(() => undefined);
      if (!items.every((i) => /^Handmade gold ring/.test(i.description))) throw new Error(`catalogue: ${items.map((i) => i.description)}`);
      return `${items.length} products`;
    });

    await s.check('scraping the shop again keeps the descriptions and sends nothing (all are written)', async () => {
      const before = sent.length;
      await scrape(panel);
      await new Promise((r) => setTimeout(r, 1500));
      expectEqual(sent.length, before, 'requests');
      const items = await state();
      expectEqual(items.every((i) => /^Handmade gold ring/.test(i.aiDescription ?? '')), true, 'descriptions after the new run');
      return `${items.length} products still described`;
    });

    await s.check('after agreeing once, a scrape describes its new products by itself, without asking', async () => {
      await panel.evaluate(() => chrome.runtime.sendMessage({ type: 'items-clear' }));
      await until(async () => ((await state()).length === 0) || null, { what: 'the cleared list' });
      await env.sw.evaluate((url) => {
        self.__aidSent = [];
        const real = self.fetch;
        self.fetch = async (u, init) => {
          if (String(u) !== url) return real(u, init);
          const body = JSON.parse(init.body);
          self.__aidSent.push(body);
          const items = body.products.map((p) => ({ id: p.id, description: `Handmade gold ring ${p.id}.` }));
          return new Response(JSON.stringify({ items, remaining: 290 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
      }, URL_DESCRIBE);
      await scrape(panel);
      const items = await until(async () => { const it = await state(); return it.length >= 3 && it.every((i) => i.aiDescription) ? it : null; }, { timeoutMs: 20000, what: 'the products described after the scrape' });
      expectEqual(await env.sw.evaluate(() => self.__aidSent.map((b) => b.products.length)), [3], 'one request for the 3 new products');
      expectEqual(await panel.evaluate(() => document.getElementById('modal').open), false, 'question shown');
      const note = await until(() => panel.evaluate(() => { const t = document.getElementById('aid-note').textContent; return /AI descriptions written for 3 products/.test(t) ? t : null; }), { what: 'the note from the background' });
      return `${items.length} described · ${note}`;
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
