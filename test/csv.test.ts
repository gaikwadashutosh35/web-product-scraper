import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from '../src/util/csv.js';
import { parsePrice } from '../src/parse/text.js';

describe('csv', () => {
  it('round-trips quoted cells with commas, quotes and newlines', () => {
    const csv = toCsv([{ a: 'x, "y"', b: 'line1\nline2', c: null, d: 5 }], ['a', 'b', 'c', 'd']);
    expect(csv.startsWith('a,b,c,d\r\n')).toBe(true);
    const rows = parseCsv(csv);
    expect(rows).toEqual([{ a: 'x, "y"', b: 'line1\nline2', c: '', d: '5' }]);
  });
  it('handles a UTF-8 BOM and CRLF from the Web Scraper extension export', () => {
    const rows = parseCsv('﻿web_scraper_order,price\r\n"1-1","Rs. 154.00"\r\n');
    expect(rows[0]?.web_scraper_order).toBe('1-1');
    expect(rows[0]?.price).toBe('Rs. 154.00');
  });
});

describe('parsePrice', () => {
  it('parses Indian rupee formats', () => {
    expect(parsePrice('Rs. 1,54,000.00')).toEqual({ price: 154000, currency: 'INR' });
    expect(parsePrice('₹ 499')).toEqual({ price: 499, currency: 'INR' });
  });
  it('parses european and dollar formats', () => {
    expect(parsePrice('1.299,00 €')).toEqual({ price: 1299, currency: 'EUR' });
    expect(parsePrice('$49.99')).toEqual({ price: 49.99, currency: 'USD' });
    expect(parsePrice('')).toEqual({ price: null, currency: null });
  });
});
