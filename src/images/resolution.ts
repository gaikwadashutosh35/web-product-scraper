import type { Platform } from '../types.js';

/**
 * Image resolution heuristics.
 *
 * We never brute-force URLs. `upgradeCandidate` returns at most ONE deterministic URL derived
 * from documented CDN naming conventions (Shopify `_600x600`, WooCommerce `-300x300`, generic
 * `_thumb`, `?width=`) and the downloader verifies it with a single request, falling back to the
 * original when it is not served.
 */

const EXT = '(?:jpe?g|png|webp|gif|avif|jfif)';
const END = `(?=\\.${EXT}(?:$|[?#]))`;

const SHOPIFY_SIZE = new RegExp(
  `_(?:pico|icon|thumb|small|compact|medium|large|grande|original|master|\\d{1,4}x\\d{0,4}|x\\d{1,4})(?:_crop_(?:top|center|bottom|left|right))?(?:@\\dx)?${END}`,
  'i',
);
const WOO_SIZE = new RegExp(`-\\d{2,4}x\\d{2,4}${END}`, 'i');
/** WordPress's own full size of a big or turned upload (1.13.0): "<name>-scaled.jpg" (2560 px), "<name>-rotated.jpg". */
const WP_FULL = new RegExp(`-(?:scaled|rotated)${END}`, 'i');
const GENERIC_SUFFIX = new RegExp(`[-_](?:small|thumb|thumbnail|thumbs|tiny|mini|preview|sm|xs)${END}`, 'i');
const SIZE_QUERY_PARAMS = ['width', 'w', 'height', 'h', 'size', 'sz', 'maxwidth', 'maxheight', 'max_width', 'max_height', 'resize', 'imwidth', 'imheight'];
const THUMB_DIRS = /\/(?:thumbs?|thumbnails?|small|icons?|mini|cache\/\d+x\d+)\//i;
/** Amazon image token, e.g. 710xqzfGu4L._SY395_.jpg, ._SS40_.jpg, ._AC_SL1500_.jpg — removing it gives the original. */
// ._SS40_, ._AC_SL1500_, and search-card tokens with lower-case parts: ._AC_UL960_FMwebp_QL65_
const AMAZON_SIZE = new RegExp(`\\._[A-Z]{2}\\d*(?:_[A-Za-z0-9,]+)*_${END}`);
const AMAZON_HOST = /(?:^|\.)(?:m\.media-amazon\.com|images-[a-z]+\.ssl-images-amazon\.com|images-amazon\.com)$/i;
/** Flipkart CDN path /image/<w>/<h>/… ; 832/832 is the largest size the site serves. */
const FLIPKART_SIZE = /\/image\/(\d{2,4})\/(\d{2,4})\//;
const FLIPKART_HOST = /(?:^|\.)flixcart\.com$/i;
/** BigCommerce Stencil CDN: /images/stencil/<w>x<h>/products/… ; the `original` folder serves the uploaded file. */
const BIGCOMMERCE_SIZE = /\/images\/stencil\/(\d{2,4})x(\d{2,4})\//;
const BIGCOMMERCE_HOST = /(?:^|\.)bigcommerce\.com$/i;
/** Wix media: /media/<file>/v1/<operation>/<params>/<name> is a resized copy; /media/<file> serves the upload. */
const WIX_SIZE = /^(\/media\/[^/]+)\/v1\/.*$/;
const WIX_HOST = /^static\.wixstatic\.com$/i;
/** Magento: /media/catalog/product/cache/<hash>/w/b/x.jpg is a resized copy; /media/catalog/product/w/b/x.jpg is the upload. */
const MAGENTO_CACHE = /\/media\/catalog\/product\/cache\/[0-9a-f]{32}\//i;
/** PrestaShop image types: /<image id>-<type>_default/<name>.jpg; the classic theme's sizes. */
const PRESTASHOP_TYPE = /\/(\d+)-(small|cart|home|medium|large)_default\//i;
const PRESTASHOP_WIDTH: Record<string, number> = { small: 98, cart: 125, home: 250, medium: 452, large: 800 };

function stripSizeQuery(u: URL): boolean {
  let changed = false;
  for (const key of [...u.searchParams.keys()]) {
    if (SIZE_QUERY_PARAMS.includes(key.toLowerCase())) {
      u.searchParams.delete(key);
      changed = true;
    }
  }
  return changed;
}

export function isShopifyCdn(url: string): boolean {
  return /cdn\.shopify\.com|\/cdn\/shop\/|shopifycdn\.com/i.test(url);
}

/** True when the URL name/params indicate a resized derivative rather than the original file. */
export function looksLikeThumbnail(url: string): boolean {
  if (SHOPIFY_SIZE.test(url) || WOO_SIZE.test(url) || GENERIC_SUFFIX.test(url) || THUMB_DIRS.test(url)) return true;
  try {
    const u = new URL(url);
    if (AMAZON_HOST.test(u.hostname) && AMAZON_SIZE.test(u.pathname)) return true;
    const fk = FLIPKART_HOST.test(u.hostname) ? FLIPKART_SIZE.exec(u.pathname) : null;
    if (fk && Number(fk[1]) < 832) return true;
    const bc = BIGCOMMERCE_HOST.test(u.hostname) ? BIGCOMMERCE_SIZE.exec(u.pathname) : null;
    if (bc && Number(bc[1]) < 1000) return true;
    if (WIX_HOST.test(u.hostname) && WIX_SIZE.test(u.pathname)) return true;
    // the JaJuMa WebP copy (/media/webp_image/catalog/product/cache/…) is a resized copy too
    if (MAGENTO_CACHE.test(u.pathname) || /\/catalog\/product\/cache\/[0-9a-f]{32}\//i.test(u.pathname)) return true;
    return [...u.searchParams.keys()].some((k) => SIZE_QUERY_PARAMS.includes(k.toLowerCase()));
  } catch {
    return false;
  }
}

/** Approximate pixel width encoded in the URL, used to rank variants of the same image. */
export function sizeHint(url: string): number | null {
  const shopify = /_(\d{1,4})x(\d{0,4})(?:_crop_\w+)?(?:@\dx)?\.(?:jpe?g|png|webp|gif|avif)/i.exec(url);
  if (shopify) return Number(shopify[1]);
  const amazon = /\._(?:[A-Z]{2}_)*[A-Z]{2}(\d{2,4})(?:_[A-Z0-9,]+)*_\.(?:jpe?g|png|webp|gif)/i.exec(url);
  if (amazon) return Number(amazon[1]);
  const flipkart = /flixcart\.com\/image\/(\d{2,4})\/\d{2,4}\//i.exec(url);
  if (flipkart) return Number(flipkart[1]);
  const bigcommerce = /bigcommerce\.com\/[^?#]*\/images\/stencil\/(\d{2,4})x\d{2,4}\//i.exec(url);
  if (bigcommerce) return Number(bigcommerce[1]);
  const prestashop = PRESTASHOP_TYPE.exec(url);
  if (prestashop) return PRESTASHOP_WIDTH[prestashop[2]!.toLowerCase()] ?? null;
  const shopifyHeightOnly = /_x(\d{1,4})\.(?:jpe?g|png|webp|gif|avif)/i.exec(url);
  if (shopifyHeightOnly) return Number(shopifyHeightOnly[1]);
  const named = /_(pico|icon|thumb|small|compact|medium|large|grande|original|master)\.(?:jpe?g|png|webp|gif|avif)/i.exec(url);
  if (named) {
    const table: Record<string, number> = {
      pico: 16,
      icon: 32,
      thumb: 50,
      small: 100,
      compact: 160,
      medium: 240,
      large: 480,
      grande: 600,
      original: 1024,
      master: 2048,
    };
    return table[named[1]!.toLowerCase()] ?? null;
  }
  const woo = /-(\d{2,4})x(\d{2,4})\.(?:jpe?g|png|webp|gif|avif)/i.exec(url);
  if (woo) return Number(woo[1]);
  try {
    const u = new URL(url);
    for (const key of ['width', 'w', 'maxwidth', 'max_width', 'imwidth']) {
      const v = u.searchParams.get(key);
      if (v && /^\d+$/.test(v)) return Number(v);
    }
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * A single higher-resolution candidate for a thumbnail URL, or null when no documented
 * convention applies. The caller must verify it exists before using it.
 */
export function upgradeCandidate(url: string, platform: Platform | 'auto' = 'auto'): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  let changed = false;
  const isShopify = platform === 'shopify' || isShopifyCdn(url);
  const isWoo = platform === 'woocommerce' || /\/wp-content\/uploads\//i.test(url);

  if (isShopify && SHOPIFY_SIZE.test(u.pathname)) {
    u.pathname = u.pathname.replace(SHOPIFY_SIZE, '');
    changed = true;
  } else if (isWoo && WOO_SIZE.test(u.pathname)) {
    u.pathname = u.pathname.replace(WOO_SIZE, '');
    changed = true;
  } else if (GENERIC_SUFFIX.test(u.pathname)) {
    u.pathname = u.pathname.replace(GENERIC_SUFFIX, '');
    changed = true;
  } else if (AMAZON_HOST.test(u.hostname) && AMAZON_SIZE.test(u.pathname)) {
    u.pathname = u.pathname.replace(AMAZON_SIZE, '');
    changed = true;
  } else if (FLIPKART_HOST.test(u.hostname) && FLIPKART_SIZE.test(u.pathname) && Number(FLIPKART_SIZE.exec(u.pathname)![1]) < 832) {
    u.pathname = u.pathname.replace(FLIPKART_SIZE, '/image/832/832/');
    changed = true;
  } else if (BIGCOMMERCE_HOST.test(u.hostname) && BIGCOMMERCE_SIZE.test(u.pathname)) {
    u.pathname = u.pathname.replace(BIGCOMMERCE_SIZE, '/images/stencil/original/');
    changed = true;
  } else if (WIX_HOST.test(u.hostname) && WIX_SIZE.test(u.pathname)) {
    u.pathname = u.pathname.replace(WIX_SIZE, '$1');
    changed = true;
  } else if (MAGENTO_CACHE.test(u.pathname)) {
    u.pathname = u.pathname.replace(MAGENTO_CACHE, '/media/catalog/product/');
    changed = true;
  }
  if (stripSizeQuery(u)) changed = true;
  if (!changed) return null;
  const candidate = u.href;
  return candidate === url ? null : candidate;
}

/**
 * Identity key grouping all size variants of the same physical image:
 * scheme/host lowercased, size suffixes removed, query dropped.
 */
export function imageIdentityKey(url: string): string {
  try {
    const u = new URL(url);
    let p = u.pathname
      .replace(SHOPIFY_SIZE, '')
      .replace(WOO_SIZE, '')
      .replace(WP_FULL, '')
      .replace(GENERIC_SUFFIX, '')
      .replace(AMAZON_SIZE, '')
      .replace(FLIPKART_SIZE, '/image/')
      .replace(/\/images\/stencil\/(?:\d{2,4}x\d{2,4}|original)\//, '/images/stencil/')
      // Magento: one file under /cache/<hash>/ per size, plus a /media/webp_image/ copy (JaJuMa WebP)
      .replace(/\/media\/webp_image\//i, '/media/')
      .replace(/\/catalog\/product\/cache\/[0-9a-f]{32}\//i, '/catalog/product/')
      // PrestaShop: /54-home_default/x.jpg and /54-large_default/x.jpg; HikaShop: /upload/thumbnails/100x100f/x.png
      .replace(PRESTASHOP_TYPE, '/$1/')
      .replace(/\/thumbnails\/\d{2,4}x\d{2,4}[a-z]?\//i, '/')
      // OpenCart: /image/cache/catalog/x-250x250.jpg (the -250x250 goes with WOO_SIZE) is a copy of /image/catalog/x.jpg
      .replace(/\/image\/cache\/catalog\//i, '/image/catalog/')
      .replace(/\.(webp|avif)$/i, '.img')
      .replace(/\.(jpe?g|png|gif|jfif)$/i, '.img');
    // Shopify serves the same file from the store domain (/cdn/shop/files/x.jpg) and from
    // cdn.shopify.com (/s/files/1/…/files/x.jpg); file names are unique per store, so key on them.
    const shopifyFile = /(?:^\/cdn\/shop\/(?:files|products)\/|^\/s\/files\/\d+\/\d+\/\d+\/\d+\/(?:files|products)\/)(.+)$/i.exec(p);
    if (shopifyFile) return `shopify:${shopifyFile[1]!.toLowerCase()}`;
    // Flipkart serves one photo from numbered mirrors (rukmini1, rukminim1, rukminim2 …): the same file
    const host = FLIPKART_HOST.test(u.hostname) ? 'flixcart.com' : u.hostname.toLowerCase();
    return `${host}${p.toLowerCase()}`;
  } catch {
    return url.toLowerCase();
  }
}

const SOURCE_PRIORITY: Record<string, number> = {
  'shopify-json': 100,
  'json-ld': 90,
  woocommerce: 85,
  magento: 85,
  bigcommerce: 85,
  selector: 80,
  'data-large_image': 75,
  'data-zoom-image': 74,
  link: 70,
  srcset: 60,
  'data-srcset': 58,
  'og:image': 50,
  'css-background': 40,
  src: 40,
  'data-src': 38,
  'data-lazy-src': 36,
  'data-original': 34,
  other: 0,
};

export function sourcePriority(source: string): number {
  return SOURCE_PRIORITY[source] ?? 0;
}
