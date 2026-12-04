import { describe, expect, it } from 'vitest';
import { recordFor } from '../extension/src/record.js';
import { normalizeUrl } from '../src/url/normalize.js';
import type { ExtractedProduct } from '../extension/src/types.js';

const product = (url: string, canonical: string | null): ExtractedProduct => ({
  url, title: 'x', platform: 'generic', isProductPage: true, sources: [], images: [], videos: [],
  fields: { name: 'White Leather Sneakers', canonical_url: canonical } as ExtractedProduct['fields'],
} as ExtractedProduct);

describe('a product read from its page has the address its card has on the listing', () => {
  // 1.10.2: a Full run kept ".../white-leather-sneakers/" while a Quick run kept ".../white-leather-sneakers", so
  // switching between them listed every product twice instead of marking its price change
  it('takes the trailing slash, the hash and tracking parameters off, as the listing does', () => {
    const card = normalizeUrl('white-leather-sneakers/', 'https://shop.example/demo-shop/');
    expect(recordFor(product('https://shop.example/demo-shop/white-leather-sneakers/', null)).url).toBe(card);
    expect(recordFor(product('https://shop.example/x', 'https://shop.example/demo-shop/white-leather-sneakers/?utm_source=a#top')).url).toBe(card);
  });

  it('keeps an address it cannot read as it is', () => {
    expect(recordFor(product('https://shop.example/p/1', 'not a url')).url).toBe('not a url');
  });
});
