import { combine, type Choice } from '../choices.js';
import { cleanText, parsePrice } from '../text.js';
import type { PlatformAdapter } from './types.js';

/**
 * VirtueMart (Joomla). Everything but the variants is read well from JSON-LD. The variants are custom fields in
 * the add-to-cart form (`customProductData[…]` radios and selects), each choice with its add-on ("+5,00 €"); the
 * "Choose a variant" entry (value 0) is no choice. Image choices have no text, so their name is the image's alt.
 */
// ponytail: image radios are tested (the demo); a select with two or more choices is not, add a saved page when one shows up
export const virtueMartAdapter: PlatformAdapter = {
  id: 'virtuemart',
  fieldSource: 'virtuemart',
  detect: (html) => html.includes('com_virtuemart'),
  extractProduct: ({ $ }) => {
    const groups = $('.product-field').toArray().map((field) => {
      const choices: Choice[] = [];
      $(field).find('input[type="radio"][name^="customProductData"], select[name^="customProductData"] option').each((_, el) => {
        if ($(el).attr('value') === '0') return;
        const label = $(el).is('option') ? $(el) : $(`label[for="${$(el).attr('id')}"]`);
        const text = ` ${cleanText(label.text()) ?? ''}`;
        const m = /\s([+-])\s?(\d[\d.,]*)\s*\S*$/.exec(text);
        const value = cleanText(m ? text.slice(0, m.index) : text) ?? cleanText(label.find('img').attr('alt')) ?? '';
        if (value) choices.push({ value, add: m ? (m[1] === '-' ? -1 : 1) * (parsePrice(m[2]).price ?? 0) : 0 });
      });
      return { name: cleanText($(field).find('.product-fields-title').first().text()) ?? '', choices };
    });
    const variants = combine(groups, parsePrice($('span.PricesalesPrice').first().text()).price);
    return variants.length ? { variants, images: [], source: 'markup' } : null;
  },
};
