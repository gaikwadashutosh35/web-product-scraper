// The page-side extraction, shared by the content script and the node check (extension/check.ts).
import { stockFromAvailable } from '../../src/parse/stock.js';
import { shopifyVariants } from '../../src/parse/shopify.js';
import type { Cheerio, CheerioAPI } from 'cheerio';
import type { AnyNode } from 'domhandler';
import type { Fetcher } from '../../src/http/fetcher.js';
import { adapterFor } from '../../src/parse/adapters/index.js';
import { classifyPage } from '../../src/parse/classify.js';
import { acceptCardBrands, cardBrandCandidate, readCardPrices, type CardBrandCandidate } from '../../src/parse/card.js';
import { PAGE_CHROME, extractLinks, findJsonLdItemListUrls, findNextPageUrls, findProductLinks, listingPatterns, productPatterns } from '../../src/parse/links.js';
import { detectPagination } from '../../src/parse/pagination.js';
import { parseProductPage } from '../../src/parse/product.js';
import { shopifyCurrency, shopifyHandleFromUrl } from '../../src/parse/shopify.js';
import { parseSrcset, pickLargest } from '../../src/parse/srcset.js';
import { extractJsonLd, findJsonLdProducts } from '../../src/parse/structured.js';
import { cleanText, stripHtml } from '../../src/parse/text.js';
import type { Logger } from '../../src/util/logger.js';
import { detectPlatform } from '../../src/url/classify.js';
import { compilePatterns, matchesAny, normalizeImageUrl, normalizeUrl } from '../../src/url/normalize.js';
import { siteConfigFor } from './siteConfigs.js';
import type { SiteProfile } from '../../src/profile/profile.js';
import type { Platform } from '../../src/types.js';
import type { ExtractedListing, ExtractedProduct, ExtractedRecords, ScrapedItem } from './types.js';
import { isReviewsPage, reviewsPageProduct } from '../../src/parse/reviews.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as unknown as Logger;

/** Fetcher for same-origin JSON endpoints (Shopify /products/<handle>.json and .js); the parser only reads `body.toString()`. */
export function fetchJsonFetcher(fetchImpl: typeof fetch): Fetcher {
  return {
    async fetchPage(url: string, accept = 'application/json') {
      const res = await fetchImpl(url, { credentials: 'same-origin', headers: { accept } });
      const text = await res.text();
      return { requestUrl: url, finalUrl: res.url, status: res.status, ok: res.ok, contentType: res.headers.get('content-type'), headers: res.headers, body: { toString: () => text }, blockedByRobots: false };
    },
    fetchBinary() { throw new Error('not supported in the extension'); },
    stats() { return {}; },
    async close() {},
  } as unknown as Fetcher;
}

const VIDEO_FILE = /\.(?:mp4|webm|m3u8|mov)(?:$|[?#])/i;
const VIDEO_PAGE = /(?:youtube\.com\/(?:watch|embed)|youtu\.be\/|vimeo\.com\/)/i;

/** Product videos: <video>/<source> files, YouTube / Vimeo embeds, JSON-LD VideoObject, and Shopify's media list. */
async function collectVideos($: CheerioAPI, url: string, platform: string, fetcher: Fetcher): Promise<string[]> {
  const out = new Set<string>();
  const add = (raw: string | undefined | null): void => {
    if (!raw) return;
    const abs = normalizeUrl(raw, url);
    if (abs && (VIDEO_FILE.test(abs) || VIDEO_PAGE.test(abs))) out.add(abs);
  };
  $('video[src], video source[src], [data-video-src], [data-video-url]').each((_, el) => add($(el).attr('src') ?? $(el).attr('data-video-src') ?? $(el).attr('data-video-url')));
  $('iframe[src]').each((_, el) => add($(el).attr('src')));
  for (const node of extractJsonLd($)) {
    const video = node.video as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
    for (const v of Array.isArray(video) ? video : video ? [video] : []) add((v.contentUrl ?? v.embedUrl) as string | undefined);
  }
  if (platform === 'shopify') {
    const handle = shopifyHandleFromUrl(url);
    if (handle) {
      try {
        const res = await fetcher.fetchPage(new URL(`/products/${handle}.js`, url).toString());
        if (res.ok) {
          const media = (JSON.parse(res.body.toString()) as { media?: Array<Record<string, unknown>> }).media ?? [];
          for (const m of media) {
            if (m.media_type === 'video') {
              const sources = (m.sources as Array<{ url?: string; format?: string; height?: number }> | undefined) ?? [];
              const best = sources.filter((s) => s.format === 'mp4').sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0] ?? sources[0];
              add(best?.url);
            } else if (m.media_type === 'external_video' && typeof m.external_id === 'string') {
              add(m.host === 'vimeo' ? `https://vimeo.com/${m.external_id}` : `https://www.youtube.com/watch?v=${m.external_id}`);
            }
          }
        }
      } catch { /* videos are optional */ }
    }
  }
  return [...out];
}

/**
 * Is this a product detail page? One shared decision (`classifyPage`): the site config's listing patterns win,
 * then the page's own signals (top-level JSON-LD Product, embedded platform product, og:type product, product
 * URL pattern). A product page is treated as exactly one product; its "recommended" cards are ignored.
 */
export function isProductPage(url: string, html: string, $: CheerioAPI, platform: Platform, site: ReturnType<typeof siteConfigFor>['site']): boolean {
  // a shop's "all reviews" page is its product's page (1.12.0), not a list of the products it links
  return isReviewsPage(url) || classifyPage({ url, html, $, site, platform }).kind === 'product';
}

export async function extractProduct(url: string, html: string, $: CheerioAPI, title: string, fetcher: Fetcher, profile?: SiteProfile | null): Promise<ExtractedProduct> {
  const config = siteConfigFor(url, profile);
  const platform = detectPlatform(html, $, config.site.platform);
  const parsed = await parseProductPage({ url, html, $, config, platform, fetcher, log: silent });
  const videos = await collectVideos($, url, platform, fetcher);
  const page = classifyPage({ url, html, $, site: config.site, platform });
  // a review page: its product's name, address and rating from the page heading
  const rp = isReviewsPage(url) ? reviewsPageProduct($, url) : null;
  const fields = rp ? { ...parsed.fields, name: rp.name ?? parsed.fields.name, canonical_url: rp.url, rating: rp.rating ?? parsed.fields.rating, review_count: rp.reviewCount ?? parsed.fields.review_count } : parsed.fields;
  return {
    url,
    title,
    platform,
    page,
    isProductPage: page.kind === 'product' || Boolean(rp),
    sources: parsed.sources,
    fields,
    evidence: parsed.evidence,
    needsReview: parsed.needsReview,
    images: parsed.images.map((img, i) => ({ position: i, url: img.url, upgradeUrl: img.upgrade_candidate, alt: img.alt, width: img.width, type: img.image_type, score: img.score, reasons: img.reasons })),
    videos,
    variants: parsed.variants ?? [],
    reviews: parsed.reviews ?? [],
    reviewPages: parsed.reviewPages ?? null,
  };
}

/** Product links (JSON-LD ItemList first, then the configured selector / URL patterns) and next-page links. */
export function extractListing(url: string, html: string, $: CheerioAPI, profile?: SiteProfile | null): ExtractedListing {
  const { site } = siteConfigFor(url, profile);
  const platform = detectPlatform(html, $, site.platform);
  const allowedHosts = site.allowedHosts ?? [new URL(url).hostname];
  const links = extractLinks($, url, site, allowedHosts);
  const exclude = compilePatterns(site.excludeUrlPatterns);
  const keep = (u: string) => u !== url && !matchesAny(u, exclude);
  // The JSON-LD ItemList names exactly the listing's products; link patterns would also catch "recommended" /
  // "recently viewed" cards, so they are only used when there is no ItemList (a configured productLinks selector
  // is scoped to the grid and is fine). One URL per product: variant / view / sort parameters are dropped.
  const fromList = findJsonLdItemListUrls(extractJsonLd($), url, site, allowedHosts);
  // the platform adapter knows the listing grid's own markup (WooCommerce loop, Magento product-items, BigCommerce cards)
  let fromAdapter: { productUrls: string[]; nextPages: string[] } | null = null;
  try { fromAdapter = adapterFor(platform)?.extractListing?.({ url, html, $ }) ?? null; } catch { fromAdapter = null; }
  const sameHost = (u: string) => { try { return allowedHosts.some((h) => new URL(u).hostname === h || new URL(u).hostname.endsWith(`.${h}`)); } catch { return false; } };
  // normalised like every other discovered link, so "/product/x/" from the adapter and "/product/x" from the links are one product
  const tidy = (u: string): string | null => normalizeUrl(u, url, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams });
  const adapterUrls = (fromAdapter?.productUrls ?? []).map(tidy).filter((u): u is string => u !== null).filter(sameHost);
  let found = fromList.length && !site.selectors.productLinks ? [...fromList, ...adapterUrls] : [...fromList, ...adapterUrls, ...findProductLinks($, url, links, site, platform, allowedHosts)];
  // an ItemList that names only the first cards of the grid (Mamaearth: 6 of 18): the grid's cards, when they hold most of them
  // (its ItemList may name another size of a product than the card shows)
  if (fromList.length && !site.selectors.productLinks) {
    const id = (u: string) => stripParams(u, site.productIdentityIgnoredParams);
    const grid = findIdCardLinks($, url, allowedHosts);
    const cards = (grid.length ? grid : findRepeatedCardLinks($, url, allowedHosts, (h) => (h ? normalizeUrl(h, url, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams }) : null))).map(id);
    if (cards.length > fromList.length && fromList.filter((u) => cards.includes(id(u))).length > fromList.length / 2) found = [...cards, ...adapterUrls];
  }
  // a shop no platform rule knows, without an ItemList: its cards still carry the product id in a data attribute
  if (!found.length && !site.selectors.productLinks) found = findIdCardLinks($, url, allowedHosts);
  // ... else the page's repeated cards: a link with a price, side by side, most with a photo (plain <div> grids)
  if (!found.length && !site.selectors.productLinks) found = findRepeatedCardLinks($, url, allowedHosts, (h) => (h ? normalizeUrl(h, url, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams }) : null));
  const productUrls = [...new Set(found.map((u) => stripParams(u, site.productIdentityIgnoredParams)))].filter(keep);
  // a "next" link must stay on this listing: the configured listing patterns, or the same path (?page=2, /page/2)
  const listing = site.listingUrlPatterns.length ? compilePatterns(site.listingUrlPatterns) : null;
  const basePath = new URL(url).pathname.replace(/\/$/, '');
  const sameListing = (u: string): boolean => {
    if (listing) return matchesAny(u, listing);
    const p = new URL(u).pathname.replace(/\/$/, '');
    return p === basePath || p.startsWith(`${basePath}/page/`);
  };
  const nextPages = [...new Set([...(fromAdapter?.nextPages ?? []).filter(sameHost), ...findNextPageUrls($, url, links, site)])].filter((u) => keep(u) && sameListing(u));
  const pagination = detectPagination($, url, nextPages, links);
  // a shop configured for 'buttons' (Myntra: every page address shows page 1) is paged with its own Next button, from page 1
  return { url, platform, productUrls, nextPages, loadMore: hasLoadMore($), pagination: site.pagination === 'buttons' ? { ...pagination, mode: 'click', current: 1, template: null } : pagination };
}

/** Text of a control that loads more of the same listing ("Load more", "Show 24 more"), not more reviews or colours. */
const LOAD_MORE_TEXT = /^(?:load|show|view|see|display)\s+(?:\d+\s+)?(?:more|additional|next)\b|^more\s+(?:products|items|results)\b|^load\s*more$/i;
const NOT_LOAD_MORE = /review|comment|question|answer|colou?r|size|description|detail/i;

/** Does the page carry a "load more" button? Only reported, so the panel can say the option is worth using. */
function hasLoadMore($: CheerioAPI): boolean {
  let found = false;
  $('button, [role="button"], input[type="button"], input[type="submit"]').each((_, el) => {
    if (found) return;
    const label = cleanText($(el).text()) ?? cleanText($(el).attr('value')) ?? cleanText($(el).attr('aria-label'));
    if (label && label.length <= 40 && LOAD_MORE_TEXT.test(label) && !NOT_LOAD_MORE.test(label)) found = true;
  });
  return found;
}

/** Link texts that are buttons, not product names. */
const CTA_TEXT = /^(?:quick\s*(?:view|shop|add)|view(?:\s+(?:details|product|more))?|shop\s+now|buy\s+now|add\s+to\s+(?:cart|bag|basket|wishlist|compare)|select\s+options|choose\s+options|read\s+more|more\s+(?:info|details)|details|sold\s+out)$/i;

/** Link texts about the product, not its name: a review count ("382 ratings" on Amazon cards), stars, a number. */
const NOT_A_NAME = /^\(?\d|\b(?:ratings?|reviews?|stars?|out of \d)\b/i;

/** Data attributes that hold a product's id on a card. */
export const CARD_ID_ATTRS = ['data-product-id', 'data-product-number', 'data-productid', 'data-pid', 'data-sku', 'data-item-id', 'data-asin', 'data-id'];

/**
 * The listing's products when nothing else names them: the largest group (two or more) of sibling elements that
 * carry a product-id data attribute and a link, one link per card, on this shop. Used only when the ItemList, the
 * platform adapter and the URL patterns found no product at all, so it never changes a page they can read.
 */
function findIdCardLinks($: CheerioAPI, url: string, allowedHosts: ReadonlyArray<string>): string[] {
  const groups = new Map<string, string[]>();
  // ... or whose own id is the product's id in its link (NoBroker: <div id="8a9f…"> → /property/…/8a9f…/detail)
  $(`${CARD_ID_ATTRS.map((a) => `[${a}]`).join(', ')}, [id]`).each((_, el) => {
    const own = !$(el).is(CARD_ID_ATTRS.map((a) => `[${a}]`).join(', '));
    if (own && !/\d/.test($(el).attr('id') ?? '')) return;
    if ($(el).parents(CARD_ID_ATTRS.map((a) => `[${a}]`).join(', ')).length) return; // the outer card only
    const href = $(el).find('a[href]').first().attr('href');
    const abs = href ? normalizeUrl(href, url) : null;
    if (!abs) return;
    if (own && !new URL(abs).pathname.split('/').includes($(el).attr('id')!)) return;
    try { if (!allowedHosts.some((h) => new URL(abs).hostname === h || new URL(abs).hostname.endsWith(`.${h}`))) return; } catch { return; }
    // the same kind of card (tag and classes) is one listing, also when every card has a box of its own (Bewakoof)
    const key = `${(el as { tagName?: string }).tagName ?? ''}.${cleanText($(el).attr('class')) ?? ''}`;
    const list = groups.get(key) ?? [];
    if (!list.includes(abs)) list.push(abs);
    groups.set(key, list);
  });
  const best = [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  return best.length >= 2 ? best : [];
}

/**
 * The card around a product link when the page's markup does not say where cards start (plain <div>s with generated
 * class names: The Souled Store, Tata CLiQ, Nike, Purplle): going up from the link while the block still holds no link
 * to another product of this shop, so the largest such block has the product's photo, name and prices. "Another
 * product" is a link to a different page of the shop that carries a photo or a name-like text; colour dots, brand and
 * wishlist links do not end the card.
 */
function cardAround($: CheerioAPI, $a: Cheerio<AnyNode>, u: string, norm: (href: string | undefined) => string | null): Cheerio<AnyNode> {
  let $c = $a;
  for (let i = 0; i < 12; i++) {
    const $p = $c.parent();
    if (!$p.length || $p.is('body, html')) break;
    const other = $p.find('a[href]').toArray().some((el) => {
      const h = norm($(el).attr('href'));
      if (!h || h === u) return false;
      return $(el).find('img').length > 0 || (cleanText($(el).text())?.length ?? 0) >= 10;
    });
    if (other) break;
    $c = $p;
  }
  return $c;
}

/**
 * The listing's products when nothing else names them (no ItemList, platform rule, configured selector or id-carrying
 * cards): the page's repeated cards. Each is a link to this shop, outside menus and headers, whose card has a price; the
 * largest group of the same kind of card (three or more, at least half with a photo) is the listing. Used only when every
 * other way found no product, so it never changes a page they can read.
 */
function findRepeatedCardLinks($: CheerioAPI, url: string, allowedHosts: ReadonlyArray<string>, norm: (href: string | undefined) => string | null): string[] {
  const groups = new Map<string, string[]>();
  const withPhoto = new Map<string, number>();
  $('a[href]').each((_, el) => {
    const $a = $(el);
    if ($a.closest(PAGE_CHROME).length) return;
    const u = norm($a.attr('href'));
    if (!u || u === url) return;
    try { if (!allowedHosts.some((h) => new URL(u).hostname === h || new URL(u).hostname.endsWith(`.${h}`))) return; } catch { return; }
    const $card = cardAround($, $a, u, norm);
    if (readCardPrices($, $card).price === null) return;
    // the same kind of card (tag and classes) is one listing, also when the grid is built as rows of cards; a class
    // with a number names the card's place or id, not its kind (HikaShop: hikashop_product_column_2 hikashop_product_row_1)
    const kind = (cleanText($card.attr('class')) ?? '').split(/\s+/).filter((c) => !/\d/.test(c)).join(' ');
    const key = `${($card.get(0) as { tagName?: string } | undefined)?.tagName ?? ''}.${kind}`;
    const list = groups.get(key) ?? [];
    if (!list.includes(u)) { list.push(u); if ($card.find('img').length) withPhoto.set(key, (withPhoto.get(key) ?? 0) + 1); }
    groups.set(key, list);
  });
  // a product grid shows photos (some may still be loading); a list of priced links without photos is something else
  const best = [...groups.entries()].filter(([k, l]) => (withPhoto.get(k) ?? 0) >= l.length / 2).map(([, l]) => l).sort((a, b) => b.length - a.length)[0] ?? [];
  return best.length >= 3 ? best : [];
}

/** The URL without the given query parameters (a product's identity: no variant, view or sort). */
export function stripParams(u: string, ignored: ReadonlyArray<string>): string {
  try {
    const parsed = new URL(u);
    for (const p of ignored) parsed.searchParams.delete(p);
    parsed.search = parsed.searchParams.toString() ? `?${parsed.searchParams.toString()}` : '';
    return parsed.toString();
  } catch {
    return u;
  }
}

const blank = (url: string, platform: string): ScrapedItem => ({
  at: Date.now(), url, sourceWebsite: new URL(url).hostname, platform, name: null, sku: null, externalId: null, price: null, mrp: null, currency: null, category: null, brand: null, description: null,
  images: [], videos: [], detail: false, code: null, status: 'collected', error: null,
});

/**
 * The listing page as records. On Shopify the collection's `products.json` gives every product with its
 * variants, originals and description at once; elsewhere the product cards give a name and an image; links
 * alone give just the URL. The `detail` step (visiting each page) fills in the rest.
 */
export async function extractListingRecords(url: string, html: string, $: CheerioAPI, fetcher: Fetcher, profile?: SiteProfile | null): Promise<ExtractedRecords> {
  const listing = extractListing(url, html, $, profile);
  const { site } = siteConfigFor(url, profile);
  const exclude = compilePatterns(site.excludeUrlPatterns);
  let records: ScrapedItem[] = [];
  let source: ExtractedRecords['source'] = 'links-only';

  if (listing.platform === 'shopify' && site.shopify.useStoreFeeds) {
    // a market's country / language prefix (/en-ca/collections/x, 1.13.0): its feed gives that market's prices. A tag
    // page (/collections/x/<tag>) has no feed of its own and keeps its cards.
    const m = new URL(url).pathname.match(/^(\/[a-z]{2}(?:-[a-z]{2})?)?\/collections\/([^/?#]+)\/?$/i);
    const prefix = m?.[1] ?? '';
    const handle = m?.[2];
    if (handle) {
      const currency = shopifyCurrency(html);
      try {
        for (let page = 1; page <= 100; page++) { // up to 25,000 products; a short page ends it sooner
          const res = await fetcher.fetchPage(new URL(`${prefix}/collections/${handle}/products.json?limit=250&page=${page}`, url).toString());
          if (!res.ok) break;
          const products = (JSON.parse(res.body.toString()) as { products?: Array<Record<string, any>> }).products ?? [];
          for (const p of products) {
            const productUrl = normalizeUrl(`${prefix}/products/${p.handle}`, url);
            if (!productUrl || matchesAny(productUrl, exclude)) continue;
            const variants: Array<Record<string, any>> = Array.isArray(p.variants) ? p.variants : [];
            const prices = variants.map((v) => Number(v.price)).filter((n) => Number.isFinite(n));
            const compareAt = variants.map((v) => Number(v.compare_at_price)).filter((n) => Number.isFinite(n) && n > 0);
            const price = prices.length ? Math.min(...prices) : null;
            records.push({
              ...blank(productUrl, listing.platform),
              name: cleanText(p.title),
              sku: cleanText(variants.find((v) => v.sku)?.sku) ?? null,
              externalId: p.id !== undefined ? String(p.id) : null,
              price,
              mrp: compareAt.length && price !== null && Math.max(...compareAt) > price ? Math.max(...compareAt) : null,
              brand: cleanText(p.vendor) || null,
              stock: stockFromAvailable(variants.map((v) => v.available)),
              variants: shopifyVariants(p, false),
              currency,
              category: cleanText(p.product_type) || null,
              description: stripHtml(p.body_html),
              images: (Array.isArray(p.images) ? p.images : []).map((i: { src?: string }) => i.src).filter((s: unknown): s is string => typeof s === 'string'),
            });
          }
          if (products.length < 250) break;
        }
        if (records.length) source = 'shopify-collection-json';
      } catch { /* fall back to the cards */ }
    }
  }

  const covered = new Set(records.map((r) => r.url));
  const missing = listing.productUrls.filter((u) => !covered.has(u));
  /** listed address → the card's own link, for products matched by their last segment (that is the page that opens) */
  const cardLink = new Map<string, string>();
  if (missing.length) {
    // product cards: the anchor(s) pointing at each product URL give a name and an image
    const wanted = new Set(missing);
    // a listed product whose card links to another address of the same page (Purplle: the ItemList says /<slug>,
    // the cards /product/<slug>, and only the latter opens the product) is matched by the address's last segment
    const lastSegment = (u: string): string | null => { try { const { hostname, pathname } = new URL(u); const seg = pathname.split('/').filter(Boolean).pop(); return seg && seg.length >= 8 ? `${hostname}/${seg}` : null; } catch { return null; } };
    const bySlug = new Map<string, string>();
    for (const m of missing) { const k = lastSegment(m); if (k) bySlug.set(k, bySlug.has(k) ? '' : m); }
    const byUrl = new Map<string, ScrapedItem>();
    const brandOf = new Map<string, CardBrandCandidate | null>();
    /** how good each product's name source is so far (a later anchor of the same card can only improve it) */
    const nameRank = new Map<string, number>();
    /** products whose photo came from inside one of their own links (better than any other image in the card) */
    const photoFromLink = new Set<string>();
    $('a[href]').each((_, el) => {
      const href = $(el).attr('href');
      const raw = href ? normalizeUrl(href, url, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams }) : null;
      const found = raw ? stripParams(raw, site.productIdentityIgnoredParams) : null;
      const u = found && !wanted.has(found) ? (bySlug.get(lastSegment(found) ?? '') || found) : found;
      if (!u || !wanted.has(u)) return;
      // an empty colour swatch (PrestaShop: <a class="color" title="Off White">) links to the product but names a colour
      if (/\b(?:colou?r|swatch)/i.test($(el).attr('class') ?? '') && !cleanText($(el).text()) && !$(el).find('img').length) return;
      const rec = byUrl.get(u) ?? blank(u, listing.platform);
      if (found && u !== found && !cardLink.has(u)) { cardLink.set(u, found); rec.url = found; }
      const $a = $(el);
      // the card around the anchor: the configured card selector, else the nearest element carrying a product id, else the nearest block
      // (above the link: Lenskart's links carry the product id themselves)
      let $card = site.selectors.productList && $a.closest(site.selectors.productList).length ? $a.closest(site.selectors.productList) : $a.parent().closest(`${CARD_ID_ATTRS.map((x) => `[${x}]`).join(', ')}, li, article`).length ? $a.parent().closest(`${CARD_ID_ATTRS.map((x) => `[${x}]`).join(', ')}, li, article`) : $a.closest('div');
      // a block with neither a photo nor a price is not the card (plain <div> grids): the largest block around the link instead
      if (!site.selectors.productList && !$card.find('img').length && readCardPrices($, $card).price === null) {
        $card = cardAround($, $a, u, (h) => { const n = h ? normalizeUrl(h, url, { extraTrackingParams: site.extraTrackingParams, keepParams: site.keepParams }) : null; return n ? stripParams(n, site.productIdentityIgnoredParams) : null; });
      }
      // the product photo: prefer an image inside one of the product's links, else the first card image that is not a
      // sticker / badge / icon, and never one inside a button (quick view, add to cart: deodap.in's search cards); a
      // "button" around the product link itself is the card (FirstCry marks its links and photo boxes role="button")
      const notBadge = (_: number, im: any) => !/(?:^|[^a-z])(?:stickers?|badges?|icons?|logos?|flags?|ratings?|stars?)(?:[^a-z]|$)|\.svg(?:$|\?)/i.test(($(im).attr('src') ?? $(im).attr('data-src') ?? '') + ' ' + ($(im).attr('class') ?? '')) && !$(im).parents('button, [role="button"]').toArray().some((b) => b !== el && !$.contains(b, el));
      const $inLink = $a.find('img').filter(notBadge).first();
      const $img = $inLink.length ? $inLink : $card.find('img').filter(notBadge).first();
      // the name, best source first: the link's own title, the card's title, the text of a text-only title link, the
      // image's alt text (shops copy it wrongly: deodap.in's search cards all say one other product), the link text
      // (which often has buttons such as "Add to Compare" glued on)
      // a label or text that is a button ("Quick view") or about the product ("382 ratings": Amazon's rating link) is no name
      const nameLike = (v: string | null): string | null => (v && v.length <= 200 && /\p{L}{3}/u.test(v) && !CTA_TEXT.test(v) && !NOT_A_NAME.test(v) ? v : null);
      // a text-only link that also shows the price (Wix: "Classic Trench Coat", "Price", "$260.00"): its longest line is the name
      const lines = readCardPrices($, $a).price === null ? [] : $a.find('*').toArray().filter((e) => !$(e).children().length).map((e) => cleanText($(e).text()) ?? '');
      const linkText = lines.length ? lines.reduce((a, b) => (b.length > a.length ? b : a)) : cleanText($a.text());
      const name = [
        nameLike(cleanText($a.attr('title'))) ?? nameLike(cleanText($a.attr('aria-label'))) ?? nameLike(cleanText($a.find('[title]:not(img):not(source)').first().attr('title'))),
        nameLike(cleanText($card.attr('title'))),
        $a.find('img').length ? null : nameLike(linkText),
        // photo alt texts written for search engines: "Buy <name>-<Shop>" (Purplle), "<name> Online" (The Souled Store) give <name>
        cleanText($img.attr('alt'))?.replace(/^buy\s+/i, '').replace(/\s+online$/i, '').replace(new RegExp(`\\s*[-|]\\s*${new URL(url).hostname.replace(/^www\./, '').split('.')[0]}$`, 'i'), '') || null,
        cleanText($a.text()),
      ];
      const heading = $card.find('h1, h2, h3, h4').toArray().map((h) => cleanText($(h).text())).find((t) => t && t.length >= 10 && name[0]?.includes(t) && name[0] !== t);
      if (heading) name[0] = heading;
      const best = name.findIndex((v) => v);
      // a link to a section of the product's page ("Explore Nearby" → #explore-nearby) names it only when no other link does
      const rank = /#[A-Za-z][\w-]*$/.test(href ?? '') ? 0.5 : 5 - best;
      if (best >= 0 && rank > (nameRank.get(u) ?? 0)) { rec.name = name[best]!; nameRank.set(u, rank); }
      if (rec.price === null) {
        // not simply the first currency amount: a card also shows the struck-out list price and other offers
        const p = readCardPrices($, $card);
        if (p.price !== null) {
          rec.price = p.price;
          rec.currency ??= p.currency;
          if (rec.mrp === null) rec.mrp = p.mrp;
        }
      }
      if (!rec.sku) rec.sku = CARD_ID_ATTRS.map((x) => cleanText($card.attr(x))).find((v) => v) ?? null;
      // the card's brand line and its evidence; which ones count is decided for the whole page below
      if (!brandOf.get(u)) brandOf.set(u, cardBrandCandidate($, $card, rec.name, u));
      if ($img.length && (!rec.images.length || ($inLink.length && !photoFromLink.has(u)))) {
        const largest = pickLargest(parseSrcset($img.attr('srcset') ?? $img.attr('data-srcset')));
        const raw = largest?.url ?? $img.attr('data-src') ?? $img.attr('src');
        const img = raw ? normalizeImageUrl(raw, url) : null;
        if (img && !/^data:/.test(img)) { rec.images = [img]; if ($inLink.length) photoFromLink.add(u); }
      }
      byUrl.set(u, rec);
    });
    const cards = missing.map((u) => byUrl.get(u) ?? blank(u, listing.platform));
    const brands = acceptCardBrands(missing.map((u) => (byUrl.has(u) ? brandOf.get(u) ?? null : null)));
    cards.forEach((rec, i) => { if (!rec.brand && brands[i]) rec.brand = brands[i]!; });
    records = [...records, ...cards];
    if (source !== 'shopify-collection-json') source = [...byUrl.values()].some((r) => r.name || r.images.length || r.price !== null) ? 'cards' : 'links-only';
  }
  return { ...listing, productUrls: listing.productUrls.map((u) => cardLink.get(u) ?? u), records, source };
}
