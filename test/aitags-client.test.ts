// AI tags (1.11.0): the panel's side of the call to the AI tags server, with a fake server.
import { describe, expect, it } from 'vitest';
import { AI_URL, BATCH, DESCRIBE_URL, batches, parseCategories, suggestTags, writeDescriptions } from '../extension/src/aitags.js';
import type { ScrapedItem } from '../extension/src/types.js';

const item = (i: number, o: Partial<ScrapedItem> = {}): ScrapedItem => ({
  at: i, url: `https://shop.example/p/${i}`, sourceWebsite: 'shop.example', platform: 'shopify', name: `Product ${i}`, sku: null, externalId: null,
  price: 100 + i, mrp: null, currency: 'INR', category: null, brand: null, description: 'Desc', images: ['https://cdn/x.jpg'],
  videos: [], detail: true, code: null, status: 'collected', error: null, ...o,
});
const many = (n: number) => Array.from({ length: n }, (_, i) => item(i));

/** A fake server: tags every product it gets, or answers with `status` from the `failAt`-th request on. */
function fakeServer(opts: { failAt?: number; status?: number; error?: string } = {}) {
  const sent: Array<{ url: string; body: { products: Array<{ id: string; name: string; description?: string; price?: number }>; categories?: string[] } }> = [];
  let left = 300;
  const send = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    sent.push({ url, body });
    if (opts.failAt !== undefined && sent.length >= opts.failAt) return new Response(JSON.stringify({ error: opts.error ?? 'busy', remaining: 0 }), { status: opts.status ?? 502 });
    left -= body.products.length;
    const items = body.products.map((p: { id: string }) => url === DESCRIBE_URL ? { id: p.id, description: `About ${p.id}` }
      : { id: p.id, category: 'Bags', tags: ['leather'], seo_keywords: ['leather bag'] });
    return new Response(JSON.stringify({ items, remaining: left }), { status: 200 });
  }) as unknown as typeof fetch;
  return { send, sent };
}

describe('AI tags requests', () => {
  it('splits into requests of 25 and sends name, description and price only', () => {
    const b = batches(many(60), 'inst-0001', []);
    expect(b.map((r) => r.products.length)).toEqual([BATCH, BATCH, 10]);
    expect(b[0]!.products[0]).toEqual({ id: '0', name: 'Product 0', description: 'Desc', price: 100 });
    expect(Object.keys(b[0]!)).toEqual(['install', 'products']);   // no categories key without a list
  });
  it('leaves out products without a name, keeps their place as the id', () => {
    const b = batches([item(0, { name: null }), item(1)], 'inst-0001', ['Bags']);
    expect(b[0]!.products.map((p) => p.id)).toEqual(['1']);
    expect(b[0]!.categories).toEqual(['Bags']);
  });
  it('reads the category list from Settings: one per line, no blanks or repeats', () => {
    expect(parseCategories(' Bags \n\nWatches\nBags\n')).toEqual(['Bags', 'Watches']);
  });
});

describe('AI tags run', () => {
  it('tags every product, reports progress and what is left today', async () => {
    const srv = fakeServer();
    const progress: string[] = [];
    const run = await suggestTags(many(30), 'inst-0001', [], (d, t) => progress.push(`${d}/${t}`), srv.send);
    expect(srv.sent.every((s) => s.url === AI_URL)).toBe(true);
    expect(run.results).toHaveLength(30);
    expect(run.results[29]).toEqual({ url: 'https://shop.example/p/29', ai: { category: 'Bags', tags: ['leather'], seo: ['leather bag'] } });
    expect(progress).toEqual(['0/30', '25/30', '30/30']);
    expect([run.remaining, run.error]).toEqual([270, null]);
  });
  it('stops at the daily limit, keeps the products already tagged and shows the server\'s words', async () => {
    const srv = fakeServer({ failAt: 2, status: 429, error: 'You have used today\'s AI tags. Try again tomorrow.' });
    const run = await suggestTags(many(60), 'inst-0001', [], () => {}, srv.send);
    expect(srv.sent).toHaveLength(2);
    expect(run.results).toHaveLength(25);
    expect(run.error).toMatch(/tomorrow/);
    expect(run.remaining).toBe(0);
  });
  it('a lost connection ends the run with a plain message', async () => {
    const send = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    const run = await suggestTags(many(3), 'inst-0001', [], () => {}, send);
    expect(run.results).toHaveLength(0);
    expect(run.error).toMatch(/No connection/);
  });
});

describe('AI descriptions run (1.14.0)', () => {
  it('sends name, description and price (no category list) to /v1/describe and keeps each answer by link', async () => {
    const srv = fakeServer();
    const progress: string[] = [];
    const run = await writeDescriptions(many(30), 'inst-0001', (d, t) => progress.push(`${d}/${t}`), srv.send);
    expect(srv.sent.every((s) => s.url === DESCRIBE_URL)).toBe(true);
    expect(srv.sent[0]!.body.products[0]).toEqual({ id: '0', name: 'Product 0', description: 'Desc', price: 100 });
    expect('categories' in srv.sent[0]!.body).toBe(false);
    expect(run.results[29]).toEqual({ url: 'https://shop.example/p/29', description: 'About 29' });
    expect(progress).toEqual(['0/30', '25/30', '30/30']);
    expect([run.remaining, run.error]).toEqual([270, null]);
  });
  it('stops at the daily limit and keeps what came back', async () => {
    const srv = fakeServer({ failAt: 2, status: 429, error: "You have used today's AI descriptions. Try again tomorrow." });
    const run = await writeDescriptions(many(60), 'inst-0001', () => {}, srv.send);
    expect(run.results).toHaveLength(25);
    expect(run.error).toMatch(/descriptions.*tomorrow/);
  });
  it('a lost connection ends the run with a plain message', async () => {
    const send = (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
    const run = await writeDescriptions(many(3), 'inst-0001', () => {}, send);
    expect(run.error).toMatch(/No connection to the AI descriptions server/);
  });
});
