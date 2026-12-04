import type { CheerioAPI } from 'cheerio';
import { countFrom, ratingFrom, stockFromSchema, type Stock } from './stock.js';
import { asString, cleanText, toNumber } from './text.js';
import type { ProductReview, ProductVariant } from '../types.js';
import { jsonLdReviews } from './reviews.js';

type JsonObject = Record<string, unknown>;

function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function typeList(node: JsonObject): string[] {
  const t = node['@type'];
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string');
  return [];
}

/** Every JSON-LD node on the page, flattened (arrays and @graph expanded). Malformed blocks are skipped. */
export function extractJsonLd($: CheerioAPI): JsonObject[] {
  const nodes: JsonObject[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const text = $(el).contents().text();
    if (!text.trim()) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      try {
        // Some themes leave trailing commas or HTML comments; try a light cleanup.
        parsed = JSON.parse(text.replace(/<!--[\s\S]*?-->/g, '').replace(/,\s*([}\]])/g, '$1'));
      } catch {
        return;
      }
    }
    const visit = (v: unknown): void => {
      if (Array.isArray(v)) {
        v.forEach(visit);
      } else if (isObject(v)) {
        nodes.push(v);
        if (Array.isArray(v['@graph'])) visit(v['@graph']);
      }
    };
    visit(parsed);
  });
  return nodes;
}

export function findJsonLdGroups(nodes: JsonObject[]): JsonObject[] {
  return nodes.filter((n) => typeList(n).some((t) => /^(?:https?:\/\/schema\.org\/)?ProductGroup$/i.test(t)));
}

/** schema.org properties a group varies by, as column-friendly names. */
const VARIES: Record<string, string> = { size: 'Size', color: 'Colour', colour: 'Colour', material: 'Material', pattern: 'Pattern', suggestedage: 'Age', suggestedgender: 'Gender' };

/**
 * The variants of a ProductGroup: each `hasVariant` Product with its options (the properties named in `variesBy`,
 * else whichever of size / color / material / pattern it carries, plus additionalProperty), offer price, SKU,
 * stock and first image. Fewer than two variants: [] (the group is just the product).
 */
export function jsonLdGroupVariants(group: JsonObject): ProductVariant[] {
  const list = (Array.isArray(group.hasVariant) ? group.hasVariant : [group.hasVariant]).filter(isObject);
  if (list.length < 2) return [];
  const varies = (Array.isArray(group.variesBy) ? group.variesBy : [group.variesBy])
    .map((v) => (typeof v === 'string' ? v.split('/').pop()!.toLowerCase() : null))
    .filter((v): v is string => Boolean(v && VARIES[v]));
  const props = varies.length ? varies : ['size', 'color', 'material', 'pattern'];
  return list.map((v) => {
    const options: Array<{ name: string; value: string }> = [];
    for (const p of props) {
      const key = Object.keys(v).find((k) => k.toLowerCase() === p);
      const raw = key ? v[key] : null;
      const value = isObject(raw) ? asString(raw.name) : asString(raw);
      if (value) options.push({ name: VARIES[p]!, value });
    }
    for (const ap of (Array.isArray(v.additionalProperty) ? v.additionalProperty : []).filter(isObject)) {
      const name = asString(ap.name);
      const value = asString(ap.value);
      if (name && value && !options.some((o) => o.name.toLowerCase() === name.toLowerCase())) options.push({ name, value });
    }
    const info = jsonLdProductInfo(v);
    return { options, sku: info.sku, price: info.price, mrp: null, stock: info.stock, image: info.images[0]?.url ?? null };
  });
}

export function findJsonLdProducts(nodes: JsonObject[]): JsonObject[] {
  return nodes.filter((n) => typeList(n).some((t) => /^(?:Product|IndividualProduct|ProductModel)$/i.test(t)));
}

export function hasJsonLdItemList(nodes: JsonObject[]): boolean {
  return nodes.some((n) => typeList(n).some((t) => /^(?:ItemList|CollectionPage|SearchResultsPage)$/i.test(t)));
}

export interface JsonLdProductInfo {
  name: string | null;
  sku: string | null;
  productId: string | null;
  description: string | null;
  images: Array<{ url: string; alt: string | null; width: number | null }>;
  price: number | null;
  currency: string | null;
  category: string | null;
  brand: string | null;
  url: string | null;
  stock: Stock | null;
  rating: number | null;
  reviewCount: number | null;
  reviews: ProductReview[];
}

function imageEntries(value: unknown): Array<{ url: string; alt: string | null; width: number | null }> {
  const out: Array<{ url: string; alt: string | null; width: number | null }> = [];
  const add = (v: unknown): void => {
    if (typeof v === 'string') {
      if (v.trim()) out.push({ url: v.trim(), alt: null, width: null });
    } else if (Array.isArray(v)) {
      v.forEach(add);
    } else if (isObject(v)) {
      const url = asString(v.url) ?? asString(v.contentUrl);
      if (url) {
        const width = toNumber(isObject(v.width) ? v.width.value : v.width);
        out.push({ url, alt: asString(v.caption) ?? asString(v.name) ?? asString(v.description), width });
      }
    }
  };
  add(value);
  return out;
}

function offerPrice(offers: unknown): { price: number | null; currency: string | null } {
  const list = Array.isArray(offers) ? offers : [offers];
  for (const o of list) {
    if (!isObject(o)) continue;
    const currency = asString(o.priceCurrency);
    const price = toNumber(o.price) ?? toNumber(o.lowPrice);
    if (price !== null) return { price, currency };
    if (isObject(o.priceSpecification)) {
      const ps = o.priceSpecification;
      const p = toNumber(ps.price);
      if (p !== null) return { price: p, currency: asString(ps.priceCurrency) ?? currency };
    }
    if (Array.isArray(o.offers)) {
      const nested = offerPrice(o.offers);
      if (nested.price !== null) return nested;
    }
  }
  return { price: null, currency: null };
}

/** Stock across the offers: in stock when any offer is, else the first offer that says. */
function offerStock(offers: unknown): Stock | null {
  const found: Stock[] = [];
  const visit = (o: unknown): void => {
    if (Array.isArray(o)) { o.forEach(visit); return; }
    if (!isObject(o)) return;
    const s = stockFromSchema(o.availability);
    if (s) found.push(s);
    if (o.offers) visit(o.offers);
  };
  visit(offers);
  return found.includes('in stock') ? 'in stock' : found[0] ?? null;
}

export function jsonLdProductInfo(node: JsonObject): JsonLdProductInfo {
  const { price: raw, currency } = offerPrice(node.offers);
  // to the currency's own decimals: VirtueMart's JSON-LD says 29.75807 for the 29,76 € on the page
  let price = raw;
  if (raw !== null && currency) {
    try { price = Number(raw.toFixed(new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2)); } catch { /* not a currency code */ }
  }
  const brand = isObject(node.brand) ? asString(node.brand.name) : asString(node.brand);
  const category = Array.isArray(node.category) ? asString(node.category[node.category.length - 1]) : asString(node.category);
  return {
    name: asString(node.name),
    sku: asString(node.sku),
    productId: asString(node.productID) ?? asString(node.productId) ?? asString(node.mpn) ?? asString(node['@id']),
    description: cleanText(asString(node.description)),
    images: imageEntries(node.image),
    price,
    currency,
    category,
    brand,
    url: asString(node.url),
    stock: offerStock(node.offers),
    rating: isObject(node.aggregateRating) ? ratingFrom(node.aggregateRating.ratingValue, node.aggregateRating.bestRating) : null,
    reviewCount: isObject(node.aggregateRating) ? countFrom(node.aggregateRating.reviewCount) ?? countFrom(node.aggregateRating.ratingCount) : null,
    reviews: jsonLdReviews(node.review ?? node.reviews),
  };
}

export interface OpenGraphInfo {
  images: string[];
  title: string | null;
  type: string | null;
  url: string | null;
  description: string | null;
  priceAmount: number | null;
  priceCurrency: string | null;
}

export function extractOpenGraph($: CheerioAPI): OpenGraphInfo {
  const meta = (names: string[]): string | null => {
    for (const n of names) {
      const v = $(`meta[property="${n}"], meta[name="${n}"]`).first().attr('content');
      const t = cleanText(v);
      if (t) return t;
    }
    return null;
  };
  const images: string[] = [];
  $('meta[property="og:image"], meta[property="og:image:secure_url"], meta[name="og:image"], meta[name="twitter:image"], meta[property="twitter:image"]').each(
    (_, el) => {
      const v = cleanText($(el).attr('content'));
      if (v && !images.includes(v)) images.push(v);
    },
  );
  return {
    images,
    title: meta(['og:title']),
    type: meta(['og:type']),
    url: meta(['og:url']),
    description: meta(['og:description', 'description']),
    priceAmount: toNumber(meta(['product:price:amount', 'og:price:amount'])),
    priceCurrency: meta(['product:price:currency', 'og:price:currency']),
  };
}

export function extractCanonical($: CheerioAPI, base: string): string | null {
  const href = $('link[rel="canonical"]').first().attr('href');
  if (!href) return null;
  try {
    return new URL(href.trim(), base).href;
  } catch {
    return null;
  }
}

/** Category from BreadcrumbList JSON-LD or HTML breadcrumbs: the crumb before the product itself. */
export function extractBreadcrumbCategory($: CheerioAPI, nodes: JsonObject[], product: { name?: string | null; url?: string } = {}): string | null {
  const plain = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
  const path = (u: string | null): string | null => { try { return u ? new URL(u, product.url).pathname.replace(/\/+$/, '') : null; } catch { return null; } };
  for (const n of nodes) {
    if (!typeList(n).includes('BreadcrumbList')) continue;
    const items = Array.isArray(n.itemListElement) ? n.itemListElement : [];
    const crumbs = items
      .map((it) => {
        if (!isObject(it)) return null;
        const item = isObject(it.item) ? it.item : null;
        const name = asString(it.name) ?? (item ? asString(item.name) : null);
        const link = typeof it.item === 'string' ? it.item : item ? asString(item['@id']) ?? asString(item.url) : null;
        return name ? { name, link } : null;
      })
      .filter((x): x is { name: string; link: string | null } => x !== null)
      .filter((x) => !/^home$/i.test(x.name));
    if (!crumbs.length) continue;
    // The last crumb is the product itself only when it says so: it names the product, links to this page, or has
    // no link (the current page). Otherwise the trail stops at the category (Decathlon's does).
    const last = crumbs[crumbs.length - 1]!;
    const isProduct = (product.name && plain(last.name) === plain(product.name)) || !last.link || (product.url && path(last.link) === path(product.url));
    if (isProduct && crumbs.length >= 2) return crumbs[crumbs.length - 2]!.name;
    return last.name;
  }
  const crumbs = $('nav[aria-label*="breadcrumb" i] a, .breadcrumb a, .breadcrumbs a, [class*="breadcrumb"] a')
    .map((_, el) => cleanText($(el).text()))
    .get()
    .filter((x): x is string => Boolean(x))
    .filter((x) => !/^home$/i.test(x));
  if (crumbs.length >= 1) return crumbs[crumbs.length - 1]!;
  return null;
}
