// Page ranges (1.1.0): how a listing's pages are reached, which page this is, and how many there are.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractListing } from '../extension/src/extract.js';
import { pageUrlFor, type Pagination } from '../src/parse/pagination.js';

const index = JSON.parse(readFileSync(new URL('./fixtures/pages/index.json', import.meta.url), 'utf8')) as Record<string, { url: string }>;

function saved(name: string): Pagination {
  const html = readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
  return extractListing(index[name]!.url, html, cheerio.load(html)).pagination!;
}

function page(url: string, body: string): Pagination {
  const html = `<html><body>${body}</body></html>`;
  return extractListing(url, html, cheerio.load(html)).pagination!;
}

describe('pagination on the saved marketplace pages', () => {
  it(`Flipkart: page numbers in the address and the shop's own "Page 1 of 333"`, () => {
    const p = saved('flipkart-mobiles');
    expect(p).toMatchObject({ mode: 'url', current: 1, total: 333 });
    expect(pageUrlFor(p.template!, 7)).toBe('https://www.flipkart.com/search?q=mobiles&page=7');
    expect(pageUrlFor(p.template!, 1)).toBe('https://www.flipkart.com/search?q=mobiles');
    expect(saved('flipkart-listing').total).toBe(253);
  });

  it('Amazon: the last page is printed without a link ("1 2 3 … 7")', () => {
    const p = saved('amazon-listing');
    expect(p).toMatchObject({ mode: 'url', current: 1, total: 7 });
    expect(pageUrlFor(p.template!, 4)).toBe('https://www.amazon.in/s?k=mangalsutra&page=4');
  });

  it('Decathlon: no pages (it grows by scrolling), and its /page/terms links are not pagination', () => {
    expect(saved('decathlon-listing')).toMatchObject({ mode: 'none', total: null, template: null });
  });
});

describe('pagination kinds', () => {
  it('reads the current page from the address and keeps the other parameters', () => {
    const p = page('https://shop.example/c/rings?sort=new&page=5', `<nav class="pagination"><a href="/c/rings?sort=new&page=4">4</a> <span>5</span> <a href="/c/rings?sort=new&page=6">6</a></nav>`);
    expect(p).toMatchObject({ mode: 'url', current: 5, total: 6 });
    expect(pageUrlFor(p.template!, 9)).toBe('https://shop.example/c/rings?sort=new&page=9');
  });

  it('a /page/N/ path (WordPress, WooCommerce)', () => {
    const p = page('https://shop.example/product-category/bangles/page/3/', `<nav class="woocommerce-pagination"><a class="page-numbers" href="/product-category/bangles/page/2/">2</a> <a class="next page-numbers" href="/product-category/bangles/page/4/">→</a></nav>`);
    expect(p).toMatchObject({ mode: 'url', current: 3 });
    expect(pageUrlFor(p.template!, 1)).toBe('https://shop.example/product-category/bangles/');
    expect(pageUrlFor(p.template!, 8)).toBe('https://shop.example/product-category/bangles/page/8/');
  });

  it('next links whose address carries no page number', () => {
    expect(page('https://shop.example/list', `<a rel="next" href="/list?after=Zm9v">Older</a>`)).toMatchObject({ mode: 'next-link', current: 1, template: null });
  });

  it('buttons without addresses, with the page count printed as "3 of 12 pages"', () => {
    expect(page('https://app.example/bangles', `<nav aria-label="pagination"><span>1 of 12 pages</span><button>1</button><button>2</button><button>Next</button></nav>`)).toMatchObject({ mode: 'click', total: 12 });
  });

  it('never learns a template from links that only look like numbers', () => {
    // "2" pointing to a product is not page 2, and a year in a path is not a page number
    const p = page('https://shop.example/collections/rings', `<a href="/products/ring-2">2</a><a href="/blog/2024">2024</a>`);
    expect(p.mode).toBe('none');
  });
});
