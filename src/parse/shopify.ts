import type { ProductVariant } from '../types.js';
import { stockFromAvailable, type Stock } from './stock.js';
import type { CheerioAPI } from 'cheerio';
import { asString, cleanText, stripHtml, toNumber } from './text.js';

/**
 * Shopify storefront extractors.
 *
 * Shopify themes embed the product as JSON (`<script type="application/json">` with a
 * `handle` + `variants`/`media`) and expose the public `/products/<handle>.json` endpoint.
 * Both give ORIGINAL image URLs on cdn.shopify.com without size suffixes.
 */

export interface ShopifyProductInfo {
  id: string | null;
  handle: string | null;
  title: string | null;
  productType: string | null;
  vendor: string | null;
  description: string | null;
  price: number | null;
  /** Highest compare-at price across variants (the struck-out list price), when the shop sets one. */
  compareAtPrice: number | null;
  currency: string | null;
  sku: string | null;
  images: Array<{ url: string; alt: string | null; width: number | null; position: number }>;
  /** From the product's (or its variants') `available` flags; null when the data does not say. */
  stock: Stock | null;
  variants: ProductVariant[];
  source: 'embedded-json' | 'product-json-endpoint' | 'analytics-meta';
}

type JsonObject = Record<string, unknown>;

function isObject(v: unknown): v is JsonObject {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function detectShopify(html: string): boolean {
  return /cdn\.shopify\.com|Shopify\.theme|Shopify\.shop|\/cdn\/shop\/|window\.Shopify\b|shopify-section/i.test(html);
}

export function shopifyCurrency(html: string): string | null {
  const m = /Shopify\.currency\s*=\s*\{[^}]*"active"\s*:\s*"([A-Z]{3})"/.exec(html);
  return m ? m[1]! : null;
}

/** `/collections/rings/products/gold-ring?variant=1` → `https://host/products/gold-ring.json` */
export function shopifyProductJsonUrl(pageUrl: string): string | null {
  try {
    const u = new URL(pageUrl);
    const m = /\/products\/([^/?#]+)/.exec(u.pathname);
    if (!m) return null;
    return `${u.origin}/products/${m[1]}.json`;
  } catch {
    return null;
  }
}

export function shopifyHandleFromUrl(pageUrl: string): string | null {
  try {
    const m = /\/products\/([^/?#]+)/.exec(new URL(pageUrl).pathname);
    return m ? decodeURIComponent(m[1]!) : null;
  } catch {
    return null;
  }
}

function normaliseImageUrl(src: string): string {
  return src.startsWith('//') ? `https:${src}` : src;
}

/** Price fields differ: the storefront JSON uses "12.00" strings, embedded theme JSON uses integer paise/cents. */
function shopifyPrice(value: unknown, fromEmbedded: boolean): number | null {
  const n = toNumber(value);
  if (n === null) return null;
  return fromEmbedded && Number.isInteger(n) ? n / 100 : n;
}

function productFromJson(p: JsonObject, source: ShopifyProductInfo['source']): ShopifyProductInfo | null {
  const handle = asString(p.handle);
  const title = asString(p.title);
  if (!handle && !title) return null;
  const fromEmbedded = source === 'embedded-json';
  const variants = Array.isArray(p.variants) ? p.variants.filter(isObject) : [];
  const prices = variants.map((v) => shopifyPrice(v.price, fromEmbedded)).filter((x): x is number => x !== null);
  const topPrice = shopifyPrice(p.price ?? p.price_min, fromEmbedded);
  const price = prices.length ? Math.min(...prices) : topPrice;
  const compareAt = variants.map((v) => shopifyPrice(v.compare_at_price, fromEmbedded)).filter((x): x is number => x !== null && x > 0);
  const topCompareAt = shopifyPrice(p.compare_at_price ?? p.compare_at_price_max, fromEmbedded);
  const compareAtRaw = compareAt.length ? Math.max(...compareAt) : topCompareAt;
  const compareAtPrice = compareAtRaw !== null && price !== null && compareAtRaw > price ? compareAtRaw : null;
  const firstSku = variants.map((v) => asString(v.sku)).find((s) => s && s.length) ?? null;

  const images: ShopifyProductInfo['images'] = [];
  const pushImage = (url: string | null, alt: string | null, width: number | null): void => {
    if (!url) return;
    const full = normaliseImageUrl(url);
    if (!images.some((i) => i.url === full)) images.push({ url: full, alt, width, position: images.length + 1 });
  };
  if (Array.isArray(p.media)) {
    for (const m of p.media) {
      if (!isObject(m)) continue;
      const mediaType = asString(m.media_type);
      if (mediaType && mediaType !== 'image') continue;
      const preview = isObject(m.preview_image) ? m.preview_image : null;
      pushImage(asString(m.src) ?? (preview ? asString(preview.src) : null), asString(m.alt), toNumber(m.width) ?? (preview ? toNumber(preview.width) : null));
    }
  }
  if (Array.isArray(p.images)) {
    for (const img of p.images) {
      if (typeof img === 'string') pushImage(img, null, null);
      else if (isObject(img)) pushImage(asString(img.src), asString(img.alt), toNumber(img.width));
    }
  }
  if (images.length === 0) {
    const featured = isObject(p.featured_image) ? asString(p.featured_image.src) : asString(p.featured_image);
    pushImage(featured, null, null);
  }

  return {
    id: p.id !== undefined && p.id !== null ? String(p.id) : null,
    handle,
    title,
    productType: asString(p.product_type) ?? asString(p.type),
    vendor: asString(p.vendor),
    description: stripHtml(asString(p.body_html) ?? asString(p.description)),
    price,
    compareAtPrice,
    currency: null,
    sku: firstSku,
    images,
    stock: stockFromAvailable(typeof p.available === 'boolean' ? [p.available] : variants.map((v) => v.available)),
    variants: shopifyVariants(p, fromEmbedded),
    source,
  };
}

/**
 * The variants of a Shopify product JSON (theme JSON, /products/x.json, /products/x.js or a collection's
 * products.json): option names from `options` (strings or {name}), values from `options` / option1-3. A product
 * with one variant (Shopify's "Default Title") has no variants of its own: [] is returned.
 */
export function shopifyVariants(p: JsonObject, centsAsIntegers: boolean): ProductVariant[] {
  const variants = Array.isArray(p.variants) ? p.variants.filter(isObject) : [];
  if (variants.length < 2) return [];
  const names = (Array.isArray(p.options) ? p.options : []).map((o) => (isObject(o) ? asString(o.name) : asString(o)));
  const imageById = new Map<string, string>();
  for (const img of Array.isArray(p.images) ? p.images : []) if (isObject(img) && img.id !== undefined && asString(img.src)) imageById.set(String(img.id), normaliseImageUrl(asString(img.src)!));
  return variants.map((v) => {
    const values = Array.isArray(v.options) ? v.options : [v.option1, v.option2, v.option3];
    const options = values
      .map((val, i) => ({ name: names[i] ?? `Option ${i + 1}`, value: asString(val) ?? '' }))
      .filter((o) => o.value && o.value !== 'Default Title');
    const price = shopifyPrice(v.price, centsAsIntegers);
    const compareAt = shopifyPrice(v.compare_at_price, centsAsIntegers);
    const featured = isObject(v.featured_image) ? asString(v.featured_image.src) : null;
    return {
      options,
      sku: asString(v.sku),
      price,
      mrp: compareAt !== null && price !== null && compareAt > price ? compareAt : null,
      stock: stockFromAvailable([v.available]),
      image: featured ? normaliseImageUrl(featured) : v.image_id !== undefined && v.image_id !== null ? imageById.get(String(v.image_id)) ?? null : null,
    };
  });
}

/** Product JSON embedded by the theme, if any. Only accepts objects that clearly describe a product. */
export function extractEmbeddedShopifyProduct($: CheerioAPI, html: string): ShopifyProductInfo | null {
  let found: ShopifyProductInfo | null = null;
  $('script[type="application/json"]').each((_, el) => {
    if (found) return;
    const text = $(el).contents().text().trim();
    if (!text.startsWith('{') && !text.startsWith('[')) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    const candidates: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    for (const c of candidates) {
      if (!isObject(c)) continue;
      const obj = isObject(c.product) ? c.product : c;
      if (asString(obj.handle) && (Array.isArray(obj.variants) || Array.isArray(obj.media) || Array.isArray(obj.images))) {
        found = productFromJson(obj, 'embedded-json');
        if (found) break;
      }
    }
  });
  if (found) return found;

  // window.ShopifyAnalytics.meta = {"product":{"id":...,"vendor":"...","type":"...","variants":[...]}}
  const meta = /ShopifyAnalytics\.meta\s*=\s*(\{[\s\S]*?\});\s*(?:\n|for\s*\(|var\s)/.exec(html) ?? /var\s+meta\s*=\s*(\{[\s\S]*?\});\s*\n/.exec(html);
  if (meta) {
    try {
      const parsed = JSON.parse(meta[1]!);
      if (isObject(parsed) && isObject(parsed.product)) {
        const p = parsed.product;
        const variants = Array.isArray(p.variants) ? p.variants.filter(isObject) : [];
        const prices = variants.map((v) => shopifyPrice(v.price, true)).filter((x): x is number => x !== null);
        const price = prices.length ? Math.min(...prices) : null;
        const compareAt = variants.map((v) => shopifyPrice(v.compare_at_price, true)).filter((x): x is number => x !== null && x > 0);
        return {
          id: p.id !== undefined ? String(p.id) : null,
          handle: null,
          title: null,
          productType: asString(p.type),
          vendor: asString(p.vendor),
          description: null,
          price,
          compareAtPrice: compareAt.length && price !== null && Math.max(...compareAt) > price ? Math.max(...compareAt) : null,
          currency: null,
          sku: variants.map((v) => asString(v.sku)).find((s) => s && s.length) ?? null,
          images: [],
          stock: null,
          variants: [],
          source: 'analytics-meta',
        };
      }
    } catch {
      /* ignore malformed analytics blob */
    }
  }
  return null;
}

/** Parse the body of `/products/<handle>.json`. */
export function parseShopifyProductJson(body: string): ShopifyProductInfo | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(parsed)) return null;
  const p = isObject(parsed.product) ? parsed.product : parsed;
  if (!asString(p.handle)) return null;
  const info = productFromJson(p, 'product-json-endpoint');
  if (info) info.description = stripHtml(asString(p.body_html)) ?? cleanText(info.description);
  return info;
}
