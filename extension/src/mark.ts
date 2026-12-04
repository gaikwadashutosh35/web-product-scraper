// While a Full run reads product pages (1.10.2), the card of each product on the shop page the run started from is
// marked: a gold outline with "Reading…", then a green tick; every mark goes when the run ends. Only in that tab.

const STYLE = `[data-wps-mark]{outline:2px solid #8a6417!important;outline-offset:2px;border-radius:10px}
[data-wps-mark="reading"]{animation:wps-glow 1s ease-in-out infinite}
@keyframes wps-glow{50%{outline-color:rgba(138,100,23,.3)}}
[data-wps-mark]::after{content:"Reading…";position:absolute;left:8px;top:8px;z-index:2147483646;padding:2px 8px;border-radius:9px;background:#8a6417;color:#fff;font:600 11px/1.4 system-ui,sans-serif;pointer-events:none}
[data-wps-mark="done"]{outline-color:#1f6f5c!important}
[data-wps-mark="done"]::after{content:"✓";left:auto;right:8px;background:#1f6f5c}
@media (prefers-reduced-motion:reduce){[data-wps-mark]{animation:none}}`;

/** An address without its hash, query and trailing slash: how a card's link and a product URL are compared. */
const key = (href: string): string => { try { const u = new URL(href, location.href); return `${u.origin}${u.pathname.replace(/\/+$/, '')}`; } catch { return href; } };

/** The product's card: from a link to it, up to the largest box whose links all go to this product. */
function cardFor(url: string): HTMLElement | null {
  const want = key(url);
  const link = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find((a) => key(a.href) === want);
  if (!link) return null;
  let el: HTMLElement = link;
  while (el.parentElement && el.parentElement !== document.body && [...el.parentElement.querySelectorAll<HTMLAnchorElement>('a[href]')].every((a) => key(a.href) === want)) el = el.parentElement;
  return el;
}

/** Elements given position: relative here (the badge needs it), to put back when the marks go. */
const positioned = new Set<HTMLElement>();

export function mark(url: string, state: 'reading' | 'done' | 'clear'): void {
  if (state === 'clear') {
    for (const el of document.querySelectorAll<HTMLElement>('[data-wps-mark]')) el.removeAttribute('data-wps-mark');
    for (const el of positioned) el.style.position = '';
    positioned.clear();
    return;
  }
  const card = cardFor(url);
  if (!card) return;
  if (!document.getElementById('wps-mark-style')) document.head.append(Object.assign(document.createElement('style'), { id: 'wps-mark-style', textContent: STYLE }));
  if (getComputedStyle(card).position === 'static') { card.style.position = 'relative'; positioned.add(card); }
  card.setAttribute('data-wps-mark', state);
}
