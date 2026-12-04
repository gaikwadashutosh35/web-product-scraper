// The PDF catalogue: the side panel puts the shown rows (in export order, with their codes) into session storage
// and opens this page; it lays them out three per row (six per A4 page with the extra photos) and opens Chrome's
// print window ("Save as PDF", which keeps the links clickable). Page 1 starts with the business header (logo,
// name, address, GST, WhatsApp / email / website / Instagram links); the later pages carry the name and the
// WhatsApp number in the top margin (@page margin boxes), every page the date and "Page x of y" at the bottom.
// Each product gets a WhatsApp button: a chat to the business number with the product's details typed in.
import { money, parseBusiness, productMessage, waLink, waNumber, webLink, type Business } from './contact.js';
import type { ScrapedItem } from './types.js';

interface Catalogue { items: ScrapedItem[]; business: Business; markupOn: boolean; at: number }

const $ = (id: string) => document.getElementById(id) as HTMLElement;
/** a CSS string literal for content: … */
const cssString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string | null): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function link(href: string, text: string, cls = ''): HTMLAnchorElement {
  const a = el('a', cls, text);
  a.href = href; a.target = '_blank'; a.rel = 'noopener';
  return a;
}

function card(it: ScrapedItem, b: Business): HTMLElement {
  const c = el('div', 'card');
  const [first, ...rest] = it.images;
  if (first) { const img = el('img', 'main'); img.src = first; img.alt = it.name ?? ''; c.appendChild(img); }
  if (rest.length) {
    const t = el('div', 'thumbs');
    for (const u of rest.slice(0, 3)) { const img = el('img', ''); img.src = u; img.alt = ''; t.appendChild(img); }
    c.appendChild(t);
  }
  if (it.code) c.appendChild(el('div', 'code', it.code));
  c.appendChild(el('div', 'title', it.name ?? it.url));
  if (it.description) c.appendChild(el('div', 'desc', it.description.slice(0, 220)));
  const foot = el('div', 'foot');
  const shown = it.yourPrice ?? it.price;
  if (b.showPrices && shown !== null && shown !== undefined) {
    const p = el('div', 'price', money(shown, it.currency));
    if (it.mrp && it.mrp > shown) p.appendChild(el('s', '', money(it.mrp, it.currency)));
    foot.appendChild(p);
  }
  const wa = waLink(b.whatsapp, productMessage(it, b.showPrices));
  if (wa) foot.appendChild(link(wa, 'WhatsApp', 'wa'));
  if (foot.childElementCount) c.appendChild(foot);
  return c;
}

/** Page 1: logo, name, address and GST on the left, the clickable contacts on the right. */
function header(b: Business, logo: string | null): void {
  const head = $('head');
  if (!b.name && !logo && !b.address && !b.whatsapp && !b.email && !b.website && !b.instagram && !b.gst) { head.hidden = true; return; }
  const left = el('div', 'who');
  if (logo) { const img = el('img', 'logo'); img.src = logo; img.alt = b.name; left.appendChild(img); }
  const text = el('div', '');
  if (b.name) text.appendChild(el('div', 'name', b.name));
  if (b.address) text.appendChild(el('div', 'addr', b.address));
  if (b.gst) text.appendChild(el('div', 'gst', `GSTIN: ${b.gst}`));
  left.appendChild(text);
  const right = el('div', 'contacts');
  const wa = waLink(b.whatsapp, 'Hi, I saw your catalogue.');
  if (wa) right.appendChild(link(wa, `WhatsApp +${waNumber(b.whatsapp)}`, 'wa'));
  if (b.email) right.appendChild(link(`mailto:${b.email}`, b.email));
  const site = webLink(b.website);
  if (site) right.appendChild(link(site, b.website.replace(/^https?:\/\//i, '').replace(/\/$/, '')));
  const insta = webLink(b.instagram, true);
  if (insta) right.appendChild(link(insta, `Instagram @${insta.split('/').filter(Boolean).pop()}`));
  head.append(left, right);
}

/** Resolve when every image has loaded or failed, or after a time limit (a slow CDN must not block printing). */
function imagesReady(limitMs: number): Promise<void> {
  const pending = [...document.images].filter((i) => !i.complete).map((i) => new Promise<void>((r) => { i.addEventListener('load', () => r(), { once: true }); i.addEventListener('error', () => r(), { once: true }); }));
  return Promise.race([Promise.all(pending).then(() => undefined), new Promise<void>((r) => setTimeout(r, limitMs))]);
}

async function main(): Promise<void> {
  const { catalogue } = (await chrome.storage.session.get('catalogue')) as { catalogue?: Catalogue };
  if (!catalogue?.items?.length) { $('cards').innerHTML = '<div class="empty">Nothing to show: open the catalogue again from the extension\'s side panel.</div>'; $('bar-text').textContent = 'No products.'; return; }
  const items = catalogue.items;
  const b = parseBusiness(catalogue.business);
  const { catalogueLogo } = await chrome.storage.local.get('catalogueLogo');
  header(b, typeof catalogueLogo === 'string' ? catalogueLogo : null);
  const date = new Date(catalogue.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  const wa = waNumber(b.whatsapp);
  const style = document.createElement('style');
  // later pages: name and number in the top margin; page 1 has the full header instead
  style.textContent = `@page {
    ${b.name ? `@top-left { content: ${cssString(b.name)}; font: 600 12pt system-ui, sans-serif; color: #1c1a18; }` : ''}
    ${wa ? `@top-right { content: ${cssString(`WhatsApp +${wa}`)}; font: 10pt system-ui, sans-serif; color: #6f6a62; }` : ''}
    @bottom-left { content: ${cssString(date)}; font: 9pt system-ui, sans-serif; color: #6f6a62; }
    @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 9pt system-ui, sans-serif; color: #6f6a62; }
  }
  @page :first { @top-left { content: none; } @top-right { content: none; } }`;
  document.head.appendChild(style);
  document.title = b.name ? `${b.name} – catalogue ${date}` : `Product catalogue ${date}`;
  const box = $('cards');
  for (const it of items) box.appendChild(card(it, b));
  $('bar-text').innerHTML = `<b>${items.length}</b>&nbsp;product(s) · loading photos…`;
  await imagesReady(20_000);
  $('bar-text').innerHTML = `<b>${items.length}</b>&nbsp;product(s). In the print window choose <b>Save as PDF</b>; the WhatsApp and other links stay clickable.`;
  const button = $('print') as HTMLButtonElement;
  button.disabled = false;
  button.addEventListener('click', () => window.print());
  window.print();
}

void main();
