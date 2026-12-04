import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A tiny in-process "jewellery shop" used to verify the crawler end to end without touching
 * any real website. Includes: homepage, collections with pagination, product pages with JSON-LD,
 * OpenGraph, srcset, lazy-loading images, a logo image that must be ignored, a variant link
 * that must not create a duplicate product, a robots-blocked area, a shared image across two
 * products (duplicate detection) and a broken image (partial status).
 */

// 1×1 PNGs with different pixel colours so content hashes differ.
const PNG_RED = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const PNG_BLUE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==', 'base64');
const PNG_GREEN = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==', 'base64');

function pad(buf: Buffer, size = 2048): Buffer {
  // Append a PNG tEXt-like trailer of zeros so files exceed the minBytes guard; magic bytes stay intact.
  return Buffer.concat([buf, Buffer.alloc(Math.max(0, size - buf.length))]);
}

const IMAGES: Record<string, Buffer> = {
  'ring-1': pad(PNG_RED),
  'ring-2': pad(PNG_BLUE),
  'ring-3': pad(PNG_GREEN),
  'necklace-1': pad(Buffer.concat([PNG_GREEN, Buffer.from('n1')])),
  'shared': pad(Buffer.concat([PNG_BLUE, Buffer.from('shared')])),
};

function layout(title: string, body: string, head = ''): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head>
<body><header><a href="/"><img src="/assets/logo.png" alt="Fixture Jewellers logo" width="80" height="40"></a>
<nav><a href="/collections/rings">Rings</a> <a href="/collections/necklaces">Necklaces</a> <a href="/collections/private-vip">Private</a> <a href="/pages/about">About</a></nav></header>
<main>${body}</main><footer><img src="/assets/payment-badges.png" alt="payments"></footer></body></html>`;
}

function productPage(opts: { handle: string; name: string; sku: string; price: number; images: string[]; extraBody?: string; extraHead?: string; lazy?: string }): string {
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: opts.name,
    sku: opts.sku,
    description: `${opts.name} description`,
    image: opts.images.map((i) => `/cdn/files/${i}_1024x1024.jpg`),
    offers: { '@type': 'Offer', price: opts.price, priceCurrency: 'INR' },
  };
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home' }, { '@type': 'ListItem', position: 2, name: 'Rings' }, { '@type': 'ListItem', position: 3, name: opts.name }] };
  const head = `<link rel="canonical" href="/products/${opts.handle}">
<meta property="og:type" content="product"><meta property="og:image" content="/cdn/files/${opts.images[0]}_1200x.jpg">
<script type="application/ld+json">${JSON.stringify(ld)}</script><script type="application/ld+json">${JSON.stringify(crumbs)}</script>${opts.extraHead ?? ''}`;
  const gallery = opts.images
    .map((i, idx) => `<div class="product__media"><img src="/cdn/files/${i}_360x.jpg" srcset="/cdn/files/${i}_360x.jpg 360w, /cdn/files/${i}_720x.jpg 720w, /cdn/files/${i}_1080x.jpg 1080w" alt="${opts.name} view ${idx + 1}"></div>`)
    .join('');
  const lazy = opts.lazy ? `<div class="product__media"><img class="lazyload" data-src="/cdn/files/${opts.lazy}_360x.jpg" alt="${opts.name} lazy"></div>` : '';
  return layout(opts.name, `<h1>${opts.name}</h1><div class="product-gallery">${gallery}${lazy}</div><p class="price">Rs. ${opts.price.toLocaleString('en-IN')}.00</p>
<a href="/products/${opts.handle}?variant=222">Variant link</a> <a href="/products/gold-necklace">Related</a>${opts.extraBody ?? ''}`, head);
}

export interface FixtureSite {
  server: Server;
  baseUrl: string;
  requests: string[];
  close(): Promise<void>;
}

export async function startFixtureSite(): Promise<FixtureSite> {
  const requests: string[] = [];
  const pages: Record<string, string> = {
    '/': layout('Fixture Jewellers', `<a href="/collections/rings">Shop rings</a><a href="/collections/necklaces?utm_source=test">Shop necklaces</a>`),
    '/collections/rings': layout('Rings', `<div class="grid">
<a class="card" href="/products/diamond-ring?utm_campaign=x">Diamond Ring</a>
<a class="card" href="/products/ruby-ring">Ruby Ring</a>
<a class="card" href="/products/ruby-ring?variant=999">Ruby Ring (variant)</a>
</div><a rel="next" href="/collections/rings?page=2">Next</a>`),
    '/collections/rings?page=2': layout('Rings page 2', `<a class="card" href="/products/broken-ring">Broken Ring</a><a href="/collections/rings?page=1">Prev</a>`),
    '/collections/necklaces': layout('Necklaces', `<a class="card" href="/products/gold-necklace">Gold Necklace</a>`),
    '/pages/about': layout('About', '<p>About us</p>'),
    '/collections/private-vip': layout('Secret', '<a href="/products/secret-ring">secret</a>'),
    '/products/diamond-ring': productPage({ handle: 'diamond-ring', name: 'Diamond Ring', sku: 'RING-001', price: 50000, images: ['ring-1', 'ring-2'], lazy: 'ring-3' }),
    '/products/ruby-ring': productPage({ handle: 'ruby-ring', name: 'Ruby Ring', sku: 'RING-002', price: 32000, images: ['shared'] }),
    '/products/gold-necklace': productPage({ handle: 'gold-necklace', name: 'Gold Necklace', sku: 'NECK-001', price: 154000, images: ['necklace-1', 'shared'] }),
    '/products/broken-ring': productPage({ handle: 'broken-ring', name: 'Broken Ring', sku: 'RING-003', price: 1000, images: ['ring-1', 'missing'] }),
  };

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const key = url.search ? `${url.pathname}${url.search}` : url.pathname;
    requests.push(key);
    if (url.pathname === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /collections/private-vip\n');
      return;
    }
    if (url.pathname.startsWith('/cdn/files/')) {
      const file = url.pathname.slice('/cdn/files/'.length);
      const base = file.replace(/_(?:\d{1,4}x\d{0,4}|small|thumb|large)\.jpg$/i, '').replace(/\.jpg$/i, '');
      const buf = IMAGES[base];
      if (!buf) {
        res.writeHead(404, { 'content-type': 'text/html' });
        res.end('<html>missing</html>');
        return;
      }
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(buf);
      return;
    }
    if (url.pathname.startsWith('/assets/')) {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(pad(PNG_RED));
      return;
    }
    const page = pages[key] ?? pages[url.pathname];
    if (!page) {
      res.writeHead(404, { 'content-type': 'text/html' });
      res.end('<html>not found</html>');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(page);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}
