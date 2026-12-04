import type { CheerioAPI } from 'cheerio';
import type { ScraperConfig } from '../config/schema.js';
import type { Fetcher } from '../http/fetcher.js';
import { StopCrawlError } from '../http/errors.js';
import { CONFIDENCE_REVIEW, type EvidenceMap, type FieldEvidence, type FieldSource, type ImageCandidate, type ParsedProduct, type ParsedProductFields, type Platform } from '../types.js';
import { imageIdentityKey } from '../images/resolution.js';
import { normalizeImageUrl } from '../url/normalize.js';
import { compilePatterns } from '../url/normalize.js';
import type { Logger } from '../util/logger.js';
import { adapterFor, runAdapter, type AdapterProduct } from './adapters/index.js';
import { collectHtmlImages, extractGenericFields, readSelector, type GenericValue } from './html.js';
import { selectProductImages } from './images.js';
import { shopifyHandleFromUrl } from './shopify.js';
import { extractBreadcrumbCategory, extractCanonical, extractJsonLd, extractOpenGraph, findJsonLdGroups, findJsonLdProducts, jsonLdGroupVariants, jsonLdProductInfo } from './structured.js';
import { parsePrice } from './text.js';
import { htmlReviews, myntraStateReviews, pickReviews, reviewPages } from './reviews.js';
import { countFrom, ratingFrom } from './stock.js';

export interface ParseProductContext {
  url: string;
  html: string;
  $: CheerioAPI;
  config: ScraperConfig;
  platform: Platform;
  fetcher?: Fetcher;
  log: Logger;
}

/** A value one source offers for a field, with how much it is trusted and where it was read. */
type Candidate<T> = { value: T; source: FieldSource; confidence: number; evidence: string | null };

/** Base trust per source. Structured, machine-readable sources rank above markup that was written for people. */
const TRUST: Record<FieldSource, number> = {
  selector: 0.95,
  shopify: 0.92,
  magento: 0.9,
  bigcommerce: 0.9,
  // Myntra's own page data: the same values the shop renders, and the whole gallery
  myntra: 0.92,
  // Flipkart's, Nykaa's, Meesho's and Nykaa Fashion's own page data (their MRP; Nike India's name, brand and photos)
  flipkart: 0.92,
  nykaa: 0.92,
  meesho: 0.92,
  nykaafashion: 0.92,
  opencart: 0.9,
  prestashop: 0.9,
  hikashop: 0.9,
  virtuemart: 0.9,
  'json-ld': 0.9,
  woocommerce: 0.88,
  canonical: 0.95,
  microdata: 0.7,
  breadcrumb: 0.7,
  og: 0.6,
  label: 0.6,
  semantic: 0.55,
  url: 0.5,
  title: 0.35,
};

function cand<T>(value: T | null | undefined, source: FieldSource, evidence: string | null = null, confidence = TRUST[source]): Candidate<T> | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  if (typeof value === 'number' && !Number.isFinite(value)) return null;
  return { value, source, confidence, evidence };
}

function fromGeneric<T>(g: GenericValue<T> | null, confidence?: number): Candidate<T> | null {
  return g ? cand(g.value, g.source, g.evidence, confidence) : null;
}

/** The brand name inside a byline sentence; null when nothing is left. */
export function cleanBrandByline(text: string): string | null {
  const s = text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:visit the|brand\s*[:\-]|by)\s+/i, '')
    .replace(/\s+(?:store|brand store|official store)$/i, '')
    .trim();
  return s ? s : null;
}

/** The best candidate: highest confidence, earlier offered wins a tie. */
function pick<T>(...cands: Array<Candidate<T> | null>): Candidate<T> | null {
  let best: Candidate<T> | null = null;
  for (const c of cands) if (c && (!best || c.confidence > best.confidence)) best = c;
  return best;
}

/**
 * Extract product fields and image candidates from a product detail page. Every source that knows a field
 * offers a candidate; the most trusted one is kept and its provenance recorded, so nothing is invented and
 * every cell can say where it came from. Configured selectors → the platform adapter (Shopify, WooCommerce,
 * Magento, BigCommerce) → JSON-LD → OpenGraph → generic markup, in that order of trust. An adapter that fails
 * or finds nothing simply drops out of the merge.
 */
export async function parseProductPage(ctx: ParseProductContext): Promise<ParsedProduct> {
  const { $, url, html, config, platform, log } = ctx;
  const site = config.site;
  const sources: string[] = [];
  const candidates: ImageCandidate[] = [];
  const excludePatterns = compilePatterns(config.images.excludePatterns);
  let order = 0;
  const addCandidate = (raw: string | null | undefined, source: ImageCandidate['source'], alt: string | null, width: number | null, gallery: boolean): void => {
    if (!raw) return;
    const normalised = normalizeImageUrl(raw, url);
    if (!normalised) return;
    if (excludePatterns.some((re) => re.test(normalised))) return;
    candidates.push({ url: normalised, alt, source, width, order: order++, gallery });
  };

  // 1. Configured selectors (only present after inspecting the site).
  const sel = site.selectors;
  const selText = (key: keyof typeof sel): Candidate<string> | null => cand(readSelector($, sel[key] as string | undefined), 'selector', sel[key] ? String(sel[key]) : null);
  const selName = selText('name');
  const selSku = selText('sku');
  const selCurrency = selText('currency');
  const selDescription = selText('description');
  const selCategory = selText('category');
  // a brand byline is often a sentence around the name: "Visit the MEENAZ Store", "Brand: Rubans", "by Aurum"
  const selBrandRaw = selText('brand');
  const bylineBrand = selBrandRaw ? cleanBrandByline(selBrandRaw.value) : null;
  const selBrand = selBrandRaw && bylineBrand ? { ...selBrandRaw, value: bylineBrand } : null;
  // the rating line (Amazon: #acrPopover title="3.8 out of 5 stars", #acrCustomerReviewText "(382)")
  const attrOrText = (selector: string | undefined) => { if (!selector) return null; const e = $(selector).first(); return e.length ? e.attr('title') ?? e.attr('aria-label') ?? e.text() : null; };
  const ratingText = attrOrText(sel.rating);
  const ratingMatch = ratingText?.match(/(\d+(?:[.,]\d+)?)\s*(?:out of|\/)\s*(\d+)/i) ?? ratingText?.match(/(\d+(?:[.,]\d+)?)/);
  const selRating = cand(ratingMatch ? ratingFrom(ratingMatch[1]!.replace(',', '.'), ratingMatch[2]) : null, 'selector', sel.rating ?? null);
  const countMatch = attrOrText(sel.reviewCount)?.match(/\d[\d,]*/);
  const selReviewCount = cand(countMatch ? countFrom(Number(countMatch[0].replace(/,/g, ''))) : null, 'selector', sel.reviewCount ?? null);
  const selPriceParsed = parsePrice(readSelector($, sel.price));
  const selMrpParsed = parsePrice(readSelector($, sel.mrp));
  if ([selName, selSku, selCurrency, selDescription, selCategory, selBrand].some(Boolean) || selPriceParsed.price !== null) sources.push('selectors');
  if (sel.galleryImages || sel.gallery) {
    const fromSelectors = collectHtmlImages($, url, { explicitSelector: sel.galleryImages, scope: sel.galleryImages ? undefined : sel.gallery, gallery: true, excludePatterns, startOrder: order });
    for (const c of fromSelectors) {
      candidates.push({ ...c, source: 'selector' });
      order = Math.max(order, c.order + 1);
    }
    if (fromSelectors.length) sources.push('gallery-selector');
  }

  // 2. The platform adapter: embedded product data, then the platform's public product endpoint when the page gave no images.
  const adapter = adapterFor(platform);
  let pl: AdapterProduct | null = null;
  const plSource: FieldSource = adapter?.fieldSource ?? 'semantic';
  if (adapter) {
    pl = runAdapter(adapter, { url, html, $ }, (err) => log.debug({ platform, err: err.message }, 'platform adapter failed; reading the page generically'));
    if (pl) sources.push(`${adapter.id}:${pl.source}`);
    const wantsEndpoint = platform !== 'shopify' || site.shopify.useProductJsonEndpoint;
    if (adapter.nativeProductEndpoint && adapter.parseNativeProduct && wantsEndpoint && ctx.fetcher && (!pl || pl.images.length === 0)) {
      const jsonUrl = adapter.nativeProductEndpoint(url);
      if (jsonUrl) {
        try {
          const res = await ctx.fetcher.fetchPage(jsonUrl, 'application/json');
          if (res.ok && !res.blockedByRobots) {
            const parsed = adapter.parseNativeProduct(res.body.toString('utf8'));
            if (parsed) {
              pl = mergeAdapterProducts(pl, parsed);
              sources.push(`${adapter.id}:${parsed.source}`);
            }
          } else {
            log.debug({ jsonUrl, status: res.status }, 'platform product endpoint not available');
          }
        } catch (err) {
          if (err instanceof StopCrawlError) throw err;
          log.debug({ jsonUrl, err: (err as Error).message }, 'platform product endpoint fetch failed');
        }
      }
    }
    if (pl) for (const img of pl.images) addCandidate(img.url, img.source, img.alt, img.width, true);
  }
  const plEv = (key: string) => (pl && adapter ? `${adapter.id} ${pl.source} ${key}` : null);

  // 3. JSON-LD.
  const jsonLdNodes = extractJsonLd($);
  const jsonLdProducts = findJsonLdProducts(jsonLdNodes).map(jsonLdProductInfo);
  // a ProductGroup (one product, its variants inside) stands in for a Product when there is none
  const group = findJsonLdGroups(jsonLdNodes)[0] ?? null;
  const groupVariants = group ? jsonLdGroupVariants(group) : [];
  const groupInfo = group ? jsonLdProductInfo(group) : null;
  const variantPrices = groupVariants.map((v) => v.price).filter((p): p is number => p !== null);
  const ld = jsonLdProducts[0] ?? (groupInfo ? {
    ...groupInfo,
    price: groupInfo.price ?? (variantPrices.length ? Math.min(...variantPrices) : null),
    stock: groupInfo.stock ?? (groupVariants.some((v) => v.stock === 'in stock') ? 'in stock' : (groupVariants.find((v) => v.stock)?.stock as typeof groupInfo.stock) ?? null),
  } : null);
  if (ld) {
    sources.push('json-ld');
    for (const img of ld.images) addCandidate(img.url, 'json-ld', img.alt, img.width, true);
  }

  // 4. OpenGraph.
  const og = extractOpenGraph($);
  if (og.images.length) sources.push('og');
  for (const img of og.images) addCandidate(img, 'og:image', null, null, true);

  // 5. Generic markup (microdata, semantic markup, label/value text inside the product region). A whole-page
  //    <img> scan also picks up "recommended" / "recently viewed" products; with images.genericScan = false it
  //    only runs when nothing structured gave an image (a configured gallery scope is always scanned).
  const generic = extractGenericFields($);
  // Structured data often names only the main photo while the page shows the whole gallery. With a single known
  // photo the page is scanned too; the image scorer keeps a find only when it is clearly this product's (named like
  // the known photo, carrying its SKU, or described by its name), so recommendations stay out.
  const knownPhotos = new Set(candidates.map((c) => imageIdentityKey(c.url))).size;
  const scanPage = Boolean(sel.gallery) || knownPhotos <= 1 || config.images.genericScan;
  const genericImages = scanPage ? collectHtmlImages($, url, { scope: sel.gallery, gallery: Boolean(sel.gallery), excludePatterns, startOrder: order }) : [];
  if (genericImages.length) sources.push('html');
  candidates.push(...genericImages);

  // Merge: the most trusted candidate per field.
  const name = pick(selName, cand(pl?.name, plSource, plEv('title')), cand(ld?.name, 'json-ld', 'Product.name'), cand(sellingTitle(og.title), 'og', 'og:title'), fromGeneric(generic.name));
  const sku = pick(selSku, cand(pl?.sku, plSource, plEv('sku')), cand(ld?.sku, 'json-ld', 'Product.sku'), fromGeneric(generic.sku));
  const brand = pick(selBrand, cand(pl?.brand, plSource, plEv('brand / vendor')), cand(ld?.brand, 'json-ld', 'Product.brand'), fromGeneric(generic.brand));
  const category = pick(selCategory, cand(pl?.category, plSource, plEv('category / product_type')), cand(ld?.category, 'json-ld', 'Product.category'), cand(extractBreadcrumbCategory($, jsonLdNodes, { name: name?.value ?? null, url }), 'breadcrumb', 'BreadcrumbList / breadcrumbs'));
  const price = pick(cand(selPriceParsed.price, 'selector', sel.price ?? null), cand(pl?.price, plSource, plEv('price')), cand(ld?.price, 'json-ld', 'Product.offers.price'), cand(og.priceAmount, 'og', 'product:price:amount'), fromGeneric(generic.price));
  // a struck-out amount inside the product region is good evidence of a list price (0.65: kept, not flagged)
  let mrp = pick(cand(selMrpParsed.price, 'selector', sel.mrp ?? null), cand(pl?.mrp, plSource, plEv('compare-at / old price')), fromGeneric(generic.mrp, generic.mrp?.source === 'semantic' ? 0.65 : undefined));
  // an "MRP" that is not above the current price is not a list price
  if (mrp && price && mrp.value <= price.value) mrp = null;
  // a struck-out amount shown beside another price is that price's list price (a "bought together" bundle), not this
  // product's; only for an MRP read from that markup: the shop's own data (selector, platform) is about this product
  if (mrp && price && generic.mrp && mrp.source === generic.mrp.source && mrp.value === generic.mrp.value && generic.mrpBeside != null && generic.mrpBeside !== price.value) mrp = null;
  const currency = pick(selCurrency, cand(selPriceParsed.currency, 'selector', sel.price ? `${sel.price} (symbol)` : null), cand(ld?.currency, 'json-ld', 'Product.offers.priceCurrency'), cand(og.priceCurrency, 'og', 'product:price:currency'), cand(pl?.currency, plSource, plEv('currency')), cand(adapter?.currency?.(html, $), plSource, adapter ? `${adapter.id} shop currency` : null), fromGeneric(generic.currency));
  const description = pick(selDescription, cand(pl?.description, plSource, plEv('description')), cand(ld?.description, 'json-ld', 'Product.description'), cand(og.description, 'og', 'og:description', 0.5), fromGeneric(generic.description));
  const externalId = pick(cand(pl?.externalId, plSource, plEv('id')), cand(ld?.productId, 'json-ld', 'Product.productID / @id'));
  const handle = pick(cand(pl?.handle, plSource, plEv('handle')), cand(shopifyHandleFromUrl(url), 'url', '/products/<handle>', 0.7), cand(slugFromUrl(url), 'url', 'last URL segment', 0.4));
  const stock = pick(cand(pl?.stock, plSource, plEv('available')), cand(ld?.stock, 'json-ld', 'Product.offers.availability'), fromGeneric(generic.stock));
  const rating = pick(selRating, cand(pl?.rating, plSource, plEv('rating')), cand(ld?.rating, 'json-ld', 'Product.aggregateRating.ratingValue'), fromGeneric(generic.rating));
  const reviewCount = pick(selReviewCount, cand(pl?.reviewCount, plSource, plEv('ratings count')), cand(ld?.reviewCount, 'json-ld', 'Product.aggregateRating.reviewCount'), fromGeneric(generic.reviewCount));
  const canonical = pick(cand(extractCanonical($, url), 'canonical', 'link[rel=canonical]'), cand(og.url, 'og', 'og:url'));

  const fields: ParsedProductFields = {
    name: name?.value ?? null,
    sku: sku?.value ?? null,
    external_id: externalId?.value ?? null,
    handle: handle?.value ?? null,
    category: category?.value ?? null,
    brand: brand?.value ?? null,
    price: price?.value ?? null,
    mrp: mrp?.value ?? null,
    currency: currency?.value ?? null,
    description: description?.value ?? null,
    canonical_url: canonical?.value ?? null,
    stock: stock?.value ?? null,
    rating: rating?.value ?? null,
    review_count: reviewCount?.value ?? null,
  };

  const evidence: EvidenceMap = {};
  const record = (key: keyof ParsedProductFields, c: Candidate<string | number> | null): void => {
    if (c) evidence[key] = { value: c.value, source: c.source, confidence: c.confidence, evidence: c.evidence } satisfies FieldEvidence;
  };
  record('name', name);
  record('sku', sku);
  record('external_id', externalId);
  record('handle', handle);
  record('category', category);
  record('brand', brand);
  record('price', price);
  record('mrp', mrp);
  record('currency', currency);
  record('description', description);
  record('canonical_url', canonical);
  record('stock', stock);
  record('rating', rating);
  record('review_count', reviewCount);

  // Missing essentials, or values read from weak markup, are for a person to check. Nothing is invented.
  const needsReview: Array<keyof ParsedProductFields> = [];
  for (const key of ['name', 'price'] as const) if (fields[key] === null) needsReview.push(key);
  for (const key of ['name', 'sku', 'price', 'mrp', 'currency', 'category', 'brand', 'description'] as const) {
    const e = evidence[key];
    if (e && e.confidence < CONFIDENCE_REVIEW && !needsReview.includes(key)) needsReview.push(key);
  }

  const images = selectProductImages(candidates, {
    platform,
    maxImages: config.limits.maxImagesPerProduct,
    upgradeThumbnails: config.images.upgradeThumbnails,
    relation: { name: fields.name, sku: fields.sku, handle: fields.handle, externalId: fields.external_id },
    pageUrl: url,
  });

  // variants: the platform's own data first, then the ProductGroup
  const variants = pl?.variants?.length ? pl.variants : groupVariants;
  // reviews: the main product's JSON-LD, the page's own review cards or Myntra's page data, whichever shows more
  const reviews = pickReviews([ld?.reviews ?? [], ...htmlReviews($, url), myntraStateReviews(html)]);

  return { fields, variants, reviews, reviewPages: reviewPages($, html, url), images, platform, sources, evidence, needsReview };
}

/** The endpoint's data completes the page's: page values win where both know a field, the endpoint's images win when the page had none. */
function mergeAdapterProducts(a: AdapterProduct | null, b: AdapterProduct): AdapterProduct {
  if (!a) return b;
  return {
    ...b,
    ...Object.fromEntries(Object.entries(a).filter(([k, v]) => k !== 'images' && k !== 'source' && v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0))),
    images: a.images.length ? a.images : b.images,
    source: a.source,
  };
}

/** "Buy <name> Online at Bewakoof" / "Buy <name> Online" (The Souled Store): a title written for search engines → "<name>". */
function sellingTitle(title: string | null | undefined): string | null | undefined {
  return title?.replace(/^Buy\s+(.+?)\s+Online(?:\s+(?:at|on|in|from)\b.*)?$/i, '$1');
}

function slugFromUrl(url: string): string | null {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return parts.length ? decodeURIComponent(parts[parts.length - 1]!) : null;
  } catch {
    return null;
  }
}
