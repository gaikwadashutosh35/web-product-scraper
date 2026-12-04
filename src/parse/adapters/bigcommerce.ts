import type { ImageCandidate } from '../../types.js';
import { normalizeImageUrl } from '../../url/normalize.js';
import { cleanText, parsePrice } from '../text.js';
import type { PlatformAdapter } from './types.js';

/**
 * BigCommerce (Stencil themes such as Cornerstone). Product pages expose the SKU, brand and prices as data
 * attributes and `.productView-*` blocks; the gallery is `[data-image-gallery-item]` with the full-size URL in
 * `data-image-gallery-new-image-url` / the anchor `href`; images live on cdn11.bigcommerce.com with a size
 * folder (`/images/stencil/1280x1280/products/…`) that the resolution rules can widen.
 */
export const bigCommerceAdapter: PlatformAdapter = {
  id: 'bigcommerce',
  fieldSource: 'bigcommerce',
  detect: (html, $) => /cdn\d*\.bigcommerce\.com|bigcommerce\.com\/s-|stencil-utils|data-stencil|"stencil"|productView-/i.test(html) || $('[data-product-sku], .productView').length > 0,
  extractProduct: ({ $, url }) => {
    const view = $('.productView').first();
    if (!view.length && !$('[data-product-sku]').length) return null;
    const attr = (sel: string, name: string) => cleanText($(sel).first().attr(name));
    const priceOf = (sel: string) => parsePrice($(sel).first().text());
    const withoutTax = priceOf('.productView-price [data-product-price-without-tax], .productView-price .price--withoutTax, .productView-price .price.price--withoutTax');
    const withTax = priceOf('.productView-price [data-product-price-with-tax], .productView-price .price--withTax');
    const sale = priceOf('.productView-price .price--saving, .productView-price .price-section--saving .price');
    void sale;
    const rrp = priceOf('.productView-price .price--rrp, .productView-price .price-section--rrp .price, .productView-price [data-product-rrp-without-tax]');
    const price = withoutTax.price ?? withTax.price ?? priceOf('.productView-price .price').price;
    const currency = withoutTax.currency ?? withTax.currency ?? cleanText($('meta[property="product:price:currency"]').attr('content'));
    const sku = attr('[data-product-sku]', 'data-product-sku') ?? cleanText($('[data-product-sku]').first().text()) ?? cleanText($('.productView-info-value--sku, dd.productView-info-value[data-product-sku]').first().text());
    const brand = cleanText($('.productView-brand a, .productView-brand span, [itemprop="brand"] [itemprop="name"]').first().text()) ?? attr('[data-product-brand]', 'data-product-brand');
    const name = cleanText($('.productView-title, h1.productView-title').first().text());
    const description = cleanText($('#tab-description, .productView-description, [data-product-description]').first().text());
    const category = cleanText($('.breadcrumbs .breadcrumb:not(.is-active) a').last().text());
    const images: ImageCandidate[] = [];
    const seen = new Set<string>();
    const push = (raw: string | undefined, alt: string | null, width: number | null) => {
      if (!raw) return;
      const u = normalizeImageUrl(raw, url);
      if (!u || seen.has(u)) return;
      seen.add(u);
      images.push({ url: u, alt, source: 'bigcommerce', width, order: images.length, gallery: true });
    };
    $('[data-image-gallery-item]').each((_, el) => {
      const $el = $(el);
      const alt = cleanText($el.find('img').attr('alt')) ?? cleanText($el.attr('data-image-gallery-new-image-alt') ?? undefined);
      push($el.attr('data-image-gallery-new-image-url') ?? $el.attr('data-image-gallery-zoom-image-url') ?? $el.attr('href'), alt, null);
    });
    if (!images.length) $('.productView-image img[src], .productView-images img[src]').each((_, el) => push($(el).attr('data-zoom-image') ?? $(el).attr('src'), cleanText($(el).attr('alt')), Number($(el).attr('width')) || null));
    if (!name && !sku && price === null && !images.length) return null;
    return { name, sku, brand, description, category, price, mrp: rrp.price !== null && price !== null && rrp.price > price ? rrp.price : null, currency, images, source: 'markup' };
  },
  extractListing: ({ $, url }) => {
    const productUrls = new Set<string>();
    $('.productGrid .card .card-title a[href], .productList .card-title a[href], .card-figure > a[href]').each((_, el) => {
      const href = $(el).attr('href');
      if (href) try { productUrls.add(new URL(href, url).toString()); } catch { /* ignore */ }
    });
    if (!productUrls.size) return null;
    const nextPages: string[] = [];
    const next = $('.pagination-item--next a[href], link[rel="next"][href]').first().attr('href');
    if (next) try { nextPages.push(new URL(next, url).toString()); } catch { /* ignore */ }
    return { productUrls: [...productUrls], nextPages };
  },
};
