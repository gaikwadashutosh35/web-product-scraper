// End-to-end (1.7.0): "Open in Google Sheets", photos named by their real type, and "Save photos as JPG", with the
// real extension on a local shop (extension-harness/photo-shop/) whose three photos are a transparent PNG, a WebP
// behind a .jpg address and a WebP. The ZIP the panel hands to chrome.downloads is caught in the panel and read here.
const { serve, launch, openPanel, status, show, suite, expectEqual, until } = require('./lib.cjs');

/** Entries of a stored (uncompressed) zip: name and first bytes. */
function zipEntries(buf) {
  const out = [];
  for (let i = 0; i + 30 < buf.length; i++) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 3 && buf[i + 3] === 4) {
      const size = buf.readUInt32LE(i + 18), n = buf.readUInt16LE(i + 26), x = buf.readUInt16LE(i + 28);
      const name = buf.subarray(i + 30, i + 30 + n).toString('utf8');
      out.push({ name, head: buf.subarray(i + 30 + n + x, i + 34 + n + x).toString('latin1') });
      i += 30 + n + x + size - 1;
    }
  }
  return out;
}
const JPG = '\xff\xd8\xff', PNG = '\x89PNG', RIFF = 'RIFF';
const photos = (entries) => entries.filter((e) => /\/[^/]+-\d+\.\w+$/.test(e.name)).map((e) => ({ file: e.name.split('/').pop(), head: e.head.startsWith(JPG) ? 'jpg' : e.head.startsWith(PNG) ? 'png' : e.head.startsWith(RIFF) ? 'webp' : '?' }));

async function main() {
  const s = suite('photos and Google Sheets');
  console.log('photos and Google Sheets');
  const server = await serve();
  const env = await launch('photos');
  const URL = `${server.base}/extension-harness/photo-shop/shop.html`;
  let panel;
  try {
    await s.check('Open in Google Sheets copies the rows and opens a new sheet', async () => {
      ({ panel } = await openPanel(env, URL));
      const st = await status(panel);
      if (!/Collection page: 3 products/.test(st)) throw new Error(`status: ${st}`);
      // the clipboard and the new tab are caught in the panel, so nothing reaches Google from the test
      await panel.evaluate(() => {
        window.__clip = null; window.__tabs = [];
        Object.defineProperty(navigator.clipboard, 'writeText', { value: async (t) => { window.__clip = t; } });
        chrome.tabs.create = async (o) => { window.__tabs.push(o.url); return { id: -1 }; };
      });
      await panel.click('#export-page summary');
      await panel.click('#chip-sheets');
      const tabs = await until(() => panel.evaluate(() => (window.__tabs.length ? window.__tabs : null)), { what: 'the new sheet tab' });
      expectEqual(tabs, ['https://sheets.new'], 'the tab opened');
      const clip = await panel.evaluate(() => window.__clip);
      const lines = (clip ?? '').trim().split('\n');
      expectEqual(lines.length, 4, 'header + 3 rows on the clipboard');
      if (!lines[0].includes('\t') || !/Red Round/.test(clip)) throw new Error(`clipboard: ${clip}`);
      const note = await status(panel);
      if (!/click cell A1/.test(note)) throw new Error(`status: ${note}`);
      return note;
    });

    // scrape the three products into the list, then download the photos ZIP twice
    const runHere = async () => {
      await panel.evaluate(() => {
        const f = document.getElementById('follow'); f.checked = false; f.dispatchEvent(new Event('change'));
        document.getElementById('delay').value = '1';
        document.getElementById('skip-existing').checked = false;
      });
      await show(panel, 'scrape');
      await panel.click('#start');
      await until(async () => { const st = await env.sw.evaluate(async () => (await chrome.storage.local.get('state')).state); return st && !st.running && st.items.length >= 3 ? st : null; }, { timeoutMs: 30000, what: 'the run' });
    };
    const zipOnce = async (jpg) => {
      await panel.evaluate(() => {
        window.__zip = null;
        chrome.downloads.download = async (o) => { const b = await (await fetch(o.url)).arrayBuffer(); window.__zip = { name: o.filename, bytes: Array.from(new Uint8Array(b)) }; return 1; };
      });
      if (!(await panel.evaluate(() => document.querySelector('.tabs button[data-tab="media"]')?.classList.contains('on') && !!document.getElementById('photos-jpg')))) { await show(panel, 'download'); await panel.click('.tabs button[data-tab="media"]'); }
      await until(() => panel.evaluate(() => !!document.getElementById('photos-jpg')), { what: 'the Photos & videos tab' });
      await panel.evaluate((on) => { const c = document.getElementById('photos-jpg'); if (c.checked !== on) c.click(); }, jpg);
      const preview = await panel.evaluate(() => [...document.querySelectorAll('.files div')].map((d) => d.textContent.split('←')[0].trim()).join(' | '));
      await panel.click('#export-go');
      const zip = await until(() => panel.evaluate(() => window.__zip), { timeoutMs: 30000, what: 'the ZIP' });
      // the download question (and the one-time rating request) comes up after the ZIP
      await until(() => panel.evaluate(() => document.getElementById('modal').open), { timeoutMs: 5000, what: 'the download question' }).catch(() => undefined);
      await panel.evaluate(() => { const d = document.getElementById('modal'); if (d.open) [...d.querySelectorAll('#modal-actions button')].find((b) => b.textContent === 'Close')?.click(); });
      return { files: photos(zipEntries(Buffer.from(zip.bytes))), preview };
    };

    await s.check('the photos ZIP names each photo by its real type (a WebP behind a .jpg address stays .webp)', async () => {
      await runHere();
      const { files } = await zipOnce(false);
      expectEqual(files.map((f) => `${f.file.replace(/^.*-(\d+)\./, '$1.')}:${f.head}`).length, 3, 'three photos');
      for (const f of files) if (!f.file.endsWith(`.${f.head}`)) throw new Error(`named ${f.file} but holds ${f.head}`);
      expectEqual(files.map((f) => f.head).sort(), ['png', 'webp', 'webp'], 'types as served');
      return files.map((f) => f.file).join(', ');
    });

    await s.check('Save photos as JPG turns the PNG and the WebPs into real JPGs, and is remembered', async () => {
      const { files, preview } = await zipOnce(true);
      expectEqual(files.length, 3, 'three photos');
      for (const f of files) if (!f.file.endsWith('.jpg') || f.head !== 'jpg') throw new Error(`${f.file} holds ${f.head}`);
      if (!/\.jpg/.test(preview) || /\.png|\.webp/.test(preview)) throw new Error(`preview: ${preview}`);
      const saved = await env.sw.evaluate(async () => (await chrome.storage.sync.get('photosJpg')).photosJpg);
      expectEqual(saved, true, 'the choice is saved');
      return files.map((f) => f.file).join(', ');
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
