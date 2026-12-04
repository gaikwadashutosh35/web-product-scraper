// Listing card names, platform check 23 Nov 2026: PrestaShop colour swatches (<a class="color" title="Off White">) link to
// the product, and Wix's name link also holds "Price$78.00".
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { expect, it } from 'vitest';
import type { Fetcher } from '../src/http/fetcher.js';
import { extractListingRecords } from '../extension/src/extract.js';

const DIR = join(import.meta.dirname, 'fixtures/platform-check-2026-11-23');
const offline = { async fetchPage(url: string) { return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: { toString: () => '' }, blockedByRobots: false }; }, fetchBinary() { throw new Error('offline'); }, stats() { return {}; }, async close() {} } as unknown as Fetcher;

async function names(file: string, url: string) {
  const html = await readFile(join(DIR, file), 'utf8');
  const l = await extractListingRecords(url, html, cheerio.load(html), offline);
  return new Map(l.records.map((r) => [r.url.split('/').pop()!.split(/[.#]/)[0]!, r.name]));
}

it('PrestaShop: a colour swatch is not the card name', async () => {
  const n = await names('prestashop/listing-ceramics.html', 'https://prestashop.coderplace.in/PRS01/PRS01001/demo/en/3-ceramics');
  expect(n.get('21-136-silver-ceramic-striped-vase-beige-decoration')).toMatch(/^Silver ceramic striped vase/);
  for (const name of n.values()) expect(name).not.toMatch(/^(?:red|white|off white|blue|yellow|black|green|grey|brown|pink)$/i);
});

it('Wix: the name without the price glued on', async () => {
  const n = await names('wix/listing-all-products.html', 'https://www.wix.com/demone2/veilux/category/all-products');
  expect(n.get('trench-coat')).toBe('Classic Trench Coat');
  for (const name of n.values()) expect(name).not.toMatch(/Price|\$/);
});
