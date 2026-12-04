// Shopify collection feed (1.13.0): a collection under a country / language prefix (/en-ca/collections/all) is read
// from that market's feed (/en-ca/collections/all/products.json: its prices are in the page's currency), and its
// products keep the prefix. A tag page (/collections/all/<tag>) has no feed of its own: it keeps reading its cards.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractListingRecords } from '../extension/src/extract.js';

const html = readFileSync(new URL('./fixtures/pages/shopify-en-ca-collection.html', import.meta.url), 'utf8');
const feedOf = (asked: string[]) => ({
  fetchPage: async (url: string) => {
    asked.push(url);
    const products = new URL(url).searchParams.get('page') === '1'
      ? [{ id: 1, handle: 'alexandras-set', title: "Alexandra's Set", vendor: 'rhode', product_type: 'Set', variants: [{ price: '84.00', compare_at_price: null, available: true, sku: 'AS-1' }], images: [{ src: 'https://cdn.shopify.com/a.jpg' }] },
        { id: 2, handle: 'barrier-butter', title: 'Barrier Butter', vendor: 'rhode', product_type: 'Lip', variants: [{ price: '30.00', compare_at_price: null, available: true, sku: 'BB-1' }], images: [] }]
      : [];
    return { ok: true, status: 200, body: Buffer.from(JSON.stringify({ products })) };
  },
}) as never;

describe('Shopify collection feed paths', () => {
  it('a collection under /en-ca/ is read from the /en-ca/ feed, and its products keep /en-ca/', async () => {
    const asked: string[] = [];
    const r = await extractListingRecords('https://www.rhodeskin.com/en-ca/collections/all', html, cheerio.load(html), feedOf(asked));
    expect(asked[0]).toBe('https://www.rhodeskin.com/en-ca/collections/all/products.json?limit=250&page=1');
    expect(r.source).toBe('shopify-collection-json');
    const set = r.records.find((x) => x.url === 'https://www.rhodeskin.com/en-ca/products/alexandras-set');
    expect(set).toMatchObject({ name: "Alexandra's Set", price: 84, sku: 'AS-1' });
    // the cards link to the same /en-ca/ addresses: no product twice
    expect(new Set(r.records.map((x) => x.url)).size).toBe(r.records.length);
  });

  it('a collection of more than 1,000 products is read to the end of its feed', async () => {
    const asked: string[] = [];
    const big = {
      fetchPage: async (url: string) => {
        asked.push(url);
        const page = Number(new URL(url).searchParams.get('page'));
        const n = page <= 5 ? 250 : page === 6 ? 50 : 0;
        const products = Array.from({ length: n }, (_, i) => ({ id: page * 1000 + i, handle: `p-${page}-${i}`, title: `P ${page}-${i}`, variants: [{ price: '1.00', available: true }], images: [] }));
        return { ok: true, status: 200, body: Buffer.from(JSON.stringify({ products })) };
      },
    } as never;
    const r = await extractListingRecords('https://www.rhodeskin.com/en-ca/collections/all', html, cheerio.load(html), big);
    expect(r.records.filter((x) => x.url.includes('/products/p-')).length).toBe(1300);
    expect(asked.length).toBe(6); // stops at the short page
  });

  it('a tag page keeps reading its cards: the feed would list the whole collection', async () => {
    const asked: string[] = [];
    const r = await extractListingRecords('https://www.rhodeskin.com/en-ca/collections/all/1022_drop', html, cheerio.load(html), feedOf(asked));
    expect(asked.filter((u) => u.includes('products.json'))).toEqual([]);
    expect(r.source).toBe('cards');
  });
});
