// Prices read from another product's block (platform check, 23 Nov 2026): a Magento widget grid above the product,
// and a PrestaShop related-products carousel whose "Regular price" belongs to its own card.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../src/http/fetcher.js';
import { extractProduct } from '../extension/src/extract.js';

const DIR = join(import.meta.dirname, 'fixtures/platform-check-2026-11-23');
const offline = { async fetchPage(url: string) { return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: { toString: () => '' }, blockedByRobots: false }; }, fetchBinary() { throw new Error('offline'); }, stats() { return {}; }, async close() {} } as unknown as Fetcher;

async function read(file: string, url: string) {
  const html = await readFile(join(DIR, file), 'utf8');
  const $ = cheerio.load(html);
  return extractProduct(url, html, $, $('title').first().text(), offline);
}

describe('prices from neighbouring products', () => {
  it('Magento: the product box price, not the widget grid above it', async () => {
    const p = await read('magento/ana-running-short.html', 'https://demo.extension.jajuma.de/ana-running-short.html');
    expect(p.fields.price).toBe(40);
  });

  it.each([
    ['1-88-premium-ceramic-snowman-stacking-mug-set', 'men'],
    ['20-112-minimalist-wood-grain-lamp-single-head-chandelier', 'ceramics'],
    ['21-136-silver-ceramic-striped-vase-beige-decoration', 'ceramics'],
  ])('PrestaShop %s: no old price from a carousel card', async (slug, cat) => {
    const p = await read(`prestashop/${slug}.html`, `https://prestashop.coderplace.in/PRS01/PRS01001/demo/en/${cat}/${slug}.html`);
    expect(p.fields.price).not.toBeNull();
    expect(p.fields.mrp).toBeNull();
  });
});
