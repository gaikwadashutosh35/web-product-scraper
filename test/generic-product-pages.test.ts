// Product pages without product data (no JSON-LD Product, no platform): Bewakoof and The Souled Store (1.10.0).
// Fixtures: the pages as Chrome showed them on 26 Oct 2026, scripts, styles and icons removed.
import { readFileSync } from 'node:fs';
import * as cheerio from 'cheerio/slim';
import { describe, expect, it } from 'vitest';
import { extractProduct } from '../extension/src/extract.js';

const offline = { fetchPage: async () => { throw new Error('offline'); } } as never;
const page = (name: string) => readFileSync(new URL(`./fixtures/pages/${name}.html`, import.meta.url), 'utf8');
const read = async (name: string, url: string) => { const html = page(name); return extractProduct(url, html, cheerio.load(html), 'x', offline); };

describe('product pages read from their markup', () => {
  it("the product's own price and MRP, not a recommended product's card; the name without \"Buy … Online at …\"", async () => {
    const p = await read('generic-bewakoof-product', 'https://www.bewakoof.com/p/mens-black-hangin-astronaut-printed-t-shirt');
    expect(p.fields.name).toBe("Men's Black Hangin Astronaut Graphic Printed Oversized T-shirt");
    expect(p.fields.price).toBe(699);
    expect(p.fields.mrp).toBe(1199);
  });

  it('a page title "Buy <name> Online" gives the name', async () => {
    const p = await read('generic-souledstore-product', 'https://www.thesouledstore.com/product/x-men-laser-vision-men-oversized-t-shirts?get=1');
    expect(p.fields.name).toBe('X-Men: Laser Vision Men Oversized T-Shirts');
    expect(p.fields.price).toBe(1199);
  });
});
