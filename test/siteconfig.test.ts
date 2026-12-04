// One bundled config serves a shop's whole domain family (v0.8.3): amazon.com is read like amazon.in.
import { describe, expect, it } from 'vitest';
import { siteConfigFor } from '../extension/src/siteConfigs.js';
import { isBundledHost } from '../extension/src/hosts.js';
import { compilePatterns, matchesAny } from '../src/url/normalize.js';

describe('bundled config for a domain family', () => {
  it('gives the Amazon selectors on every country domain', () => {
    for (const host of ['www.amazon.in', 'www.amazon.com', 'amazon.co.uk', 'www.amazon.com.au', 'www.amazon.de']) {
      const c = siteConfigFor(`https://${host}/s?k=kitchen+appliances`);
      expect(c.site.selectors.name, host).toBe('#productTitle');
      expect(c.site.allowedHosts, host).toContain(host);
    }
  });

  it('classifies product and search URLs on any Amazon domain', () => {
    const c = siteConfigFor('https://www.amazon.com/s?k=kitchen+appliances');
    const products = compilePatterns(c.site.productUrlPatterns);
    const listings = compilePatterns(c.site.listingUrlPatterns);
    expect(matchesAny('https://www.amazon.com/Cosori-Air-Fryer/dp/B0CHYD1PDP', products)).toBe(true);
    expect(matchesAny('https://www.amazon.co.uk/dp/B0CHYD1PDP', products)).toBe(true);
    expect(matchesAny('https://www.amazon.com/s?k=kitchen+appliances', listings)).toBe(true);
    // a search page is never a product page, and "/sn?k=" is not a search page
    expect(matchesAny('https://www.amazon.com/s?k=kitchen+appliances', products)).toBe(false);
    expect(matchesAny('https://www.amazon.com/sn?k=x', listings)).toBe(false);
  });

  it('leaves other shops on their own host', () => {
    const c = siteConfigFor('https://shop.example/collections/all');
    expect(c.site.name).toBe('shop.example');
    expect(c.site.allowedHosts).toEqual(['shop.example']);
    expect(c.site.selectors.name ?? '').toBe('');
  });

  it('knows which hosts the panel may open itself on', () => {
    expect(isBundledHost('www.amazon.com')).toBe(true);
    expect(isBundledHost('amazon.co.uk')).toBe(true);
    expect(isBundledHost('www.flipkart.com')).toBe(true);
    expect(isBundledHost('notamazon.example')).toBe(false);
    expect(isBundledHost('amazon.example.com')).toBe(false);
  });
});
