import { detectShopify, extractEmbeddedShopifyProduct, parseShopifyProductJson, shopifyCurrency, shopifyHandleFromUrl, shopifyProductJsonUrl, type ShopifyProductInfo } from '../shopify.js';
import type { AdapterProduct, PlatformAdapter } from './types.js';

function toProduct(p: ShopifyProductInfo, url: string): AdapterProduct {
  return {
    name: p.title,
    sku: p.sku,
    externalId: p.id,
    handle: p.handle ?? shopifyHandleFromUrl(url),
    brand: p.vendor,
    category: p.productType,
    description: p.description,
    price: p.price,
    mrp: p.compareAtPrice,
    currency: p.currency,
    stock: p.stock,
    variants: p.variants,
    images: p.images.map((img, i) => ({ url: img.url, alt: img.alt, source: 'shopify-json' as const, width: img.width, order: i, gallery: true })),
    source: p.source,
  };
}

/** Shopify: theme-embedded product JSON, the analytics meta blob, and the public `/products/<handle>.json` endpoint (original images). */
export const shopifyAdapter: PlatformAdapter = {
  id: 'shopify',
  fieldSource: 'shopify',
  detect: (html) => detectShopify(html),
  extractProduct: ({ $, html, url }) => {
    const p = extractEmbeddedShopifyProduct($, html);
    return p ? toProduct(p, url) : null;
  },
  nativeProductEndpoint: (url) => shopifyProductJsonUrl(url),
  parseNativeProduct: (body) => {
    const p = parseShopifyProductJson(body);
    return p ? toProduct(p, '') : null;
  },
  currency: (html) => shopifyCurrency(html),
};
