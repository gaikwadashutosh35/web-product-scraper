// End-to-end (1.10.0): step 4 → Website, with the real extension on the local photo shop
// (extension-harness/photo-shop/: three products, photos a PNG and two WebPs). The ZIP the panel hands to
// chrome.downloads is caught in the panel and read here.
const { serve, launch, openPanel, status, show, answerScrapeAgain, suite, expectEqual, until } = require('./lib.cjs');

/** Entries of a stored (uncompressed) zip: name and bytes. */
function zipFiles(buf) {
  const out = new Map();
  for (let i = 0; i + 30 < buf.length; i++) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 3 && buf[i + 3] === 4) {
      const size = buf.readUInt32LE(i + 18), n = buf.readUInt16LE(i + 26), x = buf.readUInt16LE(i + 28);
      out.set(buf.subarray(i + 30, i + 30 + n).toString('utf8'), buf.subarray(i + 30 + n + x, i + 30 + n + x + size));
      i += 30 + n + x + size - 1;
    }
  }
  return out;
}

async function main() {
  const s = suite('website');
  console.log('website');
  const server = await serve();
  const env = await launch('website');
  const URL = `${server.base}/extension-harness/photo-shop/shop.html`;
  let panel;
  try {
    ({ panel } = await openPanel(env, URL));
    await s.check('step 4 → Website shows its form, the shop details and what goes on the site', async () => {
      const st = await status(panel);
      if (!/Collection page: 3 products/.test(st)) throw new Error(`status: ${st}`);
      await panel.evaluate(() => {
        const f = document.getElementById('follow'); f.checked = false; f.dispatchEvent(new Event('change'));
        document.getElementById('delay').value = '1';
        document.getElementById('skip-existing').checked = false;
      });
      await show(panel, 'scrape');
      await panel.click('#start');
      await until(async () => { const st2 = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state); return st2 && !st2.running && st2.items.length >= 3 ? st2 : null; }, { timeoutMs: 30000, what: 'the run' });
      await show(panel, 'download');
      await panel.click('.tabs button[data-tab="site"]');
      await until(() => panel.evaluate(() => !document.getElementById('site-slot').hidden && !!document.querySelector('#site-slot #catalogue-form')), { what: 'the website form with the shop details' });
      await panel.evaluate(() => {
        const set = (id, v) => { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); };
        set('biz-name', 'Test Shop'); set('biz-whatsapp', '98765 43210'); set('site-headline', 'Send the code, we reply today.');
      });
      const note = await until(() => panel.evaluate(() => { const t = document.getElementById('preview-note').textContent; return /3 product\(s\) and 3 photo\(s\)/.test(t) ? t : null; }), { what: 'the website note' });
      expectEqual(await panel.evaluate(() => document.getElementById('export-go').textContent), 'Download website (ZIP)', 'the button');
      return note;
    });

    await s.check('a shop colour shows on the sample and is remembered', async () => {
      await panel.click('#site-swatches [data-c="#7a1f2b"]');
      const bg = await panel.evaluate(() => getComputedStyle(document.getElementById('site-sample-btn')).backgroundColor);
      expectEqual(bg, 'rgb(122, 31, 43)', 'the sample button');
      // the swatches are round, the same size as the colour picker; "From logo" and the code box are one height
      const sizes = await panel.evaluate(() => ['#site-swatches .sw', '#site-color', '#site-swatches [data-c="logo"]', '#site-color-hex'].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}`; }));
      expectEqual([sizes[0], sizes[1], sizes[2].split('x')[1]], ['22x22', '22x22', sizes[3].split('x')[1]], 'swatch, picker, From logo height = code box height');
      const saved = await until(() => env.sw.evaluate(async () => (await chrome.storage.sync.get('website')).website), { what: 'the saved settings' });
      expectEqual([saved.color, saved.fromLogo, saved.headline], ['#7a1f2b', false, 'Send the code, we reply today.'], 'saved');
      return bg;
    });

    await s.check('Download website saves one ZIP: pages, WebP photos, styles, script and fonts', async () => {
      await panel.evaluate(() => {
        window.__zip = null;
        chrome.downloads.download = async (o) => { const b = await (await fetch(o.url)).arrayBuffer(); window.__zip = { name: o.filename, bytes: Array.from(new Uint8Array(b)) }; return 1; };
      });
      await panel.click('#export-go');
      const zip = await until(() => panel.evaluate(() => window.__zip), { timeoutMs: 30000, what: 'the ZIP' });
      await panel.evaluate(() => { const d = document.getElementById('modal'); if (d.open) [...d.querySelectorAll('#modal-actions button')].find((b) => b.textContent === 'Close')?.click(); });
      const files = zipFiles(Buffer.from(zip.bytes));
      const names = [...files.keys()];
      expectEqual(zip.name, 'test-shop-website.zip', 'the file name');
      for (const f of ['index.html', '404.html', 'site.css', 'site.js', 'fonts/general-sans-500-normal.woff2']) if (!files.has(f)) throw new Error(`missing ${f}: ${names.join(', ')}`);
      const pages = names.filter((n) => n.startsWith('p/')), photos = names.filter((n) => n.startsWith('photos/')), thumbs = names.filter((n) => n.startsWith('thumbs/'));
      expectEqual([pages.length, photos.length, thumbs.length], [3, 3, 3], 'product pages, photos, card photos');
      for (const p of [...photos, ...thumbs]) if (files.get(p).subarray(0, 4).toString('latin1') !== 'RIFF') throw new Error(`${p} is not WebP`);
      const home = files.get('index.html').toString('utf8');
      if (!/<b>Test Shop<\/b>/.test(home) || !/--accent:#7a1f2b/.test(home) || !/Send the code, we reply today\./.test(home)) throw new Error('home page: shop name, colour or headline missing');
      const page = files.get(pages[0]).toString('utf8');
      if (!/https:\/\/wa\.me\/919876543210\?text=/.test(page)) throw new Error('product page: no WhatsApp order link');
      const st = await panel.evaluate(() => document.getElementById('export-status').textContent);
      if (!/Website saved: 3 product\(s\), 3 photo\(s\)/.test(st)) throw new Error(`status: ${st}`);
      return `${names.length} files · ${st}`;
    });

    await s.check('Preview website opens the site in a new tab: the home page, then a product page from its card', async () => {
      const opened = env.ctx.waitForEvent('page', { timeout: 15000 });
      await panel.click('#site-preview');
      const tab = await opened;
      await tab.waitForLoadState('load');
      const home = await until(() => tab.evaluate(() => (document.querySelectorAll('#grid .card').length ? { cards: document.querySelectorAll('#grid .card').length, h1: document.querySelector('h1')?.textContent, shop: document.querySelector('.brand b')?.textContent, styled: getComputedStyle(document.body).fontFamily, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), pill: !!document.querySelector('.preview-pill') } : null)), { what: 'the preview home page' });
      expectEqual([home.cards, home.h1, home.shop, home.accent, home.pill], [3, 'Send the code, we reply today.', 'Test Shop', '#7a1f2b', true], 'home page');
      // the site's stylesheet (the extension's own site.css) arrives just after the page is written
      await until(() => tab.evaluate(() => /General Sans/.test(getComputedStyle(document.body).fontFamily)), { what: 'the site styles in the preview' });
      const name = await tab.evaluate(() => document.querySelector('#grid .card .info .name').textContent);
      await tab.click('#grid .card .info a');
      await tab.waitForURL(/preview\.html\?p=p\//, { timeout: 15000 });
      const page = await until(() => tab.evaluate(() => (document.querySelector('.detail h1') ? { h1: document.querySelector('.detail h1').textContent, wa: !!document.querySelector('.actions .cta[href^="https://wa.me/919876543210"]'), photos: document.querySelectorAll('.gallery .slides img').length } : null)), { what: 'the preview product page' });
      expectEqual([page.h1, page.wa, page.photos], [name, true, 1], 'product page');
      await tab.close();
      return `3 cards · ${name}: WhatsApp button, 1 photo`;
    });

    const state = () => env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state.items);
    const fillForm = (values) => panel.evaluate((v) => {
      for (const [id, val] of Object.entries(v)) { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = val; else e.value = val; }
    }, values);

    await s.check('Add product keeps a product of your own, its photo from the computer saved small as WebP', async () => {
      await show(panel, 'list');
      await panel.click('#add-product');
      await until(() => panel.evaluate(() => document.getElementById('product-dialog').open), { what: 'the product form' });
      await fillForm({ 'pd-name': 'Pearl drop earrings', 'pd-price': '249', 'pd-mrp': '399', 'pd-category': 'Drop earrings', 'pd-collection': 'Earrings', 'pd-desc': 'Light and easy.' });
      await panel.setInputFiles('#pd-files', require('path').join(__dirname, '..', 'icons', 'icon128.png'));
      await until(() => panel.evaluate(() => document.querySelectorAll('#pd-photos img').length === 1), { what: 'the photo in the form' });
      await panel.click('#pd-save');
      const added = await until(async () => (await state()).find((i) => i.platform === 'manual'), { what: 'the added product' });
      expectEqual([added.name, added.price, added.mrp, added.category, added.collection, added.sourceWebsite], ['Pearl drop earrings', 249, 399, 'Drop earrings', 'Earrings', 'My products'], 'saved');
      if (!/^data:image\/webp;base64,/.test(added.images[0] ?? '')) throw new Error(`photo: ${String(added.images[0]).slice(0, 40)}`);
      await until(() => panel.evaluate(() => [...document.querySelectorAll('#grid4 .nm, #grid4 td')].some((e) => e.textContent.includes('Pearl drop earrings'))), { what: 'the product in the list' });
      return `${added.url} · photo ${Math.round(added.images[0].length / 1024)} KB`;
    });

    await s.check('Edit changes a scraped product, and the change stays when the page is scraped again', async () => {
      const before = (await state()).find((i) => i.platform !== 'manual');
      // open the form for that product (the row's edit button names it)
      await panel.click(`#grid4 .ed[aria-label="Edit ${before.name.replace(/"/g, '\\"')}"]`);
      await until(() => panel.evaluate(() => document.getElementById('product-dialog').open), { what: 'the product form' });
      expectEqual(await panel.evaluate(() => document.getElementById('pd-name').value), before.name, 'the form holds the product');
      await fillForm({ 'pd-name': 'My own name for it' });
      await panel.click('#pd-save');
      await until(async () => (await state()).find((i) => i.url === before.url)?.name === 'My own name for it', { what: 'the edit saved' });
      await show(panel, 'scrape');
      await panel.click('#start');
      await answerScrapeAgain(panel, 'Add to the list');
      await until(async () => { const st2 = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state); return st2 && !st2.running && /finish/i.test(st2.message) ? st2 : null; }, { timeoutMs: 30000, what: 'the second run' });
      const after = (await state()).find((i) => i.url === before.url);
      expectEqual([after.name, after.edits?.name], ['My own name for it', 'My own name for it'], 'after scraping again');
      return `${before.name} → ${after.name}`;
    });

    await s.check('a hidden product stays off the website; the added one is on it with its photo', async () => {
      const second = (await state()).filter((i) => i.platform !== 'manual')[1];
      // a question the panel asked after the run (as a user would, close it)
      await panel.evaluate(() => { const d = document.getElementById('modal'); if (d.open) d.close(); });
      await show(panel, 'list');
      await panel.click(`#grid4 .ed[aria-label="Edit ${second.name.replace(/"/g, '\\"')}"]`);
      await until(() => panel.evaluate(() => document.getElementById('product-dialog').open), { what: 'the product form' });
      await fillForm({ 'pd-show': false });
      await panel.click('#pd-save');
      await until(async () => (await state()).find((i) => i.url === second.url)?.hidden === true, { what: 'hidden' });
      await show(panel, 'download');
      if (!(await panel.evaluate(() => document.querySelector('.tabs button[data-tab="site"]').classList.contains('on')))) await panel.click('.tabs button[data-tab="site"]');
      const note = await until(() => panel.evaluate(() => { const t = document.getElementById('preview-note').textContent; return /1 hidden in your list/.test(t) ? t : null; }), { what: 'the hidden count' });
      await panel.evaluate(() => { window.__zip = null; });
      await panel.click('#export-go');
      const zip = await until(() => panel.evaluate(() => window.__zip), { timeoutMs: 30000, what: 'the ZIP' });
      await panel.evaluate(() => { const d = document.getElementById('modal'); if (d.open) [...d.querySelectorAll('#modal-actions button')].find((b) => b.textContent === 'Close')?.click(); });
      const files = zipFiles(Buffer.from(zip.bytes));
      const pages = [...files.keys()].filter((n) => n.startsWith('p/'));
      expectEqual(pages.length, 3, 'product pages (4 products, 1 hidden)');
      const all = pages.map((p) => files.get(p).toString('utf8')).join('\n');
      if (all.includes(second.name)) throw new Error('the hidden product is on the website');
      if (!all.includes('Pearl drop earrings') || !all.includes('My own name for it')) throw new Error('the added or the edited product is missing');
      const home = files.get('index.html').toString('utf8');
      if (!home.includes('class="cols"') || !home.includes('data-col="Earrings"')) throw new Error('no collection tabs for two collections');
      return note;
    });

    await s.check('Products on the website: a website markup, one product\'s own price and a photo left off change only the website', async () => {
      await panel.click('#site-products > summary');
      await until(() => panel.evaluate(() => document.querySelectorAll('#site-products-list li').length === 4), { what: 'the 4 product rows' });
      await panel.selectOption('#site-markup-kind', 'pct');
      await panel.fill('#site-markup-value', '10');
      const [a, b] = (await state()).filter((i) => i.platform !== 'manual' && !i.hidden);
      const q = (s) => s.replace(/"/g, '\\"');
      await panel.fill(`input[aria-label="Website price of ${q(a.name)}"]`, '999');
      await panel.keyboard.press('Tab');
      await until(async () => (await state()).find((i) => i.url === a.url)?.site?.price === 999, { what: 'the website price saved' });
      await panel.click(`button[aria-label="Photo 1 of ${q(b.name)}"]`);
      await until(async () => (await state()).find((i) => i.url === b.url)?.site?.photosOff?.length === 1, { what: 'the photo left off' });
      const opened = env.ctx.waitForEvent('page', { timeout: 15000 });
      await panel.click('#site-preview');
      await (await opened).close();
      const site = await env.sw.evaluate(async () => (await chrome.storage.local.get('sitePreview')).sitePreview.products);
      const pa = site.find((p) => p.name === a.name), pb = site.find((p) => p.name === b.name);
      expectEqual([pa.price, pb.price, pb.photos.length], [999, Math.ceil(b.price * 1.1), 0], 'website: own price, price + 10%, no photo');
      // the list keeps the shop's price and every photo
      const listA = (await state()).find((i) => i.url === a.url), listB = (await state()).find((i) => i.url === b.url);
      expectEqual([listA.price, listB.images.length], [a.price, b.images.length], 'the list unchanged');
      return `${a.name} ₹999 · ${b.name} ₹${pb.price}, photo left off · list unchanged`;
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
