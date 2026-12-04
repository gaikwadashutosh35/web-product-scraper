import { describe, expect, it } from 'vitest';
import { afterDownload, ASK_ON, parseState, REVIEW_URL } from '../extension/src/review.js';

describe('rating request after downloads (1.2.0)', () => {
  it('asks on the first successful download (1.6.1; was the second), and never again', () => {
    let s = parseState(undefined);
    const asks: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      const r = afterDownload(s);
      asks.push(r.ask);
      s = r.state;
    }
    expect(ASK_ON).toBe(1);
    expect(asks).toEqual([true, false, false, false, false, false]);
    expect(s).toEqual({ downloads: 6, asked: true });
  });

  it('does not ask a device that was already asked, even with the count reset', () => {
    expect(afterDownload({ downloads: 0, asked: true }).ask).toBe(false);
    expect(afterDownload({ downloads: 1, asked: true }).ask).toBe(false);
  });

  it('treats a missing or malformed stored value as a fresh start', () => {
    expect(parseState(null)).toEqual({ downloads: 0, asked: false });
    expect(parseState({ downloads: 'x', asked: 'yes' })).toEqual({ downloads: 0, asked: false });
    expect(parseState({ downloads: -3 })).toEqual({ downloads: 0, asked: false });
    expect(parseState({ downloads: 4.7, asked: true })).toEqual({ downloads: 4, asked: true });
  });

  it('links to the published listing\'s reviews, not to a local extension id', () => {
    expect(REVIEW_URL).toBe('https://chromewebstore.google.com/detail/web-product-scraper/kadmncbolnfbdlklpnghcgagelbljjhn/reviews');
  });
});
