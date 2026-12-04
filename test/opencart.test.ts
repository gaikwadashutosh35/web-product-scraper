// OpenCart 4 product pages (saved from demo.opencart.com on 23 Nov 2026): no JSON-LD, no og:type, Related Products below.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../src/http/fetcher.js';
import { extractProduct } from '../extension/src/extract.js';

const DIR = join(import.meta.dirname, 'fixtures/platform-check-2026-11-23/opencart');
const offline = { async fetchPage(url: string) { return { requestUrl: url, finalUrl: url, status: 0, ok: false, contentType: null, headers: new Headers(), body: { toString: () => '' }, blockedByRobots: false }; }, fetchBinary() { throw new Error('offline'); }, stats() { return {}; }, async close() {} } as unknown as Fetcher;

async function read(file: string) {
  const html = await readFile(join(DIR, file), 'utf8');
  const $ = cheerio.load(html);
  return extractProduct(`https://demo.opencart.com/en-gb/product/desktops/${file.replace('.html', '')}`, html, $, $('title').first().text(), offline);
}

describe('OpenCart 4 product pages', () => {
  it('Apple Cinema: the product column, not Related Products', async () => {
    const p = await read('apple-cinema.html');
    expect(p.platform).toBe('opencart');
    expect(p.isProductPage).toBe(true);
    expect(p.fields).toMatchObject({ name: 'Apple Cinema 30"', price: 110, mrp: 122, currency: 'USD', brand: 'Apple', sku: 'Product 15', category: 'Desktops' });
    expect(p.fields.stock).toMatch(/in stock/i);
    expect(p.fields.description).toMatch(/^The 30-inch Apple Cinema HD Display/);
    expect(p.images.map((i) => i.url.split('/').pop())).toEqual(['apple_cinema_30-800x800.jpg', 'canon_eos_5d_2-800x800.jpg', 'canon_eos_5d_1-800x800.jpg', 'compaq_presario-800x800.jpg', 'hp_1-800x800.jpg', 'canon_logo-800x800.jpg']);
  });

  it('Canon EOS 5D: price and old price, brand; "2-3 Days" is no stock word, so stock stays empty', async () => {
    const p = await read('canon-eos-5d.html');
    expect(p.isProductPage).toBe(true);
    expect(p.fields).toMatchObject({ name: 'Canon EOS 5D', price: 98, mrp: 122, currency: 'USD', brand: 'Canon', sku: 'Product 3', category: 'Desktops', stock: null });
    expect(p.images.every((i) => i.url.endsWith('-800x800.jpg'))).toBe(true);
  });

  it('iPhone: its own description, not the Apple Cinema card', async () => {
    const p = await read('iphone.html');
    expect(p.fields).toMatchObject({ name: 'iPhone', price: 123.2, mrp: null, brand: 'Apple', sku: 'product 11', category: 'Desktops' });
    expect(p.fields.description).not.toMatch(/Apple Cinema/);
    expect(p.images.every((i) => i.url.endsWith('-800x800.jpg'))).toBe(true);
  });
});

// OpenCart 3 (default theme, #product-product, relative catalog/view/ paths) in Russian, saved from two shops on 25 Nov 2026
describe('OpenCart 3 product pages with translated labels', () => {
  const read3 = async (file: string, url: string) => {
    const html = await readFile(join(import.meta.dirname, 'fixtures/opencart3', file), 'utf8');
    const $ = cheerio.load(html);
    return extractProduct(url, html, $, $('title').first().text(), offline);
  };

  it('organictest.ru: brand behind an SEO link, "Код товара", price on request', async () => {
    const p = await read3('organictest.ru-1021.html', 'https://organictest.ru/index.php?route=product/product&path=34_59&product_id=1021');
    expect(p.platform).toBe('opencart');
    expect(p.isProductPage).toBe(true);
    expect(p.fields).toMatchObject({ name: 'Набор реагентов для выявления ГМ кукурузы NK603 методом ПЦР с гибридизационно-флуоресцентной детекцией', brand: 'ОрганикТест', sku: 'ORG-134-100', price: null, category: 'Выявление ГМО', stock: 'in stock' });
    expect(p.variants).toEqual([]); // no option lists on the page
    expect(p.images.map((i) => i.url.split('/').pop())).toEqual(['gmokit-500x500.jpg']);
  });

  it('evrosvitlo.com.ua: labels in <strong>, price in hryvnias, the uploaded photo', async () => {
    const p = await read3('evrosvitlo.com.ua-90802.html', 'https://evrosvitlo.com.ua/ru/index.php?route=product/product&path=2815_70_2245&product_id=90802');
    expect(p.platform).toBe('opencart');
    expect(p.isProductPage).toBe(true);
    expect(p.fields).toMatchObject({ brand: 'IDEAL LUX Италия', sku: '188096', price: 22, currency: 'UAH', category: 'Трековые системы', stock: null });
    expect(p.variants).toEqual([]);
    expect(p.images.map((i) => i.url)).toEqual(['https://evrosvitlo.com.ua/image/catalog/import/ideal_lux/188096.jpg']);
  });
});
