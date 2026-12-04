/**
 * Turn "the element the user clicked" into a CSS selector that keeps working.
 *
 * Runs in the page (the picker, over DOM elements) and in tests (over cheerio), so it only sees the small
 * `PickNode` interface. A good selector here is one that (a) finds the clicked element as its FIRST match,
 * because field reading takes the first match, or for `all` mode matches the clicked element and its
 * look-alikes (every gallery photo, every product card), and (b) avoids what changes between page loads or
 * between products: generated ids, hashed class names ("KzDlHZ", "css-1x2y3z"), state classes ("active"),
 * text, and positions when anything better exists.
 */
export interface PickNode {
  tag: string;
  id: string | null;
  classes: string[];
  attr(name: string): string | null;
  parent(): PickNode | null;
  /** 1-based position among siblings with the same tag (for :nth-of-type). */
  indexOfType(): number;
  /** The same element? */
  is(other: PickNode): boolean;
  /** Element children, in order. */
  children(): PickNode[];
}

export interface SelectorHost<N extends PickNode> {
  /** Every element the selector matches, in document order. Throws on an invalid selector. */
  query(selector: string): N[];
}

export type PickMode = 'single' | 'all';

export interface InferredSelector {
  selector: string;
  /** How many elements it matches on this page. */
  matches: number;
  /** Why it was chosen, for the panel. */
  how: string;
}

const SINGULAR_TAGS = new Set(['h1', 'main']);

/** Attributes that name what an element IS, and stay the same for every product. */
const STABLE_ATTRS = ['itemprop', 'data-testid', 'data-test', 'data-qa', 'data-cy', 'data-component-type', 'data-automation-id', 'data-role', 'data-hook', 'data-ui-id'];
/** Attributes whose VALUE differs per product: good to find a card, useless inside a selector. */
const PER_ITEM_ATTRS = new Set(['data-asin', 'data-id', 'data-product-id', 'data-sku', 'data-pid']);

const STATE_CLASS = /^(?:is|has)-|^(?:active|selected|current|hover|focus|focused|open|opened|closed|visible|hidden|show|shown|lazy|lazyload|lazyloaded|loaded|loading|disabled|swiper-slide-active|slick-current|slick-active)$/i;

const UTILITY_CLASS = /^(?:group|peer|container|flex|grid|block|inline|inline-block|inline-flex|hidden|contents|relative|absolute|fixed|sticky|static|truncate|uppercase|lowercase|capitalize|italic|underline|no-underline|line-through|sr-only|not-sr-only|visible|invisible|shrink|grow|clearfix|row|col|(?:-?(?:m|p)[trblxy]?|flex|grid-cols|grid-rows|w|h|min-w|min-h|max-w|max-h|gap|gap-x|gap-y|space-x|space-y|text|font|leading|tracking|bg|border|rounded|shadow|ring|outline|items|justify|content|self|place|order|z|top|left|right|bottom|inset|opacity|overflow|object|aspect|basis|col|row|cursor|transition|duration|ease|transform|scale|rotate|translate|line-clamp|whitespace|break|align|decoration|fill|stroke)-.+)$/;

/** A class written by a person ("product-title", "a-offscreen", "productTitle"), not by a CSS-in-JS hasher. */
export function isStableClass(name: string): boolean {
  if (name.length < 3 || name.length > 40) return false;
  if (STATE_CLASS.test(name)) return false;
  // layout utilities (Tailwind and friends) describe how the element looks today, not what it is
  if (/[!:[\]/.]/.test(name) || UTILITY_CLASS.test(name)) return false;
  if (/^(?:css|sc|jsx|emotion|styled|chakra|mui-[a-z]*-?\d|tw-\d)/i.test(name) && /\d/.test(name)) return false;
  if (/^(?:css|sc|jsx)-[a-z0-9]+$/i.test(name)) return false;
  for (const part of name.split(/[-_]+/).filter(Boolean)) {
    // letters and digits mixed in one word: "yRaY8j", "3I9", "a1b2c3"
    if (/\d/.test(part) && /[a-z]/i.test(part) && !/^\d+(?:px|col|x\d+)?$|^(?:h|col|w|mt|mb|p|m|grid|span)\d+$/i.test(part)) return false;
    // random mixed case: "KzDlHZ" (camelCase words like "productTitle" have one capital per word)
    const capitals = (part.match(/[A-Z]/g) ?? []).length;
    if (capitals >= 2 && part.length <= 10 && capitals / part.length > 0.3 && part !== part.toUpperCase()) return false;
  }
  return true;
}

/** An id a template wrote ("productTitle", "price"), not a framework counter (":r3:", "ember123", a UUID). */
export function isStableId(id: string): boolean {
  if (!id || id.length > 50) return false;
  if (/^[:\d]|^(?:ember|react|radix|headlessui|mui|rc_|__next|vue|ng-|j_id)/i.test(id)) return false;
  if (/\d{3,}|[a-f0-9]{8,}/i.test(id)) return false;
  // counters in ids: "a-autoid-0-announce", "field-12", "uid_3"
  if (/autoid|uuid|(?:^|[-_])uid(?:$|[-_])|random/i.test(id) || id.split(/[-_]+/).some((part) => /^\d+$/.test(part))) return false;
  return isStableClass(id) || /^[a-z]+$/i.test(id);
}

const cssEscape = (value: string): string => value.replace(/(["\\])/g, '\\$1');
const identEscape = (value: string): string => value.replace(/([^a-zA-Z0-9_-])/g, '\\$1');

/** Selectors that describe this element alone, most specific and most stable first. */
function ownSelectors(node: PickNode, mode: PickMode): string[] {
  const tag = node.tag.toLowerCase();
  const out: string[] = [];
  if (mode === 'single' && node.id && isStableId(node.id)) out.push(`#${identEscape(node.id)}`);
  for (const name of STABLE_ATTRS) {
    const v = node.attr(name);
    if (v && v.length <= 60 && !/\d{4,}/.test(v)) out.push(`${tag}[${name}="${cssEscape(v)}"]`);
  }
  // the bare tag outlives any class name, but only for elements a page has one of: the product heading ("h1").
  // "span" or "div" being first on the page where it was picked says nothing about the next product page.
  if (mode === 'single' && SINGULAR_TAGS.has(tag)) out.push(tag);
  const classes = node.classes.filter(isStableClass);
  if (classes.length) {
    out.push(`${tag}.${classes.slice(0, 2).map(identEscape).join('.')}`);
    if (classes.length > 1) out.push(`${tag}.${identEscape(classes[0]!)}`);
  }
  for (const name of PER_ITEM_ATTRS) if (mode === 'all' && node.attr(name) !== null) out.push(`${tag}[${name}]`);
  if (mode === 'all') out.push(tag);
  return out;
}

/** The ancestors, nearest first, up to `max`. */
function ancestors(node: PickNode, max: number): PickNode[] {
  const out: PickNode[] = [];
  for (let p = node.parent(); p && out.length < max; p = p.parent()) {
    if (p.tag.toLowerCase() === 'html') break;
    out.push(p);
  }
  return out;
}

/**
 * How many look-alikes the clicked element has: the product cards of a grid, the photos of a gallery strip.
 * The repeated unit is not always the clicked element itself (a thumbnail <img> sits alone in its own <li>),
 * so the nearest ancestor, up to four levels, that has same-shaped siblings decides.
 */
function lookAlikeCount(node: PickNode): number {
  let unit: PickNode | null = node;
  for (let level = 0; unit && level <= 4; level++, unit = unit.parent()) {
    const parent = unit.parent();
    if (!parent) break;
    const shape = shapeOf(unit);
    const count = childrenOf(parent).filter((c) => shapeOf(c) === shape).length;
    if (count >= 2) return count;
  }
  return 1;
}

function shapeOf(n: PickNode): string {
  return `${n.tag.toLowerCase()}.${n.classes.filter(isStableClass).sort().join('.')}`;
}

/** Element children of a node, via the siblings the interface exposes. */
function childrenOf(parent: PickNode): PickNode[] {
  return parent.children();
}

/** A plain structural path from the nearest stable anchor (or the body) down to the node, positions included. */
function pathTo(node: PickNode): string | null {
  const steps: string[] = [];
  for (let n: PickNode | null = node; n; n = n.parent()) {
    const tag = n.tag.toLowerCase();
    if (tag === 'html') break;
    if (tag === 'body') { steps.unshift('body'); break; }
    if (n.id && isStableId(n.id)) { steps.unshift(`#${identEscape(n.id)}`); break; }
    steps.unshift(`${tag}:nth-of-type(${n.indexOfType()})`);
    if (steps.length > 30) return null;
  }
  return steps.join(' > ');
}

function tryQuery<N extends PickNode>(host: SelectorHost<N>, selector: string): N[] | null {
  try {
    return host.query(selector);
  } catch {
    return null;
  }
}

/**
 * The selector for a picked element.
 *
 * `single`: the first match must be the clicked element (a name, a price, the next-page link). The shortest
 * stable selector that does that wins; an ancestor is added only when needed to rule out an earlier match.
 * `all`: the selector must match the clicked element and should match all its look-alikes without spilling
 * far beyond them (gallery photos, product cards). A position path is the last resort in both modes.
 */
export function inferSelector<N extends PickNode>(node: N, host: SelectorHost<N>, mode: PickMode): InferredSelector | null {
  const own = ownSelectors(node, mode);
  const ups = ancestors(node, 6);

  if (mode === 'single') {
    const firstIsNode = (sel: string): number | null => {
      const found = tryQuery(host, sel);
      return found && found.length && found[0]!.is(node) ? found.length : null;
    };
    for (const sel of own) {
      const n = firstIsNode(sel);
      if (n !== null) return { selector: sel, matches: n, how: n === 1 ? 'unique on the page' : 'first match on the page' };
    }
    const tag = node.tag.toLowerCase();
    // a parent named by an id or a semantic attribute ("#corePrice_feature_div") is a better anchor than a
    // nearer parent named only by a class, so every such parent is tried before any class-named one
    const scopes = ups.flatMap((anc) => ownSelectors(anc, 'single').filter((s) => s !== anc.tag.toLowerCase()));
    const strong = scopes.filter((s) => s.startsWith('#') || s.includes('['));
    const weak = scopes.filter((s) => !strong.includes(s));
    for (const up of [...strong, ...weak]) {
      for (const sel of [...own.filter((o) => o !== tag).map((o) => `${up} ${o}`), `${up} ${tag}`]) {
        const n = firstIsNode(sel);
        if (n !== null) return { selector: sel, matches: n, how: 'scoped by a stable parent' };
      }
    }
    const path = pathTo(node);
    if (path) {
      const n = firstIsNode(path);
      if (n !== null) return { selector: path, matches: n, how: 'position on the page (no stable name found; may break when the layout changes)' };
    }
    return null;
  }

  // all
  const target = lookAlikeCount(node);
  const tag = node.tag.toLowerCase();
  let best: { selector: string; matches: number; how: string; score: number } | null = null;
  const consider = (sel: string, how: string): void => {
    const found = tryQuery(host, sel);
    if (!found || !found.some((f) => f.is(node))) return;
    const n = found.length;
    // cover the look-alikes, overshoot as little as possible, shorter selectors break less
    const score = (n >= target ? 0 : (target - n) * 10) + Math.max(0, n - target) + sel.length / 200;
    if (!best || score < best.score) best = { selector: sel, matches: n, how, score };
  };
  const exact = (): boolean => best !== null && (best as { matches: number }).matches === target;
  // The look-alike count only sees one row of a grid (4 cards per row, 40 on the page), so a NAME that covers
  // the clicked element is trusted over a closer count, unless it spills far beyond the group.
  const named = (): boolean => {
    const b = best as { selector: string; matches: number } | null;
    return b !== null && b.selector !== tag && !b.selector.includes(':nth-of-type') && b.matches <= Math.max(target * 12, target + 60);
  };
  for (const sel of own) consider(sel, 'every element named like the one clicked');
  const ownBest = best as { selector: string; matches: number; how: string } | null;
  if (ownBest && named() && ownBest.matches <= Math.max(target * 3, target + 12)) return { selector: ownBest.selector, matches: ownBest.matches, how: ownBest.how };
  // scope by a named block only when the element's own name is not enough (it overshoots or names nothing)
  for (const anc of ups.slice(0, 4)) {
    if (exact()) break;
    for (const up of ownSelectors(anc, 'single').filter((s) => s !== anc.tag.toLowerCase())) {
      if (exact()) break;
      for (const o of own) consider(`${up} ${o}`, 'every look-alike inside the same block');
      consider(`${up} ${tag}`, `every ${tag} inside the same block`);
    }
  }
  // shops styled only with utility classes have no names at all: the repeated unit's place in the page is then
  // the most precise description, and it is compared on the same terms as everything above
  if (!exact() && !named()) {
    let unit: PickNode = node;
    let suffix = '';
    for (let level = 0; level <= 4; level++) {
      const parent = unit.parent();
      if (!parent) break;
      const count = parent.children().filter((c) => shapeOf(c) === shapeOf(unit)).length;
      if (count >= 2) {
        const path = pathTo(parent);
        if (path) consider(`${path} > ${unit.tag.toLowerCase()}${suffix}`, 'position on the page (no stable name found; may break when the layout changes)');
        break;
      }
      // the repeated unit is an ancestor (li > a > img): select the clicked kind of element inside each unit
      suffix = ` ${tag}`;
      unit = parent;
    }
  }
  if (!best) return null;
  const { selector, matches, how } = best as { selector: string; matches: number; how: string };
  return { selector, matches, how };
}
