// Dynamic listings (v0.8.3): the panel has to tell the user when a page hides its rest behind a button.
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { extractListing } from '../extension/src/extract.js';

const URL_ = 'https://shop.example/collections/all';

function listing(body: string) {
  const html = `<html><body>${body}</body></html>`;
  return extractListing(URL_, html, cheerio.load(html));
}

const twoProducts = `
  <a href="/products/ring-one">Ring one</a>
  <a href="/products/ring-two">Ring two</a>`;

describe('load-more detection on a listing', () => {
  it('reports a "Load more" button', () => {
    expect(listing(`${twoProducts}<button class="btn">Load more</button>`).loadMore).toBe(true);
    expect(listing(`${twoProducts}<button>Show 24 more</button>`).loadMore).toBe(true);
    expect(listing(`${twoProducts}<div role="button">View more products</div>`).loadMore).toBe(true);
  });

  it('does not report buttons that load something else', () => {
    expect(listing(`${twoProducts}<button>Load more reviews</button>`).loadMore).toBe(false);
    expect(listing(`${twoProducts}<button>Show more colours</button>`).loadMore).toBe(false);
    expect(listing(`${twoProducts}<button>Add to cart</button>`).loadMore).toBe(false);
  });

  it('does not treat a pagination link as a "load more" button', () => {
    // clicking it would leave the page being read, so it is pagination, not expansion
    expect(listing(`${twoProducts}<a href="/collections/all?page=2">Load more</a>`).loadMore).toBe(false);
  });

  it('reports nothing on a listing that paginates normally', () => {
    expect(listing(`${twoProducts}<a href="/collections/all?page=2" rel="next">Next</a>`).loadMore).toBe(false);
  });
});
