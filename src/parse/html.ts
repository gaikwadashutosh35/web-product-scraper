import type { CheerioAPI } from 'cheerio';
import { countFrom, ratingFrom, stockFromSchema } from './stock.js';
import type { Element } from 'domhandler';
import type { ImageCandidate, ImageSource } from '../types.js';
import { looksLikeNonHtmlResource, normalizeImageUrl } from '../url/normalize.js';
import { parseSrcset } from './srcset.js';
import { cleanText, parsePrice } from './text.js';

/**
 * Generic HTML image extraction, used on every platform as a complement to structured data.
 * Lazy-loading attributes are read in the order required by the specification.
 */

const LAZY_ATTRS: Array<[string, ImageSource]> = [
  ['src', 'src'],
  ['data-src', 'data-src'],
  ['data-lazy-src', 'data-lazy-src'],
  ['data-original', 'data-original'],
  ['data-zoom-image', 'data-zoom-image'],
  ['data-large_image', 'data-large_image'],
  ['data-image', 'other'],
  ['data-full', 'other'],
  ['data-zoom', 'other'],
  ['data-hires', 'other'],
];
const SRCSET_ATTRS: Array<[string, ImageSource]> = [
  ['srcset', 'srcset'],
  ['data-srcset', 'data-srcset'],
  ['data-lazy-srcset', 'data-srcset'],
];

const NON_PRODUCT_URL = /(?:^|[/_.-])(?:logo|logos|icon|icons|sprite|badge|badges|payment|payments|banner|banners|placeholder|loading|loader|spinner|flag|avatar|pixel|tracking|favicon|arrow|star|stars|rating|cart|search|social|facebook|instagram|whatsapp|twitter|youtube|pinterest|paypal|visa|mastercard|amex|upi|razorpay|trust|secure|guarantee|shipping|delivery|return|swatch|blank|transparent|1x1|spacer|newsletter|popup)(?:[/_.-]|$)/i;
const IMAGE_FILE = /\.(?:jpe?g|png|webp|gif|avif|jfif)(?:$|[?#])/i;

export function isLikelyNonProductImage(url: string, el?: Element, $?: CheerioAPI, extra: ReadonlyArray<RegExp> = []): string | null {
  if (/^data:/i.test(url)) return 'data-uri';
  if (/\.svg(?:$|[?#])/i.test(url)) return 'svg';
  if (NON_PRODUCT_URL.test(url)) return 'url-pattern';
  if (extra.some((re) => re.test(url))) return 'config-exclude';
  if (el && $) {
    const $el = $(el);
    const w = Number($el.attr('width'));
    const h = Number($el.attr('height'));
    if ((w > 0 && w < 120) || (h > 0 && h < 120)) return 'tiny-dimensions';
    const cls = `${$el.attr('class') ?? ''} ${$el.attr('id') ?? ''} ${$el.parent().attr('class') ?? ''}`;
    if (/\b(?:logo|icon|badge|sticker|payment|banner|avatar|flag|sprite)\b/i.test(cls)) return 'class-pattern';
    if ($el.closest('header, footer, nav, [role="navigation"], [class*="header"], [class*="footer"], [class*="menu"], [class*="cookie"], [class*="announcement"]').length)
      return 'outside-main-content';
    if ($el.closest(RECOMMENDATION_SELECTOR).length) return 'recommendation';
  }
  return null;
}

/** Blocks that show other products: never a source of this product's photos. */
export const RECOMMENDATION_SELECTOR =
  '[class*="related"], [class*="recommend"], [class*="similar"], [class*="also-"], [class*="alsobought"], [class*="recently"], [class*="upsell"], [class*="cross-sell"], [class*="crosssell"], [class*="bought-together"], [class*="sponsored"], [class*="you-may"], [class*="youmay"], ' +
  '[id*="related"], [id*="recommend"], [id*="similar"], [id*="recently"], [id*="upsell"], [id*="cross-sell"], [id*="bought-together"], [id*="you-may"], [id*="sponsored"], ' +
  '[data-testid*="recommend"], [data-testid*="related"], [data-testid*="similar"], [data-testid*="recently"], [aria-label*="recommend" i], [aria-label*="similar" i], [aria-label*="related" i]';

/** A photo inside a link to another page is that page's card (PrestaShop's carousel); a link to the image file itself, or to this page, is not. */
function linksToOtherPage(href: string | undefined, pageUrl: string): boolean {
  if (!href) return false;
  try {
    const t = new URL(href, pageUrl);
    return /^https?:$/.test(t.protocol) && t.pathname !== new URL(pageUrl).pathname && !looksLikeNonHtmlResource(t.href);
  } catch {
    return false;
  }
}

/** `url(...)` values of an inline `background-image` (or the common data attributes lazy loaders use for it). */
export function backgroundImageUrls($el: ReturnType<CheerioAPI>): string[] {
  const out: string[] = [];
  const style = $el.attr('style') ?? '';
  for (const m of style.matchAll(/background(?:-image)?\s*:[^;]*?url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) out.push(m[2]!);
  for (const attr of ['data-bg', 'data-background', 'data-background-image', 'data-bg-src']) {
    const v = $el.attr(attr);
    if (v && !/^data:/i.test(v)) out.push(v.replace(/^url\((['"]?)(.*)\1\)$/, '$2'));
  }
  return out;
}

export interface CollectHtmlImagesOptions {
  /** Restrict scanning to this container (e.g. the product gallery). */
  scope?: string;
  /** Explicit image elements (img, source or a[href]) to read; overrides scanning. */
  explicitSelector?: string;
  startOrder?: number;
  /** Mark results as gallery images (true when a scope / explicit selector is configured). */
  gallery?: boolean;
  excludePatterns?: ReadonlyArray<RegExp>;
}

export function collectHtmlImages($: CheerioAPI, baseUrl: string, opts: CollectHtmlImagesOptions = {}): ImageCandidate[] {
  const out: ImageCandidate[] = [];
  let order = opts.startOrder ?? 0;
  const gallery = opts.gallery ?? Boolean(opts.scope || opts.explicitSelector);
  // an explicit selector or scope was chosen by a person for this site: trust it, do not second-guess its context
  const trusted = Boolean(opts.explicitSelector || opts.scope);
  const push = (raw: string | undefined, source: ImageSource, alt: string | null, width: number | null, el?: Element, height: number | null = null): void => {
    if (!raw) return;
    const url = normalizeImageUrl(raw, baseUrl);
    if (!url) return;
    const why = isLikelyNonProductImage(url, el, $, opts.excludePatterns) ?? (el && linksToOtherPage($(el).closest('a[href]').attr('href'), baseUrl) ? 'recommendation' : null);
    if (why && !(trusted && (why === 'outside-main-content' || why === 'recommendation'))) return;
    out.push({ url, alt, source, width, height, order: order++, gallery });
  };
  const dim = ($el: ReturnType<CheerioAPI>, attr: 'width' | 'height'): number | null => {
    const n = Number(String($el.attr(attr) ?? '').replace(/px$/i, ''));
    return n > 0 ? n : null;
  };

  const selector = opts.explicitSelector ?? (opts.scope ? `${opts.scope} img, ${opts.scope} source, ${opts.scope} a[href], ${opts.scope} [style*="background"], ${opts.scope} [data-bg], ${opts.scope} [data-background-image]` : 'img, picture source, [style*="background-image"], [data-bg], [data-background-image]');
  $(selector).each((_, el) => {
    const $el = $(el);
    const tag = (el as Element).tagName?.toLowerCase();
    if (tag === 'a') {
      const href = $el.attr('href');
      if (href && IMAGE_FILE.test(href)) push(href, 'link', cleanText($el.attr('title')) ?? cleanText($el.find('img').attr('alt')), null, el as Element);
      return;
    }
    if (tag !== 'img' && tag !== 'source') {
      // an element with a CSS background image (hero / zoom containers); nested <img> are handled on their own
      for (const u of backgroundImageUrls($el)) push(u, 'css-background', cleanText($el.attr('title')) ?? cleanText($el.attr('aria-label')), dim($el, 'width'), el as Element, dim($el, 'height'));
      return;
    }
    // a <source> inside <picture> borrows the alt text and dimensions of the <img> it stands in for
    const $img = tag === 'source' ? $el.closest('picture').find('img').first() : $el;
    const alt = cleanText($img.attr('alt')) ?? cleanText($el.attr('title')) ?? cleanText($img.attr('title'));
    const width = dim($img, 'width');
    const height = dim($img, 'height');
    for (const [attr, source] of SRCSET_ATTRS) {
      for (const c of parseSrcset($el.attr(attr))) push(c.url, source, alt, c.width ?? width, el as Element, height);
    }
    for (const [attr, source] of LAZY_ATTRS) {
      const v = $el.attr(attr);
      if (v && !v.includes(' ')) push(v, source, alt, width, el as Element, height);
    }
  });
  return out;
}

/** A value read from plain markup, with where it came from so it can be scored and explained. */
export interface GenericValue<T> {
  value: T;
  /** 'microdata' (itemprop), 'semantic' (h1 / region), 'label' (text next to "SKU:", "MRP" …), 'title' (<title>/meta) */
  source: 'microdata' | 'semantic' | 'label' | 'title';
  evidence: string;
}

export interface GenericFields {
  name: GenericValue<string> | null;
  sku: GenericValue<string> | null;
  brand: GenericValue<string> | null;
  price: GenericValue<number> | null;
  /** A struck-out / "MRP" / "was" amount on the page, always kept apart from the current price. */
  mrp: GenericValue<number> | null;
  /** The price shown beside that struck-out amount, when there is one close by: the list price belongs to it. */
  mrpBeside?: number | null;
  currency: GenericValue<string> | null;
  description: GenericValue<string> | null;
  stock: GenericValue<string> | null;
  rating: GenericValue<number> | null;
  reviewCount: GenericValue<number> | null;
}

/** The part of the page that describes the product itself, so reviews and recommendations are not read as its data
 * (a listing card of another product is not it either: Bewakoof's recommendations are "product-card" sections). */
export function productRegion($: CheerioAPI): { $root: ReturnType<CheerioAPI>; evidence: string } {
  for (const sel of ['[itemscope][itemtype*="schema.org/Product"]', 'main [class*="product"]:not([class*="related"]):not([class*="recommend"]):not([class*="card"])', '#product', '.product-detail, .product-details, .product__info-wrapper, .product-single', 'main', 'article']) {
    const el = $(sel).first();
    if (el.length && el.text().trim().length > 40) return { $root: el, evidence: sel };
  }
  const body = $('body');
  return body.length ? { $root: body, evidence: 'body' } : { $root: $.root(), evidence: 'document' };
}

/** The region's text with a space between elements, so "…₹2,499SKU: GP-1…" cannot glue values together. */
function regionText($root: ReturnType<CheerioAPI>): string {
  const parts: string[] = [];
  const walk = (node: { type: string; data?: string; children?: unknown[] }): void => {
    if (node.type === 'text' && node.data) parts.push(node.data);
    else if (node.type === 'script' || node.type === 'style') return;
    else if (Array.isArray(node.children)) for (const c of node.children as Array<{ type: string; data?: string; children?: unknown[] }>) walk(c);
  };
  $root.each((_, el) => walk(el as unknown as { type: string; data?: string; children?: unknown[] }));
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

const STRIKE_SELECTOR = 'del, s, strike, [style*="line-through"], [class*="strike"], [class*="line-through"], [class*="compare"], [class*="was-price"], [class*="old-price"], [class*="regular-price"], [class*="list-price"], [class*="text-price"], [class*="mrp" i]';
// "SKU: AB-123", "Item model number : B0BMX", "Style code # 7712" — a separator is required and the value must carry a digit, so
// prose such as "Model number" is never taken as a code
const LABEL_VALUE = /\b(SKU|Item code|Product code|Style code|Style no\.?|Model(?: number| no\.?)?|Item model number|Item no\.?|Article(?: number| no\.?)?)\s*[:#]\s*([A-Za-z0-9][A-Za-z0-9._\/-]{2,40})/i;
const MRP_LABEL = /\b(?:MRP|M\.R\.P\.?|List price|Was|Regular price|Compare at)\b[^\d₹$€£]{0,20}((?:₹|Rs\.?|INR|\$|€|£)?\s?\d[\d,]*(?:\.\d+)?)/i;

const SHOWN_AMOUNT = /(?:₹|Rs\.?|INR|\$|€|£)\s?\d[\d,]*(?:\.\d+)?/;

/** The price shown beside a struck-out amount: the first amount with a currency sign, outside struck-out elements,
 * in the nearest small block around it (null when there is none close by). */
function shownBeside($: CheerioAPI, el: Element): number | null {
  let $block = $(el).parent();
  for (let up = 0; up < 4 && $block.length; up++, $block = $block.parent()) {
    const $copy = $block.clone();
    $copy.find(STRIKE_SELECTOR).remove();
    // a space between elements: "₹699" + "41% OFF" (Bewakoof) is not "₹69941"
    const text = regionText($copy);
    if (text.length > 300) return null; // a whole section: too far to say which price it belongs to
    const m = SHOWN_AMOUNT.exec(text);
    if (m) return parsePrice(m[0]).price;
  }
  return null;
}

function val<T>(value: T | null | undefined, source: GenericValue<T>['source'], evidence: string): GenericValue<T> | null {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '') ? null : { value, source, evidence };
}

/**
 * Microdata, semantic markup and label/value text inside the product region. Used on every platform after
 * the structured sources; each value says where it was read so the merge step can score it.
 */
export function extractGenericFields($: CheerioAPI): GenericFields {
  const { $root, evidence: region } = productRegion($);
  const inRegion = (sel: string) => $root.find(sel).first();
  const text = regionText($root);

  // name
  const h1 = $('h1').first();
  const name =
    val(cleanText(inRegion('[itemprop="name"]').attr('content') ?? inRegion('[itemprop="name"]').text()), 'microdata', `${region} [itemprop=name]`) ??
    val(cleanText(h1.text()), 'semantic', 'h1') ??
    val(cleanText($('title').first().text()), 'title', 'title');

  // sku: microdata, data attributes on the region, then a visible "SKU: XYZ" label
  const skuAttr = ['data-sku', 'data-product-sku', 'data-product-id', 'data-asin', 'data-id'].map((a) => ({ a, v: cleanText($root.attr(a)) })).find((x) => x.v);
  const skuLabel = LABEL_VALUE.exec(text);
  const sku =
    val(cleanText(inRegion('[itemprop="sku"]').attr('content') ?? inRegion('[itemprop="sku"]').text()), 'microdata', `${region} [itemprop=sku]`) ??
    (skuAttr ? val(skuAttr.v, 'semantic', `${region}[${skuAttr.a}]`) : null) ??
    (skuLabel && /\d/.test(skuLabel[2]!) ? val(skuLabel[2]!, 'label', `"${skuLabel[1]}:" in ${region}`) : null);

  // brand
  const brandEl = inRegion('[itemprop="brand"]');
  const brand =
    val(cleanText(brandEl.find('[itemprop="name"]').first().text() || brandEl.attr('content') || brandEl.text()), 'microdata', `${region} [itemprop=brand]`) ??
    val(cleanText($('meta[property="product:brand"], meta[property="og:brand"]').attr('content')), 'title', 'meta product:brand');

  // current price: microdata first, then the price element of the region
  const priceEl = inRegion('[itemprop="price"]');
  const microPrice = parsePrice(priceEl.attr('content') ?? priceEl.text());
  // a price is named by its class, or on apps with hashed class names by a test id / label ("selling-price");
  // struck-out and list prices are never the current price
  const PRICE_NAMED = '[class*="price"], [data-testid*="price" i], [data-test*="price" i], [data-qa*="price" i], [data-cy*="price" i], [aria-label*="price" i]';
  const LIST_NAMED = /mrp|was|old|list|regular|compare|previous|strike|original/i;
  const priceCandidates = $root
    .find(PRICE_NAMED)
    .not(STRIKE_SELECTOR)
    .filter((_, el) => $(el).find(STRIKE_SELECTOR).length === 0 && $(el).children().length <= 2)
    .filter((_, el) => !LIST_NAMED.test(`${$(el).attr('data-testid') ?? ''} ${$(el).attr('data-test') ?? ''} ${$(el).attr('aria-label') ?? ''}`));
  let semanticPrice: GenericValue<number> | null = null;
  let semanticCurrency = null as string | null;
  priceCandidates.each((_, el) => {
    if (semanticPrice) return;
    const p = parsePrice($(el).text());
    const name = $(el).attr('data-testid') ? `[data-testid=${$(el).attr('data-testid')}]` : `.${($(el).attr('class') ?? '').split(/\s+/)[0]}`;
    if (p.price !== null) { semanticPrice = { value: p.price, source: 'semantic', evidence: `${region} ${name}` }; semanticCurrency = p.currency; }
  });
  const price = val(microPrice.price, 'microdata', `${region} [itemprop=price]`) ?? semanticPrice;

  // mrp: a struck-out amount, or an amount next to an MRP-style label; must be above the current price when both exist
  let mrp: GenericValue<number> | null = null;
  let mrpBeside: number | null = null;
  const othersMrp = new Set<number>();
  $root.find(STRIKE_SELECTOR).each((_, el) => {
    if (mrp) return;
    const p = parsePrice($(el).text());
    // a struck-out amount shown beside another price belongs to that price: a "bought together" bundle (₹597, was
    // ₹1,097 on Decathlon India) is not this product's list price
    const beside = shownBeside($, el);
    if (beside !== null && price !== null && beside !== price.value) { if (p.price !== null) othersMrp.add(p.price); return; }
    if (p.price !== null && (price === null || p.price > price.value)) mrpBeside = beside;
    if (p.price !== null && (price === null || p.price > price.value)) mrp = { value: p.price, source: 'semantic', evidence: `${region} ${el.tagName}${$(el).attr('class') ? '.' + ($(el).attr('class') ?? '').split(/\s+/)[0] : ''}` };
  });
  if (!mrp) {
    const m = MRP_LABEL.exec(text);
    const p = m ? parsePrice(m[1]) : { price: null, currency: null };
    // the label's amount may be one the loop above already gave to another product's price (a carousel card's "Regular price")
    if (p.price !== null && !othersMrp.has(p.price) && (price === null || p.price > price.value)) mrp = { value: p.price, source: 'label', evidence: `MRP label in ${region}` };
  }

  const currency =
    val(cleanText(inRegion('[itemprop="priceCurrency"]').attr('content') ?? inRegion('[itemprop="priceCurrency"]').text()), 'microdata', `${region} [itemprop=priceCurrency]`) ??
    val(microPrice.currency, 'microdata', `${region} [itemprop=price]`) ??
    // the currency of the amount that was taken as the price, not of whatever price-named element comes first
    (semanticPrice ? val(semanticCurrency, 'semantic', `${region} price symbol`) : null);

  // description: only from the product region, never from reviews / recommendations
  const description =
    val(cleanText(inRegion('[itemprop="description"]').text()), 'microdata', `${region} [itemprop=description]`) ??
    val(cleanText(inRegion('[class*="description"]:not([class*="short"])').text()), 'semantic', `${region} [class*=description]`) ??
    val(cleanText($('meta[name="description"]').attr('content')), 'title', 'meta description');

  // stock and rating: microdata only (itemprop availability / aggregateRating), never guessed from words on the page
  const availEl = inRegion('[itemprop="availability"]');
  const stock = val(stockFromSchema(availEl.attr('href') ?? availEl.attr('content') ?? availEl.text()), 'microdata', `${region} [itemprop=availability]`);
  const ratingEl = inRegion('[itemprop="aggregateRating"]');
  const prop = (p: string) => { const el = ratingEl.find(`[itemprop="${p}"]`).first(); return el.attr('content') ?? el.text(); };
  const rating = ratingEl.length ? val(ratingFrom(prop('ratingValue'), prop('bestRating') || undefined), 'microdata', `${region} [itemprop=aggregateRating]`) : null;
  const reviewCount = ratingEl.length ? val(countFrom(prop('reviewCount')) ?? countFrom(prop('ratingCount')), 'microdata', `${region} [itemprop=aggregateRating]`) : null;

  return { name, sku, brand, price, mrp, mrpBeside, currency, description, stock, rating, reviewCount };
}

/** Read a configured selector: text content, or `content`/`href`/`src` attributes when the element has no text. */
export function readSelector($: CheerioAPI, selector: string | undefined): string | null {
  if (!selector) return null;
  const el = $(selector).first();
  if (!el.length) return null;
  return cleanText(el.attr('content')) ?? cleanText(el.text()) ?? cleanText(el.attr('value')) ?? cleanText(el.attr('href')) ?? null;
}
