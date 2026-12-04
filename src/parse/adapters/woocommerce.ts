import { detectWooCommerce, extractWooCommerceProduct } from '../woocommerce.js';
import type { PlatformAdapter } from './types.js';

/** WooCommerce: the product summary block, `.price ins/del`, `.sku`, `.posted_in`, and the gallery's `data-large_image` / anchor hrefs. */
export const wooCommerceAdapter: PlatformAdapter = {
  id: 'woocommerce',
  fieldSource: 'woocommerce',
  detect: (html, $) => detectWooCommerce(html, $),
  extractProduct: ({ $, url }) => {
    const w = extractWooCommerceProduct($, url);
    if (!w.name && !w.images.length && w.price === null) return null;
    return {
      name: w.name,
      sku: w.sku,
      category: w.category,
      description: w.description,
      price: w.price,
      mrp: w.regularPrice,
      currency: w.currency,
      images: w.images,
      variants: w.variants,
      source: 'markup',
    };
  },
  extractListing: ({ $, url }) => {
    const productUrls = new Set<string>();
    // the loop product link only: the card's "Add to basket" / "Read more" buttons are anchors too
    $('ul.products li.product a.woocommerce-LoopProduct-link[href], ul.products li.product a.woocommerce-loop-product__link[href], ul.products li.product > a[href]:not(.button):not(.add_to_cart_button)').each((_, el) => {
      const href = $(el).attr('href');
      if (!href || /[?&]add-to-cart=/i.test(href)) return;
      if (href) try { productUrls.add(new URL(href, url).toString()); } catch { /* ignore */ }
    });
    if (!productUrls.size) return null;
    const nextPages: string[] = [];
    const next = $('a.next.page-numbers[href], link[rel="next"][href]').first().attr('href');
    if (next) try { nextPages.push(new URL(next, url).toString()); } catch { /* ignore */ }
    return { productUrls: [...productUrls], nextPages };
  },
};
