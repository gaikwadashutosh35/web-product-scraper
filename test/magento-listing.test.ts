// Magento category page, platform check 23 Nov 2026: a "Catalog Products List" widget (.block-products-list) above the
// grid shows 5 other products and has its own pager (?pkntwn=2, "Items 1 to 5 of 10"); the category itself has one page.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { expect, it } from 'vitest';
import { extractListing } from '../extension/src/extract.js';

it('Magento listing: the 10 bags, not the widget, and no next page', async () => {
  const html = await readFile(join(import.meta.dirname, 'fixtures/platform-check-2026-11-23/magento/listing-bags.html'), 'utf8');
  const l = extractListing('https://demo.extension.jajuma.de/gear/bags.html', html, cheerio.load(html));
  expect(l.productUrls).toHaveLength(10);
  expect(l.productUrls[0]).toBe('https://demo.extension.jajuma.de/push-it-messenger-bag.html');
  expect(l.nextPages).toEqual([]);
});
