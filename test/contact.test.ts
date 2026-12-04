import { describe, expect, it } from 'vitest';
import { parseBusiness, productMessage, waLink, waNumber, webLink } from '../extension/src/contact.js';

describe('catalogue contacts (1.3)', () => {
  it('reads a WhatsApp number: 10 digits are Indian, others need their country code', () => {
    expect(waNumber('98765 43210')).toBe('919876543210');
    expect(waNumber('+91 98765-43210')).toBe('919876543210');
    expect(waNumber('0091 9876543210')).toBe('919876543210');
    expect(waNumber('+44 7700 900123')).toBe('447700900123');
    expect(waNumber('12345')).toBeNull();
    expect(waNumber('')).toBeNull();
  });

  it('writes the product message with code, name and price, then the photo; without price when prices are hidden', () => {
    const it = { code: 'RM-012', name: 'Gold Heart Pendant Necklace', price: 99, yourPrice: 129, currency: 'INR', images: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'], url: 'https://shop.example/p/1' };
    // text only: no photo link, no product link
    expect(productMessage(it)).toBe("Hi, I'm interested in RM-012 Gold Heart Pendant Necklace, ₹129. Is it available?");
    expect(productMessage(it, false)).toBe("Hi, I'm interested in RM-012 Gold Heart Pendant Necklace. Is it available?");
    expect(productMessage({ ...it, name: null, code: null })).toBe("Hi, I'm interested in this product, ₹129. Is it available?");
    expect(productMessage({ ...it, code: null, yourPrice: null, images: [] })).toBe("Hi, I'm interested in Gold Heart Pendant Necklace, ₹99. Is it available?");
  });

  it('builds wa.me links with the text encoded, and none without a valid number', () => {
    expect(waLink('9876543210', 'Hi & bye?')).toBe('https://wa.me/919876543210?text=Hi%20%26%20bye%3F');
    expect(waLink('9876543210')).toBe('https://wa.me/919876543210');
    expect(waLink('123', 'x')).toBeNull();
  });

  it('turns typed website and Instagram entries into links', () => {
    expect(webLink('yourshop.com')).toBe('https://yourshop.com');
    expect(webLink('https://yourshop.com/')).toBe('https://yourshop.com/');
    expect(webLink('@yourshop', true)).toBe('https://instagram.com/yourshop');
    expect(webLink('instagram.com/yourshop', true)).toBe('https://instagram.com/yourshop');
    expect(webLink('  ')).toBeNull();
  });

  it('reads saved details safely; prices are shown unless switched off', () => {
    expect(parseBusiness({ name: 'Acme', whatsapp: 5 }).whatsapp).toBe('');
    expect(parseBusiness({}).showPrices).toBe(true);
    expect(parseBusiness({ showPrices: false }).showPrices).toBe(false);
  });
});
