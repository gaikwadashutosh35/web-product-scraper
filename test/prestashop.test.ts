// PrestaShop product pages (Artecra theme demo, saved 23 Nov 2026): JSON-LD names one photo, the short description and no rating.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../src/http/fetcher.js';
import { extractProduct } from '../extension/src/extract.js';

const DIR = join(import.meta.dirname, 'fixtures/platform-check-2026-11-23/prestashop');
const BASE = 'https://prestashop.coderplace.in/PRS01/PRS01001/demo';
const offline = { async fetchPage(url: string) { return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: { toString: () => '' }, blockedByRobots: false }; }, fetchBinary() { throw new Error('offline'); }, stats() { return {}; }, async close() {} } as unknown as Fetcher;

async function read(file: string) {
  const html = await readFile(join(DIR, file), 'utf8');
  const $ = cheerio.load(html);
  return extractProduct(`${BASE}/en/ceramics/${file}`, html, $, $('title').first().text(), offline);
}

describe('PrestaShop product pages', () => {
  it('vase: 3 gallery photos, the long description, 1 review', async () => {
    const p = await read('21-136-silver-ceramic-striped-vase-beige-decoration.html');
    expect(p.platform).toBe('prestashop');
    expect(p.images.map((i) => i.url)).toEqual([54, 55, 56].map((id) => `${BASE}/${id}-large_default/silver-ceramic-striped-vase-beige-decoration.jpg`));
    expect(p.fields.description).toMatch(/^Power your passive speakers/);
    expect(p.fields.review_count).toBe(1);
  });

  it('lamp: its own 2 reviews, not a carousel card\'s 1', async () => {
    const p = await read('20-112-minimalist-wood-grain-lamp-single-head-chandelier.html');
    expect(p.images).toHaveLength(4);
    expect(p.fields.review_count).toBe(2);
  });

  it('mug set: 4 photos', async () => {
    expect((await read('1-88-premium-ceramic-snowman-stacking-mug-set.html')).images).toHaveLength(4);
  });
});
