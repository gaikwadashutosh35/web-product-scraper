// HikaShop (Joomla) shop page, platform check 23 Nov 2026: the grid's ids carry Joomla's "…_menu_<item id>", and the
// pager's "2" link and the head's <link rel="next"> share one address.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { expect, it } from 'vitest';
import { extractListing } from '../extension/src/extract.js';

it('HikaShop listing: the 9 cards and the next page', async () => {
  const html = await readFile(join(import.meta.dirname, 'fixtures/platform-check-2026-11-23/joomla-hikashop/listing-shop.html'), 'utf8');
  const l = extractListing('https://vessel.hikashop.com/index.php/shop', html, cheerio.load(html));
  expect(l.productUrls).toHaveLength(9);
  expect(l.productUrls[0]).toBe('https://vessel.hikashop.com/index.php/shop/product/1-sable-crewneck');
  expect(l.nextPages).toEqual(['https://vessel.hikashop.com/index.php/shop?limit=9&limitstart=9']);
});
