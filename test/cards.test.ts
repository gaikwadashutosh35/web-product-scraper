import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { acceptCardBrands, cardBrandCandidate, readCardPrices } from '../src/parse/card.js';

/** Read the prices of the single card in `html`. */
function prices(html: string) {
  const $ = cheerio.load(`<div class="card">${html}</div>`);
  return readCardPrices($, $('.card'));
}

describe('listing card prices', () => {
  it('takes the current price, not the struck-out list price that follows it', () => {
    // Amazon card: every amount is repeated for screen readers
    expect(prices(`
      <span class="a-price"><span class="a-offscreen">₹23,490</span><span aria-hidden="true">₹23,490</span></span>
      <span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">₹25,200</span></span>
      <span>(7% off)</span>`)).toEqual({ price: 23490, mrp: 25200, currency: 'INR' });
  });

  it('takes the current price when the shop prints the list price first', () => {
    expect(prices(`
      <div class="price-box"><del class="old-price">$24.99</del> <span class="price">$19.99</span></div>`))
      .toEqual({ price: 19.99, mrp: 24.99, currency: 'USD' });
  });

  it('reads an "M.R.P:" label as the list price even without a strike element', () => {
    expect(prices(`<div><span>₹499</span></div><div>M.R.P: ₹1,299</div>`))
      .toEqual({ price: 499, mrp: 1299, currency: 'INR' });
  });

  it('keeps "List:" out of the price on a card with no buy-box price', () => {
    // "Cosori TurboBlaze" in the shared screenshot: current price, then "List: ..."
    expect(prices(`
      <span class="a-price"><span class="a-offscreen">INR 9,579.74</span></span>
      <span class="a-text-price"><span class="a-offscreen">List: INR11,495.88</span></span>`))
      .toEqual({ price: 9579.74, mrp: 11495.88, currency: 'INR' });
  });

  it('uses the offers price when the card has no featured offer', () => {
    // "CAROTE 21pcs Pots and Pans" in the shared screenshot: no buy-box price at all
    expect(prices(`
      <div>No featured offers available</div>
      <div><span>INR 9,579.74</span> <span>(2 new offers)</span></div>`))
      .toEqual({ price: 9579.74, mrp: null, currency: 'INR' });
  });

  it('ignores a cheaper "More Buying Choices" offer below the price', () => {
    expect(prices(`
      <span class="a-price"><span class="a-offscreen">₹6,703.62</span></span>
      <div>More Buying Choices <span>₹6,368.29</span> (2 used &amp; new offers)</div>`))
      .toEqual({ price: 6703.62, mrp: null, currency: 'INR' });
  });

  it('drops a list price that is not above the current price', () => {
    expect(prices(`<span>₹999</span><del>₹999</del>`)).toEqual({ price: 999, mrp: null, currency: 'INR' });
  });

  // the three below were found by the Phase 6 quality report
  it('reads a price whose symbol and number sit in separate elements (WooCommerce)', () => {
    expect(prices(`<span class="price"><del aria-hidden="true"><span class="amount"><bdi><span class="woocommerce-Price-currencySymbol">£</span>85.00</bdi></span></del> <ins><span class="amount"><bdi><span class="woocommerce-Price-currencySymbol">£</span>64.00</bdi></span></ins></span>`))
      .toEqual({ price: 64, mrp: 85, currency: 'GBP' });
  });

  it('reads amounts written with the currency after the number, and A$ as Australian dollars', () => {
    expect(prices(`<span class="plp-price">129.00€</span> <span class="plp-price--previous">Previous price: <del>149.00€</del></span>`))
      .toEqual({ price: 129, mrp: 149, currency: 'EUR' });
    expect(prices(`<span>59,99 €</span>`)).toEqual({ price: 59.99, mrp: null, currency: 'EUR' });
    expect(prices(`<span class="price">A$749.00</span>`)).toEqual({ price: 749, mrp: null, currency: 'AUD' });
  });

  it('takes the amount after the price as the list price only when the stated discount matches (scrambled classes)', () => {
    // Flipkart card: "₹167₹99983% off"
    expect(prices(`<div class="Nx9bqj">₹167</div><div class="yRaY8j">₹999</div><div class="UkUFwK"><span>83% off</span></div>`))
      .toEqual({ price: 167, mrp: 999, currency: 'INR' });
    // a percentage that does not fit the two amounts proves nothing
    expect(prices(`<div>₹167</div><div>₹999</div><div>10% off</div>`)).toEqual({ price: 167, mrp: null, currency: 'INR' });
    // Flipkart list layout: an exchange offer printed right after the discount does not hide the list price
    expect(prices(`<div><div>₹1,065</div><div>₹1,499</div><div><span>28% off</span></div></div><div>Upto ₹400 Off on Exchange</div>`))
      .toEqual({ price: 1065, mrp: 1499, currency: 'INR' });
    // an exchange offer is not a list price, and has no matching discount anyway
    expect(prices(`<div>₹14,999</div><div>Upto ₹11,700 Off on Exchange</div><div>Bank Offer</div>`)).toEqual({ price: 14999, mrp: null, currency: 'INR' });
  });

  // found on a panel screenshot (1.1.1): a name ending in a digit beside the price was read as the amount
  it('never reads a number at the end of a name as the price', () => {
    expect(prices(`<div>Item 1</div><div class="price">₹101</div>`)).toEqual({ price: 101, mrp: null, currency: 'INR' });
    expect(prices(`<span>Pack of 2 ₹499</span>`)).toEqual({ price: 499, mrp: null, currency: 'INR' });
    expect(prices(`<div>Ring Size 7</div><div>59.99€</div>`)).toEqual({ price: 59.99, mrp: null, currency: 'EUR' });
  });

  // found on NoBroker (20 Nov 2026): "₹ 1.5 Lacs" was read as 1.5
  it('reads lakh and crore amounts in full', () => {
    expect(prices(`<div>₹ 1.5 Lacs</div>`)).toEqual({ price: 150000, mrp: null, currency: 'INR' });
    expect(prices(`<div>₹85 Lakhs</div>`)).toEqual({ price: 8500000, mrp: null, currency: 'INR' });
    expect(prices(`<div>Rs. 1.25 Crore</div>`)).toEqual({ price: 12500000, mrp: null, currency: 'INR' });
    expect(prices(`<div>₹ 3.2 Cr</div>`)).toEqual({ price: 32000000, mrp: null, currency: 'INR' });
  });

  // NoBroker's results write the same rent as "₹ 1.50 L"; without decimals an "L" may be a size
  it('reads a bare "L" as lakh only after decimals', () => {
    expect(prices(`<div>₹ 1.50 L<span>+</span></div>`)).toEqual({ price: 150000, mrp: null, currency: 'INR' });
    expect(prices(`<span>₹499 L</span>`)).toEqual({ price: 499, mrp: null, currency: 'INR' });
  });

  it('returns nothing for a card without a price', () => {
    expect(prices(`<h2>Gift card</h2><span>See options</span>`)).toEqual({ price: null, mrp: null, currency: null });
  });
});

// found by the Phase 6 quality report: a category page with no ItemList, no URL patterns and no config read nothing
describe('listing cards marked only by a product-id data attribute', () => {
  it('each data-product-number card becomes a row with its id, EUR price and previous price', async () => {
    const { readFileSync } = await import('node:fs');
    const { extractListingRecords } = await import('../extension/src/extract.js');
    const url = 'https://homestore.example/de/en/cat/bookcases-10382/';
    const html = readFileSync(new URL('./fixtures/matrix/ikea-category.html', import.meta.url), 'utf8');
    const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
    const r = await extractListingRecords(url, html, cheerio.load(html), offline);
    expect(r.records.map((x) => [x.sku, x.price, x.mrp, x.currency])).toEqual([['00263850', 59.99, null, 'EUR'], ['10452608', 129, 149, 'EUR'], ['90275814', 79.99, null, 'EUR']]);
    expect(r.loadMore).toBe(true);
  });
});

// found on NoBroker (20 Nov 2026): each card is <div id="<listing id>"> with "Nearby:" links to other pages and an
// "Explore Nearby" link to its own page; a priced "Recently added" strip above the results was read instead
describe('listing cards whose own id is the id in their link', () => {
  const id = (n: number) => `8a9fac838b1ea3c2018b1ec62500171${n}`;
  const link = (n: number) => `https://www.nobroker.in/property/flat-for-rent-${n}/${id(n)}/detail`;
  const card = (n: number, title: string, rent: string) => `<div id="${id(n)}" class="card">
    <section><h2><a href="${link(n)}">${title}</a></h2><div><div>Independent House</div><span><img src="/List-Page/list_location_icon.png" alt="location"><a id="exploreNearbuy" href="${link(n)}#explore-nearby">Explore Nearby</a></span></div></section>
    <div><div><div>${rent}</div><div>Rent (Negotiable)</div></div><div><div>₹ 40,000</div><div>Deposit</div></div></div>
    <div><img alt="${title}" src="https://images.nobroker.in/images/${id(n)}/photo_medium.jpg"><button type="button">Get Owner Details</button></div>
    <section aria-label="nearby"><span>Nearby: </span><a href="https://www.nobroker.in/flats-for-rent-near-silk_board_bangalore">Silk Board Junction</a><a href="https://www.nobroker.in/flats-for-rent-near-manipal_bangalore">Manipal Hospitals</a></section>
  </div>`;
  const slide = (n: number) => `<div class="slide"><a href="${link(n)}"><img src="https://images.nobroker.in/images/${id(n)}/r.jpg" alt="Recent ${n}"><div>₹ 25,000</div><div>Recently added flat</div></a></div>`;
  const html = `<html><body><h3>Recently added</h3><div class="carousel">${[5, 6, 7].map(slide).join('')}</div>
    <main>${card(1, '2 BHK Flat for Rent In Koramangala', '₹ 10,000')}${card(2, '1 RK House for Rent In HSR Layout', '₹ 18,500')}${card(3, '3 BHK Apartment for Rent In Indiranagar', '₹ 32,000')}</main></body></html>`;
  const read = async () => {
    const { extractListingRecords } = await import('../extension/src/extract.js');
    const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
    return extractListingRecords('https://www.nobroker.in/flats-for-rent-in-koramangala_bangalore', html, cheerio.load(html), offline);
  };

  it('the results are read, not the strip above them', async () => {
    const r = await read();
    expect(r.records.map((x) => [x.url, x.price])).toEqual([[link(1), 10000], [link(2), 18500], [link(3), 32000]]);
  });

  it('the name is the title, not the link to a section of the page ("Explore Nearby")', async () => {
    const r = await read();
    expect(r.records.map((x) => x.name)).toEqual(['2 BHK Flat for Rent In Koramangala', '1 RK House for Rent In HSR Layout', '3 BHK Apartment for Rent In Indiranagar']);
  });
});

// found by the 1.9.0 live check: every IKEA India card carries "Spend ₹10,000 & get 7.5% off* on HDFC CC EMI"
describe('an offer line on the card is not the list price', () => {
  it('IKEA India: Rs. 149, and the bank offer amount is left out', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync(new URL('./fixtures/pages/ikea-in-card.html', import.meta.url), 'utf8');
    const $ = cheerio.load(`<div class="card">${html}</div>`);
    expect(readCardPrices($, $('.card'))).toEqual({ price: 149, mrp: null, currency: 'INR' });
  });

  it('IKEA India search page: every card keeps its price and gets no list price', async () => {
    const { readFileSync } = await import('node:fs');
    const { extractListingRecords } = await import('../extension/src/extract.js');
    const url = 'https://www.ikea.com/in/en/search/?q=mug';
    const html = readFileSync(new URL('./fixtures/pages/ikea-in-search.html', import.meta.url), 'utf8');
    const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
    const r = await extractListingRecords(url, html, cheerio.load(html), offline);
    expect(r.records.map((x) => [x.price, x.mrp, x.currency])).toEqual([[149, null, 'INR'], [289, null, 'INR'], [199, null, 'INR']]);
  });

  it('spend / cashback / coupon offers next to a price are not list prices', () => {
    expect(prices(`<span>₹499</span><div class="offer">Spend ₹2,000 and get 10% off</div>`)).toEqual({ price: 499, mrp: null, currency: 'INR' });
    expect(prices(`<span>₹499</span><p>Get ₹1,500 cashback on orders above ₹3,000</p>`)).toEqual({ price: 499, mrp: null, currency: 'INR' });
    expect(prices(`<span>₹499</span><p>Use coupon SAVE for ₹100 off above ₹999</p>`)).toEqual({ price: 499, mrp: null, currency: 'INR' });
    // a real list price on the same card still counts
    expect(prices(`<span>₹499</span><del>₹799</del><div>Spend ₹2,000 and get 10% off</div>`)).toEqual({ price: 499, mrp: 799, currency: 'INR' });
  });
});

// the brand printed on a card, read only with evidence (1.0.1)
describe('brand on listing cards', () => {
  /** Read every card of a small page the way the extension does: one candidate per card, one decision for the page. */
  function brands(cards: Array<{ url: string; name: string; html: string }>): Array<string | null> {
    const $ = cheerio.load(`<div class="grid">${cards.map((c, i) => `<div class="card" data-n="${i}">${c.html}</div>`).join('')}</div>`);
    return acceptCardBrands(cards.map((c, i) => cardBrandCandidate($, $(`.card[data-n="${i}"]`), c.name, c.url)));
  }

  it('an element named for the brand is enough on its own', () => {
    expect(brands([{ url: 'https://s.example/p/1', name: 'Silver Hoop Earrings', html: `<span class="product-brand">Aurum</span><a href="/p/1">Silver Hoop Earrings</a><span>₹999</span>` }])).toEqual(['Aurum']);
  });

  it('a short line that both the URL and the name start with is the brand', () => {
    expect(brands([{ url: 'https://s.example/meenaz-mangalsutra/dp/B0BMXPKG62', name: 'MEENAZ Mangalsutra For Women', html: `<span class="x1">MEENAZ</span><span>Mangalsutra For Women</span>` }])).toEqual(['MEENAZ']);
  });

  it('a line in a slot the page confirms counts even without its own evidence (Amazon "Generic")', () => {
    const line = (brand: string, rest: string, url: string) => ({ url, name: `${brand} ${rest}`, html: `<span class="a-size-base-plus a-color-base">${brand}</span><h2><span>${rest}</span></h2><span>₹249</span>` });
    expect(brands([
      line('MEENAZ', 'Mangalsutra For Women', 'https://a.example/MEENAZ-Mangalsutra/dp/B000000001'),
      line('Rubans', 'Black Beaded Pendant', 'https://a.example/Rubans-Black-Beaded/dp/B000000002'),
      { url: 'https://a.example/Harishree-Enterprise-Trendy/dp/B000000003', name: 'Harishree Enterprise Trendy Chain', html: `<span class="a-size-base-plus a-color-base">Generic</span><h2><span>Harishree Enterprise Trendy Chain</span></h2><span>₹139</span>` },
    ])).toEqual(['MEENAZ', 'Rubans', 'Generic']);
  });

  it('never takes a label, a product name, a range name or a button for a brand', () => {
    // the same short line on every card is a label, not a brand
    expect(brands([1, 2, 3].map((i) => ({ url: `https://s.example/p/ring-${i}`, name: `Ring ${i}`, html: `<span class="tag1">Handmade</span><a href="/p/ring-${i}">Ring ${i}</a>` })))).toEqual([null, null, null]);
    // IKEA-style range name in a product-name element, even though the URL and the name start with it
    expect(brands([{ url: 'https://h.example/p/billy-bookcase-white-00263850/', name: 'BILLY Bookcase, white', html: `<span class="plp-price-module__product-name">BILLY</span><span>Bookcase, white</span><span>59.99€</span>` }])).toEqual([null]);
    // badges and buttons
    expect(brands([{ url: 'https://s.example/p/cuff', name: 'Hammered Cuff', html: `<span>Bestseller</span><a href="/p/cuff">Hammered Cuff</a><a class="x" href="/p/cuff">Read more</a><span>Add to Compare</span>` }])).toEqual([null]);
  });
});
