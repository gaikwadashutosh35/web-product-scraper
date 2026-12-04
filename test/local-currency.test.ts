// Local currency words and signs (25 Nov 2026): OpenCart shops in Russian and Ukrainian print "22 грн", "9 832 руб.".
import { expect, it } from 'vitest';
import { parsePrice } from '../src/parse/text.js';

it('reads Cyrillic currency words and the hryvnia / rouble signs', () => {
  expect(parsePrice('22 грн')).toEqual({ price: 22, currency: 'UAH' });
  expect(parsePrice('1 299 ₴')).toEqual({ price: 1299, currency: 'UAH' });
  expect(parsePrice('9 832 руб.')).toEqual({ price: 9832, currency: 'RUB' });
  expect(parsePrice('730 рублей')).toEqual({ price: 730, currency: 'RUB' });
  expect(parsePrice('1 500 ₽')).toEqual({ price: 1500, currency: 'RUB' });
  // "руб" inside another word (рубашка: shirt) is no currency
  expect(parsePrice('Рубашка 500').currency).toBeNull();
});

it('reads other one-currency signs, and R$ is not US dollars', () => {
  expect(parsePrice('49,99 zł')).toEqual({ price: 49.99, currency: 'PLN' });
  expect(parsePrice('1 290 Kč')).toEqual({ price: 1290, currency: 'CZK' });
  expect(parsePrice('₺120')).toEqual({ price: 120, currency: 'TRY' });
  expect(parsePrice('₩15,000')).toEqual({ price: 15000, currency: 'KRW' });
  expect(parsePrice('R$ 59,90')).toEqual({ price: 59.9, currency: 'BRL' });
  expect(parsePrice('$49.99')).toEqual({ price: 49.99, currency: 'USD' });
});
