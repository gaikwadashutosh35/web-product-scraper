import { describe, expect, it } from 'vitest';
import { isAllowedHost, normalizeUrl, productIdentityKey } from '../src/url/normalize.js';

describe('normalizeUrl', () => {
  it('strips tracking parameters, fragments and default ports, sorts the rest', () => {
    expect(normalizeUrl('HTTPS://Shop.Example.com:443/products/ring/?utm_source=x&b=2&a=1&fbclid=abc#top')).toBe('https://shop.example.com/products/ring?a=1&b=2');
  });
  it('strips Shopify search tracking params but keeps real ones', () => {
    expect(normalizeUrl('https://x.in/products/p?_pos=1&_sid=abc&_ss=r&variant=42')).toBe('https://x.in/products/p?variant=42');
  });
  it('honours keepParams', () => {
    expect(normalizeUrl('https://x.in/c?utm_source=keepme', undefined, { keepParams: ['utm_source'] })).toBe('https://x.in/c?utm_source=keepme');
  });
  it('resolves relative links and rejects non-http schemes', () => {
    expect(normalizeUrl('../rings', 'https://x.in/collections/all/')).toBe('https://x.in/collections/rings');
    expect(normalizeUrl('mailto:a@b.c')).toBeNull();
    expect(normalizeUrl('javascript:void(0)')).toBeNull();
  });
});

describe('productIdentityKey', () => {
  it('treats variant links as the same product', () => {
    const a = productIdentityKey('https://x.in/products/ring', ['variant']);
    const b = productIdentityKey('https://www.x.in/products/ring?variant=1', ['variant']);
    expect(a).toBe(b);
  });
});

describe('isAllowedHost', () => {
  it('accepts www and subdomains of an allowed host', () => {
    expect(isAllowedHost('https://www.example.com/a', ['example.com'])).toBe(true);
    expect(isAllowedHost('https://cdn.example.com/a', ['example.com'])).toBe(true);
    expect(isAllowedHost('https://example.org/a', ['example.com'])).toBe(false);
  });
});
