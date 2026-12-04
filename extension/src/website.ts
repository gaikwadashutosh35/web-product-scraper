// The catalogue website (1.10.0): the pages of a static shop site built from the products the user keeps.
// Design: extension-store/mockups/catalogue-site/DESIGN.md (every product wears its shop tag; the code on the tag is
// what customers send on WhatsApp). Pure functions: the panel adds the photos, logo, fonts, site.css and site.js
// (extension/website/) and zips it all for Netlify Drop.
import { money, productMessage, waLink, webLink } from './contact.js';
import type { ScrapedItem } from './types.js';
import { assignCodes, chronological, descriptionOf, download, reviewsWidget, type MediaProgress } from './exports.js';
import { zipStored } from './xlsx.js';
import { markupPrice, type Markup } from './view.js';

export interface SiteShop {
  name: string;
  /** The big line on the home page (the promise), and the line under it. */
  headline: string;
  tagline: string;
  whatsapp: string;
  address: string;
  instagram: string;
  /** The published address (https://….netlify.app), for canonical links and the sitemap; '' when not known yet. */
  url: string;
  showPrices: boolean;
  currency: string;
  /** The shop colour (#rrggbb). */
  accent: string;
  /** The logo's file name in the ZIP, or null. */
  logo: string | null;
}

export interface SiteProduct {
  code: string;
  name: string;
  price: number | null;
  mrp: number | null;
  /** Top level (tabs on the home page, shown when there is more than one) and category (chips). */
  collection: string;
  category: string;
  description: string;
  /** Paths in the ZIP: full size for the product page, small for the cards (same order). */
  photos: string[];
  thumbs: string[];
  /** The product's reviews as a ready carousel (1.12.0); none when no reviews were read. */
  reviews?: string;
}

export interface SiteFile { name: string; text: string }

const esc = (s: string | number | null | undefined): string => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'all';
const short = (s: string, n: number): string => (s.length <= n ? s : s.slice(0, n).replace(/\s+\S*$/, '').replace(/[,;:&]+$/, ''));
const jsonLd = (o: unknown): string => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;

// ---- the shop colour: fills use it as it is; text uses a darker shade when it is too light for AA on white
const channels = (h: string): number[] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function luminance(h: string): number {
  const c = channels(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
const contrast = (a: string, b: string): number => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };
const darker = (h: string, f: number): string => '#' + channels(h).map((v) => Math.trunc(v * f).toString(16).padStart(2, '0')).join('');

/** --accent for fills, --accent-ink for text (AA on white), --on-accent for text on a fill. */
export function colourTokens(accent: string): { accent: string; ink: string; on: string } {
  const a = /^#[0-9a-f]{6}$/i.test(accent) ? accent.toLowerCase() : '#121212';
  let ink = a;
  while (contrast(ink, '#ffffff') < 4.6) ink = darker(ink, 0.92);
  return { accent: a, ink, on: contrast('#ffffff', a) >= 4.5 ? '#ffffff' : '#121212' };
}

/** The description as paragraphs; "Label: text" lines become a list, and a short line just before them its heading. */
export function descHtml(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const out: string[] = [];
  let items: string[] = [];
  const flush = () => { if (items.length) out.push(`<ul>${items.join('')}</ul>`); items = []; };
  const pair = /^([^:.]{2,40}):\s+(.+)$/;
  lines.forEach((l, i) => {
    const m = pair.exec(l);
    if (m) { items.push(`<li><b>${esc(m[1])}</b> ${esc(m[2])}</li>`); return; }
    flush();
    out.push(l.length < 40 && !l.endsWith('.') && pair.test(lines[i + 1] ?? '') ? `<h2>${esc(l)}</h2>` : `<p>${esc(l)}</p>`);
  });
  flush();
  return out.join('');
}

const ICON = {
  wa: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.2c0-.1-.2-.2-.5-.3z"/></svg>',
  ...Object.fromEntries(Object.entries({
    l: '<path d="m15 18-6-6 6-6"/>', r: '<path d="m9 18 6-6-6-6"/>', back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', share: '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13"/>',
    filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  }).map(([k, v]) => [k, `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${v}</svg>`])),
} as Record<string, string>;

export function buildSite(shop: SiteShop, products: SiteProduct[]): SiteFile[] {
  const base = shop.url.trim().replace(/\/+$/, '');
  const price = (p: SiteProduct): number | null => (shop.showPrices ? p.price : null);
  const fmt = (v: number) => esc(money(v, shop.currency));
  const wa = (p?: SiteProduct): string | null => waLink(shop.whatsapp, p ? productMessage({ code: p.code, name: p.name, price: price(p), currency: shop.currency }, shop.showPrices) : `Hi ${shop.name}, I have a question.`);
  const tokens = colourTokens(shop.accent);
  const insta = webLink(shop.instagram, true);

  const tag = (p: SiteProduct, label = false): string => {
    const pr = price(p);
    return `<span class="tag" ${label ? `aria-label="Code ${esc(p.code)}"` : 'aria-hidden="true"'}><b class="num">${esc(p.code)}</b>${pr !== null ? `<span class="num">${fmt(pr)}</span>` : ''}</span>`;
  };
  const card = (p: SiteProduct, up = '', eager = false): string => {
    const href = `${up}p/${encodeURIComponent(p.code)}.html`;
    const imgs = p.thumbs.map((u, i) => `<img ${i ? 'data-src' : 'src'}="${up}${esc(u)}" alt="" width="480" height="480" ${eager && !i ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" draggable="false">`).join('');
    const nav = p.thumbs.length > 1
      ? `<button type="button" class="arrow prev" aria-label="Previous photo of ${esc(p.name)}">${ICON.l}</button><button type="button" class="arrow next" aria-label="Next photo of ${esc(p.name)}">${ICON.r}</button><span class="dots" aria-hidden="true">${p.thumbs.map(() => '<i></i>').join('')}</span>`
      : '';
    const pr = price(p);
    const meta = pr !== null ? `<span class="num lp">${fmt(pr)}</span>${p.mrp !== null && p.mrp > pr ? ` <s class="num lp">${fmt(p.mrp)}</s>` : ''}` : '';
    return `<li class="card" data-col="${esc(p.collection)}" data-cat="${esc(p.category)}" data-price="${pr ?? ''}" data-name="${esc(p.name)}" data-text="${esc(`${p.name} ${p.code} ${p.category}`.toLowerCase())}">`
      + `<div class="media" data-href="${esc(href)}" style="view-transition-name:ph-${slug(p.code)}"><div class="slides">${imgs}</div>${tag(p)}${nav}</div>`
      + `<div class="info"><a href="${esc(href)}"><span class="name">${esc(p.name)}</span></a><div class="meta"><span>${esc(p.category)}</span>${meta}</div></div></li>`;
  };

  const page = (o: { title: string; desc: string; body: string; up?: string; path?: string; image?: string; ld?: unknown }): string => {
    const up = o.up ?? '';
    const waTop = wa();
    const canon = base ? `\n<link rel="canonical" href="${esc(`${base}/${o.path ?? ''}`)}"><meta property="og:url" content="${esc(`${base}/${o.path ?? ''}`)}">` : '';
    const image = o.image && base ? `\n<meta property="og:image" content="${esc(`${base}/${o.image}`)}">` : '';
    const contacts = [
      waTop ? `<a href="${esc(waTop)}" target="_blank" rel="noopener">WhatsApp ${esc(shop.whatsapp)}</a>` : '',
      shop.address ? `<span>${esc(shop.address)}</span>` : '',
      insta ? `<a href="${esc(insta)}" target="_blank" rel="noopener">Instagram ${esc(shop.instagram)}</a>` : '',
    ].filter(Boolean).join('');
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(o.title)}</title>
<meta name="description" content="${esc(o.desc)}">
<meta property="og:type" content="website"><meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.desc)}">${image}${canon}
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#ffffff">${shop.logo ? `\n<link rel="icon" href="${up}${esc(shop.logo)}">` : ''}
<link rel="preload" href="${up}fonts/general-sans-500-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${up}site.css">
<style>:root{--accent:${tokens.accent};--accent-ink:${tokens.ink};--on-accent:${tokens.on}}</style>${o.ld ? `\n${jsonLd(o.ld)}` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-head"><div class="wrap"><a class="brand" href="${up}index.html">${shop.logo ? `<img src="${up}${esc(shop.logo)}" alt="" width="42" height="42">` : ''}<b>${esc(shop.name)}</b></a>
${waTop ? `<a class="cta" href="${esc(waTop)}" target="_blank" rel="noopener">${ICON.wa}<span class="label">Chat on WhatsApp</span></a>` : ''}</div></header>
${o.body}
<footer class="site-foot"><div class="wrap">${contacts ? `<div class="row">${contacts}</div>` : ''}<small>&copy; ${esc(shop.name)}.${shop.showPrices ? ' Ask on WhatsApp before you pay.' : ''}</small></div></footer>
<div class="toast" id="toast" role="status" aria-live="polite"></div>
<script src="${up}site.js" defer></script>
</body>
</html>
`;
  };

  // ---- home
  const collections = [...new Set(products.map((p) => p.collection))];
  const cols = collections.length > 1
    ? `\n<nav aria-label="Collections"><ul class="cols">${collections.map((c, i) => `<li><a href="#${slug(c)}" data-col="${esc(c)}" data-slug="${slug(c)}" aria-current="${i === 0}">${esc(c || 'Other')}<sup class="num">${products.filter((p) => p.collection === c).length}</sup></a></li>`).join('')}</ul></nav>`
    : '';
  const range = shop.showPrices
    ? `<div class="price-range"><label class="vh" for="min">Lowest price</label><input class="input num" id="min" type="number" min="0" inputmode="numeric" placeholder="Min" aria-label="Lowest price"><span aria-hidden="true">to</span><label class="vh" for="max">Highest price</label><input class="input num" id="max" type="number" min="0" inputmode="numeric" placeholder="Max" aria-label="Highest price"></div>`
    : '';
  const home = page({
    title: short(`${shop.name}: catalogue`, 70), desc: shop.tagline || shop.headline, image: products[0]?.photos[0], path: '',
    ld: { '@context': 'https://schema.org', '@type': 'Store', name: shop.name, description: shop.tagline, ...(shop.whatsapp ? { telephone: shop.whatsapp } : {}), ...(shop.address ? { address: shop.address } : {}) },
    body: `<main id="main">
<section class="poster wrap" aria-labelledby="shop-title"><h1 id="shop-title">${esc(shop.headline || shop.name)}</h1>${shop.tagline ? `<p>${esc(shop.tagline)}</p>` : ''}${cols}</section>
<div class="toolbar"><div class="wrap">
<label class="search"><span class="vh">Search products</span>${ICON.search}<input class="input" id="q" type="search" placeholder="Search by name or code" autocomplete="off" aria-label="Search by name or code"></label><button type="button" class="fbtn" id="fbtn" aria-expanded="false" aria-controls="fpanel">${ICON.filter}Filters</button>
<div class="fpanel" id="fpanel">${range}<label class="vh" for="sort">Sort</label><select class="select" id="sort"><option value="">Shop order</option>${shop.showPrices ? '<option value="low">Price, low to high</option><option value="high">Price, high to low</option>' : ''}<option value="name">Name, A to Z</option></select>
<div class="view" role="group" aria-label="Layout"><button type="button" id="v-grid" aria-pressed="true" aria-label="Grid">${ICON.grid}</button><button type="button" id="v-list" aria-pressed="false" aria-label="List">${ICON.list}</button></div></div>
<div class="chips" id="chips" role="group" aria-label="Categories"></div>
</div></div>
<section class="wrap" aria-label="Products"><div class="status"><span id="count" aria-live="polite"></span><button type="button" class="linkish" id="reset" hidden>Clear filters</button></div>
<ul class="grid" id="grid">${products.map((p, i) => card(p, '', i < 4)).join('')}<li class="empty" id="empty" hidden>No product matches. <button type="button" class="linkish" id="empty-reset">Show all products</button></li></ul></section>
</main>`,
  });

  // ---- one page per product
  const productPage = (p: SiteProduct): string => {
    const up = '../';
    const pr = price(p);
    const off = pr !== null && p.mrp !== null && p.mrp > pr ? Math.round((1 - pr / p.mrp) * 100) : 0;
    const many = p.photos.length > 1;
    const slides = p.photos.map((u, i) => `<img src="${up}${esc(u)}" alt="${esc(i ? `${p.name}, photo ${i + 1}` : p.name)}" width="1200" height="1200" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async" draggable="false">`).join('');
    const nav = many ? `<button type="button" class="arrow prev" aria-label="Previous photo">${ICON.l}</button><button type="button" class="arrow next" aria-label="Next photo">${ICON.r}</button><span class="count num" aria-hidden="true">1 / ${p.photos.length}</span>` : '';
    const thumbs = many ? `<div class="thumbs" role="group" aria-label="Photos">${p.thumbs.map((u, i) => `<button type="button" aria-label="Photo ${i + 1}" aria-current="${i === 0}"><img src="${up}${esc(u)}" alt="" loading="lazy" width="72" height="72"></button>`).join('')}</div>` : '';
    const more = products.filter((x) => x !== p && x.category === p.category && x.collection === p.collection).slice(0, 4);
    const waP = wa(p);
    const where = p.category === p.collection || !p.collection ? p.category : `${p.collection}, ${p.category}`;
    return page({
      up, path: `p/${encodeURIComponent(p.code)}.html`, image: p.photos[0],
      title: `${short(p.name, 57 - p.code.length - shop.name.length)} (${p.code}) | ${shop.name}`.slice(0, 70),
      desc: `${p.name}${pr !== null ? `, ${money(pr, shop.currency)}` : ''}. Ask about it on WhatsApp with code ${p.code}.`,
      ld: { '@context': 'https://schema.org', '@type': 'Product', name: p.name, sku: p.code, category: p.category, description: p.description.slice(0, 300), ...(pr !== null ? { offers: { '@type': 'Offer', price: pr, priceCurrency: shop.currency } } : {}) },
      body: `<main id="main" class="wrap">
<a class="crumb" href="../index.html">${ICON.back}All products</a>
<article class="product">
<div class="gallery"><div class="media" style="view-transition-name:ph-${slug(p.code)}"><div class="slides" tabindex="0" aria-label="Photos of ${esc(p.name)}">${slides}</div>${nav}</div>${thumbs}</div>
<div class="detail">${tag(p, true)}<h1>${esc(p.name)}</h1>${pr !== null ? `<p class="price num">${fmt(pr)}${off ? ` <s>${fmt(p.mrp!)}</s> <span class="off">${off}% off</span>` : ''}</p>` : ''}${where ? `<p><a class="cat-link" href="../index.html${p.collection ? `#${slug(p.collection)}` : ''}">${esc(where)}</a></p>` : ''}
<div class="actions">${waP ? `<a class="cta solid" href="${esc(waP)}" target="_blank" rel="noopener">${ICON.wa}Ask about ${esc(p.code)} on WhatsApp</a>` : ''}<button type="button" class="icon-btn" id="share" aria-label="Share this product">${ICON.share}</button></div>
${p.description ? `<div class="desc">${descHtml(p.description)}</div>` : ''}</div>
</article>
${p.reviews ? `<section class="more" aria-labelledby="rev-t"><h2 id="rev-t">Reviews</h2>${p.reviews}</section>` : ''}
${more.length ? `<section class="more" aria-labelledby="more-t"><h2 id="more-t">More ${esc(p.category.toLowerCase())}</h2><ul class="grid">${more.map((x) => card(x, up)).join('')}</ul></section>` : ''}
</main>`,
    });
  };

  const notFound = page({
    title: `Not found | ${shop.name}`, desc: 'This product is not in the catalogue any more.',
    body: `<main id="main" class="wrap"><section class="lost"><span class="tag" aria-hidden="true"><b>?</b></span>
<h1>No product with this code</h1><p>It may be sold out or renamed. Search for it, or see all the products.</p>
<form class="lost-search" action="index.html" role="search"><label class="search"><span class="vh">Search products</span>${ICON.search}<input class="input" name="q" type="search" placeholder="Search by name or code" aria-label="Search by name or code"></label><button class="cta solid" type="submit">Search</button></form>
<a class="crumb" href="index.html">${ICON.back}See all products</a></section></main>`,
  });

  const files: SiteFile[] = [{ name: 'index.html', text: home }, { name: '404.html', text: notFound }, ...products.map((p) => ({ name: `p/${p.code}.html`, text: productPage(p) }))];
  if (base) {
    const urls = ['', ...products.map((p) => `p/${encodeURIComponent(p.code)}.html`)];
    files.push({ name: 'sitemap.xml', text: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(`${base}/${u}`)}</loc></url>`).join('\n')}\n</urlset>\n` });
    files.push({ name: 'robots.txt', text: `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n` });
  }
  return files;
}

// ---- the export (panel only): photos as WebP, the logo, fonts, site.css and site.js, all in one ZIP ------------


/** Photos per product on the website (the rest stay in the list and the other exports). */
export const SITE_PHOTOS = 8;

/** The items as the website sees them: its price (a price typed for the product, else the list's price plus the
 *  website markup) in yourPrice, and the photos switched off for the website left out. */
export function siteItems(items: ScrapedItem[], m: Markup): ScrapedItem[] {
  return items.map((it) => {
    const off = new Set(it.site?.photosOff ?? []);
    const yourPrice = it.site?.price ?? markupPrice(it.yourPrice ?? it.price, m) ?? it.yourPrice ?? null;
    return { ...it, yourPrice, images: it.images.filter((u) => !off.has(u)) };
  });
}

/** A code prefix for a site whose list has none: the shop name's initials ("Your Shop" → "YS"), else "P". */
export const sitePrefix = (codePrefix: string, shopName: string): string =>
  codePrefix || shopName.split(/\s+/).map((w) => w[0] ?? '').join('').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'P';

/** The products as the website shows them (hidden ones and rows without a name left out), with their codes; the
 *  photos are the list's own addresses, up to SITE_PHOTOS (the ZIP swaps them for its WebP files). */
export function siteProducts(items: ScrapedItem[], codePrefix: string, shopName: string): Array<{ item: ScrapedItem; product: SiteProduct }> {
  const visible = chronological(items).filter((it) => !it.hidden && it.name);
  const codes = assignCodes(visible, sitePrefix(codePrefix, shopName), true) ?? new Map<string, string>(); // visible is already oldest first
  return visible.map((it, n) => {
    const code = codes.get(it.url) ?? `P-${n + 1}`;
    const photos = it.images.slice(0, SITE_PHOTOS);
    return { item: it, product: { code, name: it.name ?? code, price: it.yourPrice ?? it.price, mrp: it.mrp, collection: it.collection?.trim() ?? '', category: it.category?.trim() || 'Other', description: descriptionOf(it) ?? '', photos, thumbs: photos, reviews: reviewsWidget([it]) || undefined } };
  });
}

/** A site page as the preview tab shows it (extension/website/preview.html?p=<page>): every site link goes to the
 *  preview, the stylesheet, script and fonts are the extension's own, photos stay at their addresses. */
export function previewHtml(html: string, path: string): string {
  let out = path.startsWith('p/') ? html.replace(/"\.\.\//g, '"') : html;
  out = out.replace(/(href|data-href)="((?:p\/[^"#?]+|index|404)\.html)(#[^"]*)?"/g, (_m, attr: string, file: string, hash = '') => `${attr}="preview.html?p=${file}${hash}"`);
  out = out.replace(/action="index\.html"/g, 'action="preview.html"');
  return out.replace('</body>', '<div class="preview-pill" role="note" style="position:fixed;left:12px;bottom:12px;z-index:90;background:#141414;color:#fff;font:500 13px/1.3 system-ui,sans-serif;padding:8px 12px;border-radius:999px;box-shadow:0 6px 20px -8px #0008">Preview: photos load from the shops. Download the ZIP in the extension to publish.</div>\n</body>');
}

/** A photo redrawn inside a box of `max` pixels (never enlarged, never cropped) and saved as WebP. */
async function webp(bitmap: ImageBitmap, max: number): Promise<Uint8Array> {
  const s = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * s)), h = Math.max(1, Math.round(bitmap.height * s));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.drawImage(bitmap, 0, 0, w, h);
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 })).arrayBuffer());
}

const bytesOf = async (url: string): Promise<Uint8Array> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

/**
 * Build the catalogue website from the products (hidden ones left out) and save it as one ZIP through Chrome's
 * downloads, ready for Netlify Drop. `items` carry the price to show in yourPrice when a markup is set.
 */
export async function downloadWebsite(items: ScrapedItem[], shop: Omit<SiteShop, 'logo'>, codePrefix: string, logoDataUrl: string | null, onProgress: (p: MediaProgress) => void): Promise<{ products: number; photos: number; failed: number; bytes: number; ms: number }> {
  const listed = siteProducts(items, codePrefix, shop.name);
  const enc = new TextEncoder();
  const files: Array<{ name: string; data: Uint8Array }> = [];
  const total = listed.reduce((n, l) => n + l.product.photos.length, 0);
  const progress: MediaProgress = { done: 0, total, bytes: 0, startedAt: Date.now(), phase: 'fetching' };
  onProgress({ ...progress });
  let failed = 0;
  const products: SiteProduct[] = [];
  for (const { product } of listed) {
    const code = product.code;
    const p: SiteProduct = { ...product, photos: [], thumbs: [] };
    for (const [i, url] of product.photos.entries()) {
      try {
        const data = await bytesOf(url);
        progress.bytes += data.length;
        const bitmap = await createImageBitmap(new Blob([data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer]));
        const n = `${code}-${i + 1}.webp`;
        files.push({ name: `photos/${n}`, data: await webp(bitmap, 1200) }, { name: `thumbs/${n}`, data: await webp(bitmap, 480) });
        bitmap.close();
        p.photos.push(`photos/${n}`); p.thumbs.push(`thumbs/${n}`);
      } catch { failed++; }
      progress.done++;
      onProgress({ ...progress });
    }
    products.push(p);
  }
  progress.phase = 'zipping';
  onProgress({ ...progress });
  let logo: string | null = null;
  if (logoDataUrl) {
    try {
      const ext = /^data:image\/(png|jpe?g|webp|gif|svg\+xml)/i.exec(logoDataUrl)?.[1]?.replace('jpeg', 'jpg').replace('svg+xml', 'svg') ?? 'png';
      files.push({ name: `logo.${ext}`, data: await bytesOf(logoDataUrl) });
      logo = `logo.${ext}`;
    } catch { /* the site works without a logo */ }
  }
  for (const f of ['site.css', 'site.js', 'fonts/general-sans-400-normal.woff2', 'fonts/general-sans-500-normal.woff2', 'fonts/general-sans-600-normal.woff2']) files.push({ name: f, data: await bytesOf(chrome.runtime.getURL(`website/${f}`)) });
  for (const f of buildSite({ ...shop, logo }, products)) files.push({ name: f.name, data: enc.encode(f.text) });
  const zip = zipStored(files);
  await download(zip, 'application/zip', `${slug(shop.name || 'catalogue')}-website.zip`);
  return { products: products.length, photos: products.reduce((n, p) => n + p.photos.length, 0), failed, bytes: zip.length, ms: Date.now() - progress.startedAt };
}

/** The main colour of a logo (the most common clearly coloured pixel group; greys, black and white skipped), or null. */
export async function logoColour(dataUrl: string): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    const canvas = new OffscreenCanvas(64, 64);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, 64, 64);
    bitmap.close();
    const px = ctx.getImageData(0, 0, 64, 64).data;
    const groups = new Map<string, [number, number, number, number]>();
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i]!, g = px[i + 1]!, b = px[i + 2]!, a = px[i + 3]!;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (a < 200 || mx - mn < 40 || mx < 40 || mn > 230) continue;
      const k = `${r >> 5},${g >> 5},${b >> 5}`;
      const o = groups.get(k) ?? [0, 0, 0, 0];
      o[0]++; o[1] += r; o[2] += g; o[3] += b;
      groups.set(k, o);
    }
    const best = [...groups.values()].sort((p, q) => q[0] - p[0])[0];
    return best ? '#' + [best[1], best[2], best[3]].map((v) => Math.round(v / best[0]).toString(16).padStart(2, '0')).join('') : null;
  } catch { return null; }
}
