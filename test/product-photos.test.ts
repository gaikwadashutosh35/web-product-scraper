// Product photos, platform check 23 Nov 2026: one photo in several copies is one photo, and a single known photo
// must not let the page scan take other products' cards (PrestaShop's carousel: <a href="other product"><img>).
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { expect, it } from 'vitest';
import type { Fetcher } from '../src/http/fetcher.js';
import { extractProduct } from '../extension/src/extract.js';

const DIR = join(import.meta.dirname, 'fixtures/platform-check-2026-11-23');
const offline = { async fetchPage(url: string) { return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: { toString: () => '' }, blockedByRobots: false }; }, fetchBinary() { throw new Error('offline'); }, stats() { return {}; }, async close() {} } as unknown as Fetcher;

async function photos(file: string, url: string) {
  const html = await readFile(join(DIR, file), 'utf8');
  const $ = cheerio.load(html);
  return (await extractProduct(url, html, $, $('title').first().text(), offline)).images.map((i) => i.url);
}

it('PrestaShop: each vase photo once, in its large copy, and no carousel cards', async () => {
  expect(await photos('prestashop/21-136-silver-ceramic-striped-vase-beige-decoration.html', 'https://prestashop.coderplace.in/PRS01/PRS01001/demo/en/ceramics/21-136-silver-ceramic-striped-vase-beige-decoration.html'))
    .toEqual([54, 55, 56].map((id) => `https://prestashop.coderplace.in/PRS01/PRS01001/demo/${id}-large_default/silver-ceramic-striped-vase-beige-decoration.jpg`));
});

it('Magento: 3 photos, not 8 copies', async () => {
  expect(await photos('magento/ana-running-short.html', 'https://demo.extension.jajuma.de/ana-running-short.html')).toHaveLength(3);
});

it('HikaShop: no thumbnail copy', async () => {
  const p = await photos('joomla-hikashop/1-sable-crewneck.html', 'https://vessel.hikashop.com/index.php/shop/product/1-sable-crewneck');
  expect(p).toEqual(['https://vessel.hikashop.com/images/com_hikashop/upload/sable_crewneck_01.png', 'https://vessel.hikashop.com/images/com_hikashop/upload/sable_crewneck_02.png']);
});
