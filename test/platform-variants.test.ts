// Variants on Magento and HikaShop (platform check 23 Nov 2026): both pages list every combination with its own data.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { expect, it } from 'vitest';
import type { Fetcher } from '../src/http/fetcher.js';
import { extractProduct } from '../extension/src/extract.js';

const DIR = join(import.meta.dirname, 'fixtures/platform-check-2026-11-23');
const offline = { async fetchPage(url: string) { return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: { toString: () => '' }, blockedByRobots: false }; }, fetchBinary() { throw new Error('offline'); }, stats() { return {}; }, async close() {} } as unknown as Fetcher;

async function read(file: string, url: string) {
  const html = await readFile(join(DIR, file), 'utf8');
  const $ = cheerio.load(html);
  return extractProduct(url, html, $, $('title').first().text(), offline);
}

it('Magento: Ana running short, 2 sizes × 3 colours, each with its SKU, price and photo', async () => {
  const p = await read('magento/ana-running-short.html', 'https://demo.extension.jajuma.de/ana-running-short.html');
  expect(p.variants).toHaveLength(6);
  expect(p.variants[0]).toMatchObject({ options: [{ name: 'Size', value: '28' }, { name: 'Color', value: 'Black' }], sku: 'WSH10-28-Black', price: 40, mrp: null });
  expect(p.variants[0]!.image).toMatch(/\/wsh10-black_main\.jpg$/);
  expect(p.variants.map((v) => v.sku)).toEqual(['WSH10-28-Black', 'WSH10-28-Orange', 'WSH10-28-White', 'WSH10-29-Black', 'WSH10-29-Orange', 'WSH10-29-White']);
});

it('Magento: the stock spConfig in text/x-magento-init (no SKU map there)', async () => {
  const cfg = { attributes: { 93: { id: '93', label: 'Color', options: [{ id: '49', label: 'Black' }, { id: '56', label: 'Red' }] } }, index: { 11: { 93: '49' }, 12: { 93: '56' } }, optionPrices: { 11: { finalPrice: { amount: 30 }, oldPrice: { amount: 35 } }, 12: { finalPrice: { amount: 32 }, oldPrice: { amount: 32 } } } };
  const html = `<html><body class="catalog-product-view"><div class="product-info-main"><h1 class="page-title"><span class="base">Tee</span></h1></div><script type="text/x-magento-init">${JSON.stringify({ '#product_addtocart_form': { configurable: { spConfig: cfg } } })}</script></body></html>`;
  const $ = cheerio.load(html);
  const p = await extractProduct('https://shop.example/tee.html', html, $, 'Tee', offline);
  expect(p.variants).toEqual([
    { options: [{ name: 'Color', value: 'Black' }], sku: null, price: 30, mrp: 35, stock: null, image: null },
    { options: [{ name: 'Color', value: 'Red' }], sku: null, price: 32, mrp: null, stock: null, image: null },
  ]);
});

it('HikaShop: Sable crewneck, 5 colours × 5 sizes, each with price and stock', async () => {
  const p = await read('joomla-hikashop/1-sable-crewneck.html', 'https://vessel.hikashop.com/index.php/shop/product/1-sable-crewneck');
  expect(p.variants).toHaveLength(25);
  expect(p.variants[0]).toMatchObject({ options: [{ name: 'Colour', value: 'Bone' }, { name: 'Size', value: 'S' }], price: 285, stock: 'out of stock' });
  expect(p.variants[1]).toMatchObject({ options: [{ name: 'Colour', value: 'Bone' }, { name: 'Size', value: 'M' }], stock: 'in stock' });
  expect(p.variants[0]!.image).toMatch(/sable_crewneck_01\.png$/);
});

it('HikaShop: Okura cardigan has 15; Suno tote (one colour) has none', async () => {
  expect((await read('joomla-hikashop/2-okura-cardigan.html', 'https://vessel.hikashop.com/index.php/shop/product/2-okura-cardigan')).variants).toHaveLength(15);
  expect((await read('joomla-hikashop/8-suno-tote.html', 'https://vessel.hikashop.com/index.php/shop/product/8-suno-tote')).variants).toEqual([]);
});
