import { describe, expect, it } from 'vitest';
import { estimateSeconds, formatDuration, productPauseMs, timeLeft } from '../extension/src/estimate.js';

const base = { pages: 3, products: 150, follow: false, platform: 'generic', paging: 'url' as const, delayS: 3, concurrency: 3 };

describe('scrape time estimate (1.9.0)', () => {
  it('Quick reads only the listing pages: seconds', () => {
    const s = estimateSeconds(base);
    expect(s).toBeGreaterThan(5);
    expect(s).toBeLessThan(30);
    expect(estimateSeconds({ ...base, pages: 1 })).toBeLessThan(3);
  });

  it('Full adds every product page, a few at a time with a pause: minutes', () => {
    const s = estimateSeconds({ ...base, follow: true });
    expect(s).toBeGreaterThan(90);
    expect(s).toBeLessThan(240);
    // more at a time is faster, a longer pause slower
    expect(estimateSeconds({ ...base, follow: true, concurrency: 5 })).toBeLessThan(s);
    expect(estimateSeconds({ ...base, follow: true, delayS: 10 })).toBeGreaterThan(s);
  });

  it('pressing the shop\'s buttons opens a tab first; Shopify product details come from its feed, quickly', () => {
    expect(estimateSeconds({ ...base, paging: 'click' })).toBeGreaterThan(estimateSeconds(base));
    expect(estimateSeconds({ ...base, follow: true, platform: 'shopify' })).toBeLessThan(estimateSeconds({ ...base, follow: true }));
  });

  it('reads well', () => {
    expect(formatDuration(4)).toBe('a few seconds');
    expect(formatDuration(22)).toBe('about 20 s');
    expect(formatDuration(80)).toBe('about 1 min');
    expect(formatDuration(150)).toBe('about 3 min');
    expect(formatDuration(4000)).toBe('about 1 h 7 min');
  });

  it('the time left follows the pace so far, once a few products are done', () => {
    expect(timeLeft(10_000, 0, 50)).toBeNull();
    expect(timeLeft(30_000, 10, 40)).toBe(90);
    expect(timeLeft(30_000, 40, 40)).toBeNull();
  });

  it('a product page read without a tab waits half the pause, never under a second', () => {
    expect(productPauseMs(3000, false)).toBe(1500);
    expect(productPauseMs(3000, true)).toBe(3000);
    expect(productPauseMs(1000, false)).toBe(1000);
    expect(productPauseMs(10_000, false)).toBe(5000);
  });
});
