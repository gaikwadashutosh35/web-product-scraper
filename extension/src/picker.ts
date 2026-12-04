// The element picker: injected into the shop tab only when the user presses "Pick" in the panel (so it adds
// nothing to pages that are just being read). It outlines the element under the mouse, and on click turns it
// into a selector with the same inference the tests run (src/profile/selector.ts). The click itself is swallowed
// so the shop does not navigate or add to cart. Everything shown on the page is plain text in a shadow root.
import { inferSelector, isStableClass, type PickMode, type PickNode, type SelectorHost } from '../../src/profile/selector.js';

declare global {
  interface Window { __rmPickerLoaded?: boolean }
}

/** What the panel asks for. `field` picks one value, `images` a gallery photo, `card` a product card, `link` a next-page link. */
export interface PickRequest { type: 'pick'; kind: 'field' | 'images' | 'card' | 'link'; label: string }
export interface PickResult {
  selector: string;
  matches: number;
  how: string;
  /** What the rule reads on this page: the text / link, the first photo URLs, or the product URLs of the cards. */
  sample: string | null;
  images?: string[];
  productUrls?: string[];
}

class DomPickNode implements PickNode {
  constructor(readonly el: Element) {}
  get tag(): string { return this.el.tagName.toLowerCase(); }
  get id(): string | null { return this.el.id || null; }
  get classes(): string[] { return [...this.el.classList]; }
  attr(name: string): string | null { return this.el.getAttribute(name); }
  parent(): DomPickNode | null { return this.el.parentElement ? new DomPickNode(this.el.parentElement) : null; }
  indexOfType(): number {
    let i = 1;
    for (let s = this.el.previousElementSibling; s; s = s.previousElementSibling) if (s.tagName === this.el.tagName) i++;
    return i;
  }
  children(): DomPickNode[] { return [...this.el.children].map((c) => new DomPickNode(c)); }
  is(other: PickNode): boolean { return other instanceof DomPickNode && other.el === this.el; }
}

const domHost: SelectorHost<DomPickNode> = {
  query: (selector) => [...document.querySelectorAll(selector)].map((el) => new DomPickNode(el)),
};

const shape = (el: Element): string => `${el.tagName}.${[...el.classList].filter(isStableClass).sort().join('.')}`;

/** The repeated block around a click that holds a product link: the card. */
function cardAround(start: Element): Element | null {
  for (let el: Element | null = start; el && el !== document.body; el = el.parentElement) {
    const parent = el.parentElement;
    if (!parent) break;
    const s = shape(el);
    const alike = [...parent.children].filter((c) => shape(c) === s && c.querySelector('a[href]'));
    if (alike.length >= 2 && (el.matches('a[href]') || el.querySelector('a[href]'))) return el;
  }
  return null;
}

function imageAt(target: Element, x: number, y: number): HTMLImageElement | null {
  if (target instanceof HTMLImageElement) return target;
  // galleries often lay a transparent zoom layer over the photo
  const under = document.elementsFromPoint(x, y).find((e): e is HTMLImageElement => e instanceof HTMLImageElement);
  return under ?? target.querySelector('img');
}

/** The element a click means, for the kind of rule being taught. Null = not a sensible target (keep picking). */
function resolve(kind: PickRequest['kind'], target: Element, x: number, y: number): { el: Element; mode: PickMode } | null {
  if (kind === 'images') { const img = imageAt(target, x, y); return img ? { el: img, mode: 'all' } : null; }
  if (kind === 'card') { const card = cardAround(target); return card ? { el: card, mode: 'all' } : null; }
  if (kind === 'link') { const a = target.closest('a[href]'); return a ? { el: a, mode: 'single' } : null; }
  return { el: target, mode: 'single' };
}

const text = (el: Element | null | undefined): string | null => {
  const t = (el?.getAttribute('content') ?? (el as HTMLElement | null)?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, 200) : null;
};

const imageUrl = (img: Element): string | null => {
  const i = img as HTMLImageElement;
  return i.currentSrc || i.src || i.getAttribute('data-src') || null;
};

function describe(kind: PickRequest['kind'], selector: string): Pick<PickResult, 'sample' | 'images' | 'productUrls'> {
  const found = [...document.querySelectorAll(selector)];
  if (kind === 'images') {
    const images = [...new Set(found.map(imageUrl).filter((u): u is string => Boolean(u)))].slice(0, 12);
    return { sample: `${images.length} photo(s)`, images };
  }
  if (kind === 'card') {
    const urls = found.map((c) => (c.matches('a[href]') ? c : c.querySelector('a[href]')) as HTMLAnchorElement | null)
      .map((a) => a?.href).filter((u): u is string => Boolean(u) && new URL(u!).hostname === location.hostname);
    const productUrls = [...new Set(urls)];
    return { sample: `${productUrls.length} product(s)`, productUrls };
  }
  if (kind === 'link') {
    const a = found[0] as HTMLAnchorElement | undefined;
    return { sample: a?.href ?? null };
  }
  return { sample: text(found[0]) };
}

// ---- overlay ------------------------------------------------------------------------------------------
function overlay(label: string): { box: HTMLDivElement; tip: HTMLDivElement; remove: () => void; say: (s: string) => void } {
  const host = document.createElement('div');
  host.setAttribute('data-web-product-scraper', 'picker');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .box { position: fixed; border: 2px solid #b8862b; background: rgba(201,169,92,.18); border-radius: 3px; transition: all .06s; pointer-events: none; }
    .bar { position: fixed; left: 50%; top: 12px; transform: translateX(-50%); background: #1c1b19; color: #fff; font: 600 13px/1.3 system-ui, sans-serif;
           padding: 8px 14px; border-radius: 999px; box-shadow: 0 4px 18px rgba(0,0,0,.25); max-width: 90vw; }
    .bar small { font-weight: 400; opacity: .75; margin-left: 8px; }
    .tip { position: fixed; background: #fff; color: #1c1b19; font: 12px/1.3 system-ui, sans-serif; padding: 3px 7px; border-radius: 4px; border: 1px solid #b8862b; pointer-events: none; }`;
  const box = document.createElement('div'); box.className = 'box';
  const tip = document.createElement('div'); tip.className = 'tip';
  const bar = document.createElement('div'); bar.className = 'bar';
  const main = document.createElement('span'); main.textContent = label;
  const small = document.createElement('small'); small.textContent = 'Esc to cancel';
  bar.append(main, small);
  root.append(style, box, tip, bar);
  document.documentElement.appendChild(host);
  return { box, tip, remove: () => host.remove(), say: (s) => { main.textContent = s; } };
}

function place(box: HTMLElement, el: Element): void {
  const r = el.getBoundingClientRect();
  Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, display: 'block' });
}

let cancelCurrent: (() => void) | null = null;

function pick(req: PickRequest): Promise<PickResult | { cancelled: true } | { error: string }> {
  cancelCurrent?.();
  return new Promise((resolveResult) => {
    const ui = overlay(req.label);
    let current: { el: Element; mode: PickMode } | null = null;
    const isOurs = (e: Event): boolean => Boolean((e.target as Element | null)?.closest?.('[data-web-product-scraper]'));

    const onMove = (e: MouseEvent): void => {
      const t = e.target as Element | null;
      if (!t || isOurs(e)) return;
      current = resolve(req.kind, t, e.clientX, e.clientY);
      if (current) {
        place(ui.box, current.el);
        ui.tip.textContent = current.el.tagName.toLowerCase();
        Object.assign(ui.tip.style, { left: `${Math.min(e.clientX + 12, innerWidth - 120)}px`, top: `${Math.min(e.clientY + 14, innerHeight - 30)}px`, display: 'block' });
      } else {
        ui.box.style.display = 'none';
        ui.tip.style.display = 'none';
      }
    };
    // the shop must not react to the picking click (links, add to cart, gallery zoom)
    const swallow = (e: Event): void => { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); };
    const onClick = (e: MouseEvent): void => {
      swallow(e);
      const t = e.target as Element | null;
      const chosen = t ? resolve(req.kind, t, e.clientX, e.clientY) : null;
      if (!chosen) {
        ui.say(req.kind === 'card' ? 'That is not inside a product card: click a product in the grid' : req.kind === 'link' ? 'Click a link (the "next page" arrow or number)' : req.kind === 'images' ? 'Click a product photo' : req.label);
        return;
      }
      const inferred = inferSelector(new DomPickNode(chosen.el), domHost, chosen.mode);
      finish(inferred ? { ...inferred, ...describe(req.kind, inferred.selector) } : { error: 'No selector could describe that element. Try clicking closer to the value itself.' });
    };
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { swallow(e); finish({ cancelled: true }); } };
    const onScroll = (): void => { if (current) place(ui.box, current.el); };

    const events: Array<[string, EventListener]> = [
      ['mousemove', onMove as EventListener], ['click', onClick as EventListener], ['keydown', onKey as EventListener],
      ['mousedown', swallow], ['mouseup', swallow], ['pointerdown', swallow], ['pointerup', swallow], ['auxclick', swallow], ['contextmenu', swallow],
    ];
    for (const [name, fn] of events) window.addEventListener(name, fn, true);
    window.addEventListener('scroll', onScroll, true);

    function finish(result: PickResult | { cancelled: true } | { error: string }): void {
      for (const [name, fn] of events) window.removeEventListener(name, fn, true);
      window.removeEventListener('scroll', onScroll, true);
      ui.remove();
      cancelCurrent = null;
      resolveResult(result);
    }
    cancelCurrent = () => finish({ cancelled: true });
  });
}

/** Outline every element a rule matches for a few seconds, and bring the first into view. */
function highlight(selector: string): { matches: number } | { error: string } {
  let found: Element[];
  try { found = [...document.querySelectorAll(selector)]; } catch { return { error: 'not a valid selector' }; }
  if (found.length) found[0]!.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const host = document.createElement('div');
  host.setAttribute('data-web-product-scraper', 'highlight');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  const boxes = found.slice(0, 200).map(() => {
    const b = document.createElement('div');
    b.style.cssText = 'position: fixed; border: 2px solid #b8862b; background: rgba(201,169,92,.15); border-radius: 3px; pointer-events: none;';
    root.appendChild(b);
    return b;
  });
  document.documentElement.appendChild(host);
  let frames = 0;
  const follow = (): void => {
    found.slice(0, 200).forEach((el, i) => place(boxes[i]!, el));
    if (++frames < 240) requestAnimationFrame(follow); else host.remove();
  };
  follow();
  return { matches: found.length };
}

if (!window.__rmPickerLoaded) {
  window.__rmPickerLoaded = true;
  chrome.runtime.onMessage.addListener((msg: { type?: string; kind?: PickRequest['kind']; label?: string; selector?: string }, _sender, sendResponse) => {
    if (msg?.type === 'pick' && msg.kind) {
      void pick({ type: 'pick', kind: msg.kind, label: msg.label ?? 'Click the element' }).then(sendResponse);
      return true;
    }
    if (msg?.type === 'pick-cancel') { cancelCurrent?.(); sendResponse({ ok: true }); return false; }
    if (msg?.type === 'highlight' && msg.selector) { sendResponse(highlight(msg.selector)); return false; }
    return false;
  });
}
