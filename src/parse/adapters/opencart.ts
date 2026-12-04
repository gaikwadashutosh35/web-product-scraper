import type { ImageCandidate } from '../../types.js';
import { normalizeImageUrl } from '../../url/normalize.js';
import { combine, type Choice } from '../choices.js';
import { stockFromSchema } from '../stock.js';
import { cleanText, parsePrice } from '../text.js';
import type { PlatformAdapter } from './types.js';

/**
 * OpenCart 4, 3 and 2 (default theme). Product pages have no JSON-LD: the product column next to the gallery holds the
 * h1, a list of "Brand: <a>", "Product Code:", (reward points,) "Availability:" lines, and the price (`.price-new` /
 * `.price-old` on 4, an `h2` and a struck-out `span` on 2 and 3). Related Products below use the same price markup, so
 * everything is read inside that column only. The labels are in the shop's language, so the lines are read by their
 * place in the template: the brand line is the one with a link, the product code comes next, availability last. The
 * gallery links (`a[href]` in `.image.magnific-popup` on 4, `ul.thumbnails` on 2 and 3) point at the large photos.
 */
// ponytail: the default theme's layout only; OpenCart 4 radio options (label[for]) have no saved page with choices
export const openCartAdapter: PlatformAdapter = {
  id: 'opencart',
  fieldSource: 'opencart',
  // OpenCart 2 and 3 link their files relative to the shop (`href="catalog/view/…"`)
  detect: (html) => /["'/]catalog\/view\/(?:javascript|theme|stylesheet)\//i.test(html),
  extractProduct: ({ $, url }) => {
    // the page wrapper: #product-info (4), #product-product (3), body.product-product-<id> (2)
    const root = ['#product-info', '#product-product', 'body[class*="product-product-"]'].map((sel) => $(sel).first()).find((r) => r.length);
    const col = root ? root.find('#content h1').first().parent() : null;
    if (!root || !col?.length) return null;
    const info = col.find('ul.list-unstyled').filter((_, ul) => $(ul).children('li').toArray().some((li) => $(li).text().includes(':'))).first();
    const lines = info.children('li').not(':has(a)').toArray().map((el) => cleanText($(el).text().replace(/^[^:]*:/, '')));
    const now = parsePrice(col.find('.price-new, ul.list-unstyled h2').first().text());
    const old = parsePrice(col.find('.price-old, ul.list-unstyled [style*="line-through"]').first().text()).price;
    const images: ImageCandidate[] = [];
    root.find('.image.magnific-popup a[href], ul.thumbnails a[href]').each((_, el) => {
      const u = normalizeImageUrl($(el).attr('href') ?? '', url);
      if (u && !images.some((i) => i.url === u)) images.push({ url: u, alt: cleanText($(el).attr('title')), source: 'link', width: null, order: images.length, gallery: true });
    });
    const crumbs = root.find('.breadcrumb li').toArray();
    // option lists (select, radio) with their add-on prices, "Blue (+$5.60)"; checkboxes and text fields are no variants
    const groups = new Map<string, { name: string; choices: Choice[] }>();
    root.find('select[name^="option["] option[value!=""], input[type="radio"][name^="option["]').each((_, el) => {
      const id = /^option\[(\d+)\]$/.exec($(el).closest('select').attr('name') ?? $(el).attr('name') ?? '')?.[1];
      if (!id) return;
      const name = cleanText(root.find(`label[for="input-option-${id}"], label[for="input-option${id}"]`).first().text() || $(`#input-option-${id}, #input-option${id}`).prev('label').text()) ?? '';
      const text = cleanText($(el).is('option') ? $(el).text() : $(`label[for="${$(el).attr('id')}"]`).text() || $(el).closest('label').text()) ?? '';
      const m = /\s*\(([+-])([^)]*)\)$/.exec(text);
      const g = groups.get(id) ?? { name, choices: [] };
      g.choices.push({ value: m ? text.slice(0, m.index) : text, add: m ? (m[1] === '-' ? -1 : 1) * (parsePrice(m[2]).price ?? 0) : 0 });
      groups.set(id, g);
    });
    return {
      name: cleanText(col.find('h1').first().text()),
      brand: cleanText(info.children('li').find('a').first().text()),
      sku: lines[0] ?? null,
      stock: lines.length >= 2 ? stockFromSchema(lines[lines.length - 1]) : null,
      price: now.price,
      variants: combine([...groups.values()], now.price),
      mrp: old !== null && now.price !== null && old > now.price ? old : null,
      currency: now.currency,
      description: cleanText($('#tab-description').first().text()),
      category: crumbs.length > 2 ? cleanText($(crumbs[crumbs.length - 2]).text()) : null,
      images,
      source: 'markup',
    };
  },
};
