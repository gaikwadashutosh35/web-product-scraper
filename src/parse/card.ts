import type { Cheerio, CheerioAPI } from 'cheerio';
import type { AnyNode, Element } from 'domhandler';

/**
 * Prices inside one product card of a listing.
 *
 * A card usually shows more than one amount: the current price, a struck-out list price ("M.R.P: ₹1,499",
 * "List: $24.99"), and often a second offer ("More Buying Choices ₹4,502", "You pay ₹2,510 with coupon",
 * "₹499/month"). Taking the first currency-looking number gets the wrong one as soon as the shop puts the
 * list price first or the card has no buy-box price at all, so the amounts are read in document order with
 * their context and then classified.
 */
export interface CardPrices {
  price: number | null;
  mrp: number | null;
  currency: string | null;
}

/** An element whose own class / attributes say the amount inside it is crossed out. */
const STRIKE = 'del, s, strike, [style*="line-through"], [class*="strike"], [class*="line-through"], [class*="compare"], [class*="was-price"], [class*="old-price"], [class*="regular-price"], [class*="list-price"], [class*="text-price"], [class*="previous"], [class*="mrp" i], [data-a-strike="true"]';

/** Text that marks an amount as something other than this card's current price. */
const SECONDARY = /more buying choices|other sellers|other offers|used\s*&\s*new|refurbished|you pay|with coupon|per month|\/\s*month|\bemi\b|with exchange|off on exchange|bank offer/i;

/** Currency marks, longest first so "A$" is not read as "$". */
const SYMBOL = String.raw`(?:A\$|AU\$|C\$|CA\$|US\$|S\$|NZ\$|₹|Rs\.?|INR|USD|EUR|GBP|AUD|CAD|\$|€|£)`;
/** A number: 1,23,456.78 (Indian), 1,234.56, 1.234,56 and 59,99 (European), 1299. */
const NUMBER = String.raw`\d{1,3}(?:[,.  ]\d{2,3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
/** A price with its currency mark before ("₹1,299", "A$749.00") or after ("59.99€", "129,00 EUR") the number. */
// A symbol that is followed by a number starts the next amount, so "Pack of 2 ₹499" is ₹499, never "2 ₹".
const AMOUNT = new RegExp(String.raw`(${SYMBOL})\s*(${NUMBER})|(${NUMBER})\s?(${SYMBOL})(?![A-Za-z])(?!\s?\d)`, 'g');
const HAS_SYMBOL = new RegExp(SYMBOL);

const CURRENCY: Array<[RegExp, string]> = [
  [/₹|Rs|INR/, 'INR'],
  [/^(?:A\$|AU\$|AUD)$/, 'AUD'],
  [/^(?:C\$|CA\$|CAD)$/, 'CAD'],
  [/^S\$$/, 'SGD'],
  [/^NZ\$$/, 'NZD'],
  [/\$|USD/, 'USD'],
  [/€|EUR/, 'EUR'],
  [/£|GBP/, 'GBP'],
];

interface Amount {
  value: number;
  currency: string;
  struck: boolean;
  labelled: boolean;
  secondary: boolean;
}

/**
 * Read the current price and the list price from a listing card.
 *
 * `price` is the first amount that is neither struck out nor part of another offer; `mrp` is the largest
 * struck-out or "MRP / List price"-labelled amount above it. When every amount is struck out or secondary
 * (a card showing only "2 new offers from ₹9,579") the first of those is taken as the price, since that is
 * what the shopper sees. Cards that style the list price with scrambled class names ("₹167 ₹999 83% off")
 * give it away with the discount: the amount right after the price counts as the list price only when the
 * stated percentage matches the two amounts.
 */
export function readCardPrices($: CheerioAPI, $card: Cheerio<AnyNode>): CardPrices {
  const amounts: Amount[] = [];
  let last: string | null = null;
  const used = new Set<AnyNode>();
  $card.find('*').addBack().contents().each((_, node) => {
    if (node.type !== 'text') return;
    const own = node.data ?? '';
    if (!/\d/.test(own)) return;
    // WooCommerce and many themes put the symbol and the number in separate elements: <bdi><span>£</span>64.00</bdi>.
    // Read the smallest enclosing element that holds both, once.
    let $scope = $(node).parent();
    let text = own;
    if (!HAS_SYMBOL.test(own)) {
      // only a bare number looks for its symbol nearby; "Item 1" next to "₹101" is a name, not the amount 1
      if (!/^\s*[\d.,  ]+\s*$/.test(own)) return;
      let found = false;
      for (let up = 0, $el = $scope; up < 3 && $el.length && !$el.is($card.parent()); up++, $el = $el.parent()) {
        const t = $el.text();
        if (t.length > 60) break;
        if (HAS_SYMBOL.test(t)) { $scope = $el; text = t; found = true; break; }
        // a currency mark drawn by an icon font is said in the screen-reader label (FirstCry: "Sale price RS 699")
        const label = $el.attr('aria-label')?.replace(/\bRS\b/g, 'Rs');
        if (label && HAS_SYMBOL.test(label) && label.includes(own.trim())) { $scope = $el; text = label; found = true; break; }
      }
      if (!found) return;
    }
    const scopeNode = $scope.get(0);
    if (text !== own && scopeNode) {
      if (used.has(scopeNode)) return;
      used.add(scopeNode);
    }
    // struck out inside this card only: a list around the cards may match too (IKEA's "…--compare-enabled")
    const strikeEl = $scope.closest(STRIKE).get(0);
    const cardEl = $card.get(0);
    const struck = Boolean(strikeEl && cardEl && (strikeEl === cardEl || $.contains(cardEl, strikeEl)));
    const context = blockText($, $scope, $card);
    const secondary = !struck && SECONDARY.test(context);
    for (const m of text.matchAll(AMOUNT)) {
      const symbol = m[1] ?? m[4]!;
      const amount = m[2] ?? m[3]!;
      const raw = toNumber(amount);
      // Indian amounts in lakhs and crores: "₹ 1.5 Lacs" is 1,50,000; a bare "L" only after decimals ("₹ 1.50 L"),
      // as "₹499 L" may be a size (NoBroker)
      const after = text.slice(m.index! + m[0].length);
      const unit = currencyOf(symbol) !== 'INR' ? null
        : /^\s*(?:lakhs?|lacs?)\b/i.test(after) || (/\.\d{1,2}$/.test(amount) && /^\s*L\b/.test(after)) ? 1e5
        : /^\s*(?:crores?|cr)\b/i.test(after) ? 1e7 : null;
      const value = raw !== null && unit ? Math.round(raw * unit) : raw;
      if (value === null || value <= 0) continue;
      const before = text.slice(0, m.index) || textBefore($scope, $);
      const labelled = /\b(?:MRP|M\.R\.P|List price|List|Was|Regular price|Compare at|Previous price|RRP|MSRP)\b\s*[:.]?\s*$/i.test(before);
      // Amazon repeats every price for screen readers ("₹23,490₹23,490"); one of each run is enough.
      const key = `${value}|${struck}|${secondary}`;
      if (key === last) continue;
      last = key;
      amounts.push({ value, currency: currencyOf(symbol), struck, labelled, secondary });
    }
  });
  if (!amounts.length) return { price: null, mrp: null, currency: null };

  const current = amounts.find((a) => !a.struck && !a.labelled && !a.secondary) ?? amounts.find((a) => !a.struck && !a.labelled) ?? amounts[0]!;
  const listed = amounts.filter((a) => (a.struck || a.labelled) && a !== current).map((a) => a.value);
  let mrp = listed.length ? Math.max(...listed) : null;
  if (mrp === null) mrp = discountListPrice($card.text(), amounts, current);
  return { price: current.value, mrp: mrp !== null && mrp > current.value ? mrp : null, currency: current.currency };
}

/** "₹167 ₹999 83% off": the amount after the price is the list price when the stated discount matches (±2 points). */
function discountListPrice(cardText: string, amounts: Amount[], current: Amount): number | null {
  const pct = /(\d{1,2})\s?%\s?off/i.exec(cardText);
  if (!pct) return null;
  // the matching percentage is the evidence here, so an offer line printed right after ("Upto ₹400 Off on Exchange")
  // that widens the amount's context does not disqualify it
  const next = amounts[amounts.indexOf(current) + 1];
  if (!next || next.value <= current.value) return null;
  const stated = Number(pct[1]);
  const actual = Math.round(((next.value - current.value) / next.value) * 100);
  return Math.abs(actual - stated) <= 2 ? next.value : null;
}

/** "1,23,456.78" / "1,234.56" → 1234.56; "1.234,56" / "59,99" → European decimals. */
function toNumber(raw: string): number | null {
  const s = raw.replace(/[  ]/g, '');
  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let normal: string;
  if (lastComma > lastDot && /,\d{1,2}$/.test(s)) normal = s.replace(/\./g, '').replace(',', '.');
  else normal = s.replace(/,/g, '');
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}

/**
 * The smallest surrounding text that can carry a label. A price sits in its own `<span>`, so the parents are
 * walked until one says more than the amount itself ("More Buying Choices ₹4,502.93 (2 used & new offers)")
 * and no further, which keeps the rest of the card out of the test.
 */
function blockText($: CheerioAPI, $parent: Cheerio<AnyNode>, $card: Cheerio<AnyNode>): string {
  let $el = $parent;
  for (let i = 0; i < 6 && $el.length; i++) {
    const text = $el.text();
    if (text.length >= 25 || $el.is($card)) return text.slice(0, 400);
    $el = $el.parent();
  }
  return $parent.text().slice(0, 400);
}

/** Whatever label sits immediately before an element, e.g. "M.R.P: " in "<span>M.R.P: </span><span>₹1,499</span>". */
function textBefore($scope: Cheerio<AnyNode>, $: CheerioAPI): string {
  const prev = ($scope.get(0) as Element | undefined)?.prev;
  if (prev) return prev.type === 'text' ? (prev as unknown as { data: string }).data : $(prev).text();
  return $scope.parent().text().slice(0, 40);
}

function currencyOf(symbol: string): string {
  for (const [re, code] of CURRENCY) if (re.test(symbol)) return code;
  return 'INR';
}

// ---- brand -------------------------------------------------------------------------------------------------

/** What one card offers as its brand: a short line of its own, and what supports it. */
export interface CardBrandCandidate {
  value: string;
  /** Tag and class of the element holding the line: the same slot on every card of one page. */
  slot: string;
  /** The element's class / id / test id says brand. */
  named: boolean;
  /** The product URL starts with the line ("/lala-luxury-teardrop-…"). */
  inUrl: boolean;
  /** The product's full name starts with the line ("Quechua Men's …"). */
  inName: boolean;
}

/** Labels, badges and offers that are short lines on cards but never a brand. */
const NOT_BRAND = /^(?:sponsored|ad|bestseller|best seller|#?\d+ best seller|amazon'?s choice|overall pick|hot deal|deal of the day|limited time deal|only few left|few left|new|new arrival|sale|on sale|clearance|trending|top rated|exclusive|featured|assured|free delivery|add to (?:compare|cart|basket|bag|wishlist)|read more|view details|quick view|out of stock|sold out|in stock|see options|choose options|select options|compare|wishlist|save|offer|coupon|bank offer|options|more colors|more colours|\+\s?\d+ more)$/i;
/** Elements that hold something else than a brand. */
// (not "color" / "size": text utilities such as Amazon's a-color-base / a-size-base-plus hold brand lines too)
const OTHER_ROLE = /name|title|heading|price|rating|review|star|offer|discount|badge|tag|label|delivery|shipping|stock|button|btn|cart|compare|wishlist|swatch|variant|desc/i;
const BRAND_ROLE = /brand|vendor|manufacturer|maker|designer|seller-name/i;

const slugOf = (s: string): string => s.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const plainOf = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The card's brand line, if it has one, with the evidence for it. Every short text of its own element is
 * considered, skipping names, titles, prices, ratings, badges and offers; a line inside an element named for the
 * brand wins, otherwise the first line that the product URL or the product name starts with, otherwise the
 * first plain short line (which only counts when the page as a whole confirms that slot, see `acceptCardBrands`).
 */
export function cardBrandCandidate($: CheerioAPI, $card: Cheerio<AnyNode>, name: string | null, productUrl: string): CardBrandCandidate | null {
  let path = '';
  try { path = new URL(productUrl).pathname.toLowerCase(); } catch { /* keep empty */ }
  const nameText = name ? plainOf(name) : '';
  const found: CardBrandCandidate[] = [];
  $card.find('*').each((_, node) => {
    const el = node as Element;
    const own = $(el).contents().filter((_, c) => c.type === 'text').text().replace(/\s+/g, ' ').trim();
    if (!own || own.length < 2 || own.length > 40) return;
    const words = own.split(' ');
    if (words.length > 4 || !/\p{L}/u.test(own) || HAS_SYMBOL.test(own) || /\d{2,}|%/.test(own) || NOT_BRAND.test(own)) return;
    if (nameText && plainOf(own) === nameText) return;
    // the element and its two parents say what the text is
    const roles: string[] = [];
    for (let n: Element | null = el, up = 0; n && up < 3; n = (n.parent as Element | null), up++) {
      if (!n.attribs) break;
      roles.push(`${n.attribs.class ?? ''} ${n.attribs.id ?? ''} ${n.attribs['data-testid'] ?? ''} ${n.attribs['data-test'] ?? ''} ${n.attribs.itemprop ?? ''} ${n.attribs['aria-label'] ?? ''}`);
    }
    const named = BRAND_ROLE.test(roles.join(' '));
    if (!named && OTHER_ROLE.test(roles[0] ?? '')) return;
    if (!named && el.tagName === 'a' && nameText.includes(plainOf(own))) return; // part of the product link text
    const slug = slugOf(own);
    const inUrl = slug.length >= 2 && path.split('/').some((seg) => seg.startsWith(`${slug}-`));
    const inName = nameText.startsWith(`${plainOf(own)} `);
    found.push({ value: own, slot: `${el.tagName}.${(el.attribs.class ?? '').trim()}`, named, inUrl, inName });
  });
  return found.find((c) => c.named) ?? found.find((c) => c.inUrl && c.inName) ?? found.find((c) => c.inUrl || c.inName) ?? found[0] ?? null;
}

/**
 * Which cards' brand candidates to keep, one decision for the whole page. A card keeps its line when its element
 * is named for the brand, or when both its URL and its name start with it. The rest keep theirs only when the
 * page confirms the slot: at least 60% of the cards carry a line in that same element, the lines differ from
 * card to card (a constant line is a label), and at least half of them are backed by their URL or their name.
 * That is how "Generic" on an Amazon card is read while a lone "Read more" is not.
 */
export function acceptCardBrands(candidates: Array<CardBrandCandidate | null>): Array<string | null> {
  const bySlot = new Map<string, CardBrandCandidate[]>();
  for (const c of candidates) if (c) bySlot.set(c.slot, [...(bySlot.get(c.slot) ?? []), c]);
  const confirmedSlots = new Set<string>();
  for (const [slot, list] of bySlot) {
    const distinct = new Set(list.map((c) => c.value.toLowerCase())).size;
    const backed = list.filter((c) => c.inUrl || c.inName || c.named).length;
    if (list.length >= Math.max(2, 0.6 * candidates.length) && distinct >= 2 && backed >= list.length / 2) confirmedSlots.add(slot);
  }
  return candidates.map((c) => (!c ? null : c.named || (c.inUrl && c.inName) || confirmedSlots.has(c.slot) ? c.value : null));
}
