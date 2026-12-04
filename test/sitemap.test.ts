import { describe, expect, it } from 'vitest';
import { parseSitemap, sitemapEntryMatches } from '../src/parse/sitemap.js';

describe('sitemap parser', () => {
  it('parses a sitemap index', () => {
    const xml = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <sitemap><loc>https://x.in/sitemap_products_1.xml?from=1&amp;to=2</loc></sitemap>
      <sitemap><loc>https://x.in/sitemap_pages_1.xml</loc></sitemap></sitemapindex>`;
    const parsed = parseSitemap(xml);
    expect(parsed.kind).toBe('index');
    expect(parsed.children).toEqual(['https://x.in/sitemap_products_1.xml?from=1&to=2', 'https://x.in/sitemap_pages_1.xml']);
  });

  it('parses a urlset with image titles and filters entries', () => {
    const xml = `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
      <url><loc>https://x.in/products/gold-ring</loc><lastmod>2026-01-01</lastmod>
        <image:image><image:loc>https://cdn/a.jpg</image:loc><image:title><![CDATA[Gold Ring &amp; Band]]></image:title></image:image></url>
      <url><loc>https://x.in/products/the-couple-magalsutra</loc>
        <image:image><image:loc>https://cdn/b.jpg</image:loc><image:title>Couple pendant</image:title></image:image></url>
      <url><loc>https://x.in/products/black-bead-chain</loc>
        <image:image><image:loc>https://cdn/c.jpg</image:loc><image:title>Mangalsutra chain for women</image:title></image:image></url></urlset>`;
    const parsed = parseSitemap(xml);
    expect(parsed.kind).toBe('urlset');
    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[0]?.titles).toEqual(['Gold Ring & Band']);
    const filter = /manga?l|magal/i;
    expect(parsed.entries.filter((e) => sitemapEntryMatches(e, filter)).map((e) => e.loc)).toEqual([
      'https://x.in/products/the-couple-magalsutra',
      'https://x.in/products/black-bead-chain',
    ]);
    expect(sitemapEntryMatches(parsed.entries[0]!, null)).toBe(true);
  });
});
