// Variants on PrestaShop, OpenCart and VirtueMart (platform check 23 Nov 2026): the pages list only the choices, so
// the rows are every combination of them (owner's call, 26 Nov 2026), priced base + the add-ons the page shows.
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
const names = (p: { variants: Array<{ options: Array<{ name: string; value: string }> }> }) => p.variants.map((v) => v.options.map((o) => `${o.name}=${o.value}`).join(','));

it('PrestaShop: snowman mug, 4 colours × 3 sizes × 2 dimensions; no price per choice, so the page price is used', async () => {
  const p = await read('prestashop/1-88-premium-ceramic-snowman-stacking-mug-set.html', 'https://prestashop.coderplace.in/PRS01/PRS01001/demo/en/ceramics/1-88-premium-ceramic-snowman-stacking-mug-set.html');
  expect(p.variants).toHaveLength(24);
  expect(names(p).slice(0, 2)).toEqual(['Color=White,Size=S,Dimension=40x60cm', 'Color=White,Size=S,Dimension=60x90cm']);
  expect(p.variants.every((v) => v.price === null && v.sku === null && v.stock === null)).toBe(true);
  expect(p.fields.price).toBe(56); // what each row shows (a variant row without its own price takes the product's)
});

it('OpenCart 2/3: radio choices inside their labels, minus add-ons too', async () => {
  const html = `<html><head><script src="catalog/view/javascript/common.js"></script></head><body><div id="product-product"><div id="content"><div class="col-sm-4"><h1>Tee</h1>
    <ul class="list-unstyled"><li>Product Code: T1</li></ul><ul class="list-unstyled"><li><h2>$10.00</h2></li></ul>
    <div id="product"><div class="form-group"><label class="control-label">Size</label><div id="input-option218">
      <div class="radio"><label><input type="radio" name="option[218]" value="5"> Small (+$2.00)</label></div>
      <div class="radio"><label><input type="radio" name="option[218]" value="6"> Large (-$1.00)</label></div>
    </div></div></div></div></div></div></body></html>`;
  const $ = cheerio.load(html);
  const p = await extractProduct('https://shop.example/index.php?route=product/product&product_id=1', html, $, 'Tee', offline);
  expect(p.variants.map((v) => [v.options, v.price])).toEqual([[[{ name: 'Size', value: 'Small' }], 12], [[{ name: 'Size', value: 'Large' }], 9]]);
});

it('OpenCart: Apple Cinema, the 3 colours of the Select option at base + add-on; checkbox and text fields are no variants', async () => {
  const p = await read('opencart/apple-cinema.html', 'https://demo.opencart.com/en-gb/product/desktops/apple-cinema');
  expect(names(p)).toEqual(['Select=Blue', 'Select=Green', 'Select=Yellow']);
  expect(p.variants.map((v) => v.price)).toEqual([115.6, 113.2, 114.4]);
  const canon = await read('opencart/canon-eos-5d.html', 'https://demo.opencart.com/en-gb/product/desktops/canon-eos-5d');
  expect(canon.variants).toEqual([]); // its select has no choices
});

it('VirtueMart: Stay Wild, 3 image choices at +5,00 €; one choice (white t-shirt) or none (beat the bear) is no variants', async () => {
  const p = await read('joomla-virtuemart/stay-wild.html', 'https://demo.virtuemart.net/hurlex-shop/long-sleeves/stay-wild.html');
  expect(p.platform).toBe('virtuemart');
  expect(names(p)).toEqual(['Image Custom Field=long-sleeve-male-tshirt-camp-tent-grey@2x', 'Image Custom Field=long-sleeve-male-tshirt-camp-tent-black', 'Image Custom Field=long-sleeve-male-tshirt-camp-tent-white']);
  expect(p.variants.map((v) => v.price)).toEqual([32.58, 32.58, 32.58]);
  expect((await read('joomla-virtuemart/white-t-shirt-100-cotton.html', 'https://demo.virtuemart.net/hurlex-shop/white-t-shirt-100-cotton.html')).variants).toEqual([]);
  expect((await read('joomla-virtuemart/beat-the-bear.html', 'https://demo.virtuemart.net/hurlex-shop/long-sleeves/beat-the-bear.html')).variants).toEqual([]);
});
