import type { ProductVariant } from '../../types.js';
import { normalizeImageUrl } from '../../url/normalize.js';
import { cleanText, parsePrice } from '../text.js';
import type { PlatformAdapter } from './types.js';

/**
 * HikaShop (Joomla). Everything but the variants is read well from JSON-LD and the page. Each combination of
 * characteristics has hidden blocks named after its characteristic value ids (`hikashop_product_price_2_12` =
 * value 2 and value 12): its price, its stock line (`.hikashop_product_no_stock` when there is none) and its photo.
 */
// ponytail: radio-button characteristics only, as the saved demo shows; add the dropdown form when a saved page has it
export const hikaShopAdapter: PlatformAdapter = {
  id: 'hikashop',
  fieldSource: 'hikashop',
  detect: (html) => html.includes('window.hikashop'),
  extractProduct: ({ $, url }) => {
    const variants: ProductVariant[] = [];
    $('[id^="hikashop_product_name_"]').each((_, el) => {
      const ids = /^hikashop_product_name_(\d+(?:_\d+)*)$/.exec($(el).attr('id') ?? '')?.[1];
      if (!ids) return;
      const options = ids.split('_').map((id) => {
        const input = $(`input[name^="hikashop_product_characteristic"][value="${id}"]`).first();
        return { name: cleanText(input.closest('tr').find('td').first().text()) ?? '', value: cleanText($(`label[for="${input.attr('id')}"]`).text()) ?? '' };
      });
      const stock = $(`#hikashop_product_quantity_${ids} .hikashop_product_stock_count`).first();
      const href = $(`#hikashop_product_image_${ids} a[href]`).toArray().map((a) => $(a).attr('href') ?? '').find((h) => /\.(?:jpe?g|png|webp|gif)$/i.test(h));
      variants.push({
        options,
        sku: null,
        price: parsePrice($(`#hikashop_product_price_${ids} .hikashop_product_price`).first().text()).price,
        mrp: null,
        stock: stock.length ? (stock.hasClass('hikashop_product_no_stock') ? 'out of stock' : 'in stock') : null,
        image: href ? normalizeImageUrl(href, url) : null,
      });
    });
    return variants.length >= 2 ? { variants, images: [], source: 'markup' } : null;
  },
};
