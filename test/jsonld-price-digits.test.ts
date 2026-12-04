// VirtueMart, platform check 23 Nov 2026: the JSON-LD price is "29.75807" for the 29,76 € the page shows.
import { expect, it } from 'vitest';
import { jsonLdProductInfo } from '../src/parse/structured.js';

const price = (p: string, currency?: string) => jsonLdProductInfo({ '@type': 'Product', offers: { price: p, priceCurrency: currency } }).price;

it('a JSON-LD price keeps only its currency\'s decimals', () => {
  expect(price('29.75807', 'EUR')).toBe(29.76);
  expect(price('1.2346', 'KWD')).toBe(1.235); // 3 decimals
  expect(price('1500.4', 'JPY')).toBe(1500); // none
  expect(price('29.75807')).toBe(29.75807); // no currency: left as written
});
