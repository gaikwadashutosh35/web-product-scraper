import type { ImageCandidate } from '../../types.js';
import { normalizeImageUrl } from '../../url/normalize.js';
import { combine } from '../choices.js';
import { cleanText } from '../text.js';
import type { PlatformAdapter } from './types.js';

/**
 * PrestaShop 1.7+. JSON-LD names one photo and the short description only. The gallery thumbnails are tiny
 * `img` that carry the large copy in `data-image-large-src`; the long description is the `#description` tab;
 * the product's review count sits outside `.product-miniature` (the carousel cards have their own).
 */
// ponytail: the review count is the productcomments line as the Artecra theme shows it ("2 Review(s)"); add other themes when a saved page shows them
export const prestaShopAdapter: PlatformAdapter = {
  id: 'prestashop',
  fieldSource: 'prestashop',
  detect: (html) => html.includes('var prestashop = {'),
  extractProduct: ({ $, url }) => {
    if ($('body').attr('id') !== 'product') return null;
    const images: ImageCandidate[] = [];
    $('.images-container [data-image-large-src]').each((_, el) => {
      const u = normalizeImageUrl($(el).attr('data-image-large-src') ?? '', url);
      if (u && !images.some((i) => i.url === u)) images.push({ url: u, alt: cleanText($(el).attr('alt')), source: 'other', width: null, order: images.length, gallery: true });
    });
    const reviews = /^\d+/.exec(cleanText($('.total-rating').not('.product-miniature .total-rating').first().text()) ?? '');
    // the choices (radios, colour swatches, selects); no price per choice on the page
    const groups = $('.product-variants .product-variants-item').toArray().map((el) => ({
      name: cleanText($(el).find('.control-label').first().text().split(':')[0]) ?? '',
      choices: $(el).find('input[data-product-attribute], select[data-product-attribute] option').toArray()
        .map((c) => ({ value: cleanText($(c).attr('title') ?? $(c).text()) ?? '', add: 0 })).filter((c) => c.value),
    }));
    return {
      description: cleanText($('#description .product-description').first().text()),
      reviewCount: reviews ? Number(reviews[0]) : null,
      variants: combine(groups, null),
      images,
      source: 'markup',
    };
  },
};
