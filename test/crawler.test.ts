import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/config/load.js';
import { Crawler } from '../src/crawler/crawler.js';
import { buildReport } from '../src/export/report.js';
import { createRuntime } from '../src/runtime.js';
import { startFixtureSite, type FixtureSite } from './helpers/fixtureSite.js';

describe('end-to-end crawl against the fixture shop', () => {
  let site: FixtureSite;
  let outDir: string;

  beforeAll(async () => {
    site = await startFixtureSite();
    outDir = await mkdtemp(path.join(os.tmpdir(), 'jewellery-scraper-'));
  });
  afterAll(async () => {
    await site.close();
    await rm(outDir, { recursive: true, force: true });
  });

  it('discovers products through pagination, downloads originals, de-duplicates and reports', async () => {
    const config = parseConfig({
      site: {
        name: 'fixture-shop',
        startUrls: [`${site.baseUrl}/`],
        platform: 'shopify',
        keepParams: ['page'],
      },
      limits: { maxProducts: 50, maxPages: 50, maxDepth: 3, maxRequests: 200 },
      politeness: { requestDelayMs: 0, jitterMs: 0, respectRobots: true },
      images: { download: true, upgradeThumbnails: true, minBytes: 100 },
      output: { dir: outDir, checkpointEvery: 2 },
    });
    const log = pino({ level: 'silent' });
    const rt = createRuntime(config, log);
    const crawler = new Crawler(config, { fetcher: rt.fetcher, log, idGen: rt.idGen, dedupe: rt.dedupe, downloader: rt.downloader, onCheckpoint: (p) => rt.writeOutputs(p) });
    const result = await crawler.run();
    const products = result.products;
    const byHandle = Object.fromEntries(products.map((p) => [p.handle, p]));

    // Four real products; the variant link and utm link must not create duplicates.
    expect(products.map((p) => p.handle).sort()).toEqual(['broken-ring', 'diamond-ring', 'gold-necklace', 'ruby-ring']);
    expect(products.map((p) => p.product_id)).toEqual(['SCRAPE-000001', 'SCRAPE-000002', 'SCRAPE-000003', 'SCRAPE-000004']);
    expect(result.stats.duplicateProductsSkipped).toBeGreaterThanOrEqual(1);

    // robots.txt: /private/ was never fetched.
    expect(site.requests.some((r) => r.startsWith('/collections/private-vip'))).toBe(false);
    expect(result.stats.robotsBlocked).toBe(1);

    const ring = byHandle['diamond-ring']!;
    expect(ring.name).toBe('Diamond Ring');
    expect(ring.sku).toBe('RING-001');
    expect(ring.price).toBe(50000);
    expect(ring.currency).toBe('INR');
    expect(ring.category).toBe('Rings');
    expect(ring.canonical_url).toBe(`${site.baseUrl}/products/diamond-ring`);
    expect(ring.status).toBe('completed');
    // ring-1, ring-2 (JSON-LD 1024 versions win over 360/720/1080 srcset) and lazy ring-3 (upgraded from _360x to original)
    expect(ring.image_count).toBe(3);
    expect(ring.images[0]?.image_type).toBe('main');
    expect(ring.images[0]?.original_url).toMatch(/ring-1_(?:1024x1024|1200x).jpg/);
    expect(ring.images[0]?.image_url).toBe(`${site.baseUrl}/cdn/files/ring-1.jpg`);
    expect(ring.images[2]?.original_url).toContain('ring-3_360x.jpg');
    expect(ring.images[2]?.image_url).toBe(`${site.baseUrl}/cdn/files/ring-3.jpg`);
    expect(ring.images.map((i) => i.local_file)).toEqual(['images/SCRAPE-000001/01-main.png', 'images/SCRAPE-000001/02-gallery.png', 'images/SCRAPE-000001/03-unknown.png']);
    // Header logo and payment badges never become product images.
    expect(ring.images.some((i) => /logo|payment/.test(i.image_url))).toBe(false);
    for (const img of ring.images) {
      const s = await stat(path.join(outDir, 'fixture-shop', img.local_file!));
      expect(s.size).toBeGreaterThan(100);
    }

    // Shared image: downloaded once for ruby-ring, linked for gold-necklace, relationship kept.
    const ruby = byHandle['ruby-ring']!;
    const necklace = byHandle['gold-necklace']!;
    const sharedInNecklace = necklace.images.find((i) => i.image_url.includes('shared'))!;
    expect(ruby.images[0]?.status).toBe('downloaded');
    expect(sharedInNecklace.status).toBe('duplicate');
    expect(sharedInNecklace.duplicate_of).toBe(ruby.images[0]?.image_id);
    expect(sharedInNecklace.local_file).toBe('images/SCRAPE-000003/02-gallery.png');
    expect(rt.dedupe.total).toBeGreaterThanOrEqual(1);
    expect(site.requests.filter((r) => r.startsWith('/cdn/files/shared')).length).toBe(1);

    // Broken image → partial, product kept.
    const broken = byHandle['broken-ring']!;
    expect(broken.status).toBe('partial');
    expect(broken.images.find((i) => i.image_url.includes('missing'))?.status).toBe('failed');
    expect(broken.images[0]?.status).toBe('duplicate'); // ring-1 already downloaded for diamond-ring

    // Outputs on disk.
    const productsJson = JSON.parse(await readFile(path.join(outDir, 'fixture-shop', 'products.json'), 'utf8')) as Array<{ product_id: string; images: Array<{ local_file: string }> }>;
    expect(productsJson).toHaveLength(4);
    const csv = await readFile(path.join(outDir, 'fixture-shop', 'products.csv'), 'utf8');
    expect(csv.split('\r\n')[0]).toBe('product_id,sku,name,category,brand,price,mrp,currency,product_url,image_count,main_image_url,description,source_website,scraped_at');
    expect(csv).toContain('SCRAPE-000001,RING-001,Diamond Ring,Rings,,50000,,INR');

    const report = buildReport(config, 'fixture', products, result.stats, rt.fetcher.stats(), rt.dedupe.total, result.startedAt, result.finishedAt);
    expect(report.products_scraped).toBe(3);
    expect(report.products_partial).toBe(1);
    expect(report.products_failed).toBe(0);
    expect(report.duplicate_images).toBe(2);
    expect(report.failed_image_downloads).toBe(1);
    expect(report.pages_by_kind.product).toBe(4);
    expect(report.pages_by_kind.collection).toBeGreaterThanOrEqual(3);
    expect(report.stopped_reason).toBe('exhausted');
    expect(report.requests).toBeLessThanOrEqual(config.limits.maxRequests);
  });

  it('stops at maxProducts and reports the reason', async () => {
    const config = parseConfig({
      site: { name: 'fixture-limited', startUrls: [`${site.baseUrl}/collections/rings`], platform: 'shopify', keepParams: ['page'] },
      limits: { maxProducts: 1, maxPages: 50, maxDepth: 2, maxRequests: 100 },
      politeness: { requestDelayMs: 0, jitterMs: 0 },
      images: { download: false },
      output: { dir: outDir },
    });
    const log = pino({ level: 'silent' });
    const rt = createRuntime(config, log);
    const crawler = new Crawler(config, { fetcher: rt.fetcher, log, idGen: rt.idGen, dedupe: rt.dedupe, downloader: null });
    const result = await crawler.run();
    expect(result.products).toHaveLength(1);
    expect(result.stats.stoppedReason).toBe('max_products');
    expect(result.products[0]?.status).toBe('completed');
    expect(result.products[0]?.images.every((i) => i.status === 'skipped')).toBe(true);
  });
});
