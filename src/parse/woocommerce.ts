import type { CheerioAPI } from 'cheerio';
import type { ImageCandidate, ProductVariant } from '../types.js';
import { stockFromAvailable } from './stock.js';
import { normalizeImageUrl } from '../url/normalize.js';
import { parseSrcset } from './srcset.js';
import { cleanText, parsePrice, toNumber } from './text.js';

export interface WooCommerceProductInfo {
  name: string | null;
  sku: string | null;
  price: number | null;
  /** The struck-out regular price of a product on sale (`<del>` inside `.price`). */
  regularPrice: number | null;
  currency: string | null;
  category: string | null;
  description: string | null;
  images: ImageCandidate[];
  variants: ProductVariant[];
}

export function detectWooCommerce(html: string, $: CheerioAPI): boolean {
  return /wp-content\/plugins\/woocommerce|woocommerce-page|class="[^"]*\bwoocommerce\b/i.test(html) || $('body').hasClass('woocommerce');
}

/** WooCommerce product pages carry full-size URLs in `data-large_image` and the gallery anchor `href`. */
export function extractWooCommerceProduct($: CheerioAPI, baseUrl: string): WooCommerceProductInfo {
  const images: ImageCandidate[] = [];
  let order = 0;
  const push = (raw: string | undefined, source: ImageCandidate['source'], alt: string | null, width: number | null): void => {
    if (!raw) return;
    const url = normalizeImageUrl(raw, baseUrl);
    if (!url) return;
    images.push({ url, alt, source, width, order: order++, gallery: true });
  };

  $('.woocommerce-product-gallery__image, .woocommerce-product-gallery__wrapper > div, figure.woocommerce-product-gallery__wrapper > div').each((_, el) => {
    const $el = $(el);
    const img = $el.find('img').first();
    const alt = cleanText(img.attr('alt'));
    const large = $el.attr('data-thumb') ? undefined : undefined; // data-thumb is intentionally ignored (thumbnail)
    void large;
    push(img.attr('data-large_image'), 'data-large_image', alt, Number(img.attr('data-large_image_width')) || null);
    push($el.find('a[href]').first().attr('href'), 'link', alt, null);
    push(img.attr('data-src'), 'data-src', alt, null);
    for (const c of parseSrcset(img.attr('srcset') ?? img.attr('data-srcset'))) push(c.url, 'srcset', alt, c.width);
    push(img.attr('src'), 'src', alt, null);
  });

  const priceText =
    cleanText($('.summary .price ins .amount').first().text()) ??
    cleanText($('.summary .price .amount').first().text()) ??
    cleanText($('p.price .amount').first().text()) ??
    cleanText($('.price').first().text());
  const parsed = parsePrice(priceText);
  const regular = parsePrice(cleanText($('.summary .price del .amount').first().text()) ?? cleanText($('p.price del .amount').first().text()));

  return {
    name: cleanText($('h1.product_title').first().text()) ?? cleanText($('.product_title').first().text()),
    sku: cleanText($('.sku').first().text()),
    price: parsed.price,
    regularPrice: regular.price !== null && parsed.price !== null && regular.price > parsed.price ? regular.price : null,
    currency: parsed.currency,
    category: cleanText($('.posted_in a').last().text()),
    description:
      cleanText($('.woocommerce-product-details__short-description').first().text()) ??
      cleanText($('#tab-description').first().text()) ??
      cleanText($('.woocommerce-Tabs-panel--description').first().text()),
    images,
    variants: wooVariations($, baseUrl),
  };
}

/**
 * A variable product's variations, from the JSON WooCommerce writes on the add-to-cart form
 * (`form.variations_form[data-product_variations]`). Attribute names come from the form's labels and values from
 * its options (the JSON holds slugs); an empty value means "any". Shops with many variations load them later
 * ("false" in the attribute): then there is nothing to read here.
 */
export function wooVariations($: CheerioAPI, baseUrl: string): ProductVariant[] {
  const raw = $('form.variations_form').first().attr('data-product_variations');
  if (!raw || raw === 'false') return [];
  let list: unknown;
  try { list = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(list) || list.length < 2) return [];
  const label = (attr: string): string => {
    const select = $(`select[name="${attr}"]`).first();
    const id = select.attr('id');
    const text = id ? cleanText($(`label[for="${id}"]`).first().text()) : null;
    return text ?? attr.replace(/^attribute_(?:pa_)?/, '').replace(/[-_]+/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  };
  const valueText = (attr: string, slug: string): string => cleanText($(`select[name="${attr}"] option`).filter((_, o) => $(o).attr('value') === slug).first().text()) ?? slug;
  return list
    .filter((v): v is Record<string, unknown> => typeof v === 'object' && v !== null)
    .map((v) => {
      const attrs = (typeof v.attributes === 'object' && v.attributes ? v.attributes : {}) as Record<string, unknown>;
      const options = Object.entries(attrs).map(([attr, slug]) => ({ name: label(attr), value: typeof slug === 'string' && slug ? valueText(attr, slug) : 'Any' }));
      const price = toNumber(v.display_price);
      const regular = toNumber(v.display_regular_price);
      const img = (typeof v.image === 'object' && v.image ? v.image : {}) as Record<string, unknown>;
      const src = [img.full_src, img.url, img.src].find((s): s is string => typeof s === 'string' && s.length > 0);
      return {
        options,
        sku: cleanText(typeof v.sku === 'string' ? v.sku : null),
        price,
        mrp: regular !== null && price !== null && regular > price ? regular : null,
        stock: stockFromAvailable([v.is_in_stock]),
        image: src ? normalizeImageUrl(src, baseUrl) : null,
      };
    });
}

