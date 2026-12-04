// 1.3.0: a Shopify search page drawn by a search app (deodap.in /pages/search, Wizzy): the results are the
// listing; the six "new launch" products in the hidden mobile menu and a product in the header are not.
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { extractListing, extractListingRecords } from '../extension/src/extract.js';

const URL_ = 'https://deodap.in/pages/search?q=traditional%20earrings&product_product_type[]=Earrings';
const card = (h: string) => `<li class="grid__item wizzy-result-product" data-id="1"><div class="card-coll-new"><a href="https://deodap.in/products/${h}"><img src="/cdn/${h}.jpg"></a><div class="card__information"><a href="/products/${h}">${h}</a><span class="price">₹85.00</span></div></div></li>`;
const page = (results: string[], menu: string[]) => `<html><head><script>window.Shopify = {}</script></head><body>
  <header><a href="/products/header-promo">Today's deal</a></header>
  <div class="menu-drawer__navigation-container"><div class="drawer-content-wrapper"><div class="mobile-new-launch-section">${menu.map((h) => `<a href="/products/${h}">${h}</a>`).join('')}</div></div></div>
  <div class="wizzy-search-results"><ul class="wizzy-search-results-list">${results.map(card).join('')}</ul></div>
</body></html>`;
const read = (html: string) => extractListing(URL_, html, cheerio.load(html)).productUrls.map((u) => u.split('/products/')[1]);

describe('search page drawn by a search app', () => {
  const results = ['gold-jhumka-earrings', 'oxidised-silver-jhumka', 'traditional-oxidized-earrings', 'festive-jhumka'];
  const menu = ['body-lotion', 'body-wash', 'charan-paduka', 'wall-clock', 'lunch-box', 'led-strip'];

  it('takes the search results, not the menu or header products', () => {
    expect(read(page(results, menu))).toEqual(results);
  });

  it('falls back to the page’s own product links when the site rule fits nothing (a landing page)', () => {
    const html = `<html><head><script>window.Shopify = {}</script></head><body>
      <div class="menu-drawer__navigation-container"><a href="/products/body-lotion">Body lotion</a></div>
      <section class="featured-collection"><div class="slider"><a href="/products/temple-earrings">Temple earrings</a><a href="/products/kundan-set">Kundan set</a></div></section>
    </body></html>`;
    expect(extractListing('https://deodap.in/pages/navratri-sale', html, cheerio.load(html)).productUrls.map((u) => u.split('/products/')[1])).toEqual(['temple-earrings', 'kundan-set']);
  });

  it('still reads a page whose only products are in a menu', () => {
    expect(read(page([], menu))).toEqual(['header-promo', ...menu]);
  });
});

describe('reading the cards of a search app (deodap.in)', () => {
  // the real card: a quick-view button with an icon first, an empty link, the photo link (its alt text names another
  // product), then the heading's title link; the card itself carries the name as a title attribute
  const real = (h: string, name: string) => `<li class="grid__item wizzy-result-product" title="${name}" data-id="1"><div class="card-coll-new">
    <div class="Quick-veiew-icon"><button class="quick-add__submit"><img src="https://cdn.shopify.com/s/files/1/view.png"></button></div>
    <a href="https://deodap.in/products/${h}"> </a>
    <div class="card__inner"><a href="https://deodap.in/products/${h}"><img srcset="https://cdn.shopify.com/s/files/1/${h}_360x.png 360w" src="https://deodap.in/products/${h}" alt="Funwoods Friction-Powered Vintage Car Toy"></a></div>
    <div class="card__information"><h3 class="card__heading"><a href="https://deodap.in/products/${h}" class="full-unstyled-link">${name}</a></h3>
    <span class="price-item price-item--sale">₹85.00</span><s class="price-item price-item--regular">₹199.00</s></div></div></li>`;
  const html = `<html><head><script>window.Shopify = {}</script></head><body><ul class="wizzy-search-results-list">${real('gold-jhumka', 'Gold Finish Jhumka Earrings')}${real('silver-jhumka', 'Oxidised Silver Jhumka Earrings')}</ul></body></html>`;
  const noFetch = { fetchPage: async () => ({ ok: false, status: 404, body: Buffer.from(''), url: URL_, headers: {} }) } as never;

  it('takes the name from the card, the photo from the product link, never the quick-view icon', async () => {
    const r = await extractListingRecords(URL_, html, cheerio.load(html), noFetch);
    expect(r.records.map((x) => x.name)).toEqual(['Gold Finish Jhumka Earrings', 'Oxidised Silver Jhumka Earrings']);
    expect(r.records.map((x) => x.images[0])).toEqual(['https://cdn.shopify.com/s/files/1/gold-jhumka_360x.png', 'https://cdn.shopify.com/s/files/1/silver-jhumka_360x.png']);
    expect(r.records.map((x) => [x.price, x.mrp])).toEqual([[85, 199], [85, 199]]);
  });
});
