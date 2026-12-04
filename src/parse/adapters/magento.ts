import type { CheerioAPI } from 'cheerio';
import type { ImageCandidate, ProductVariant } from '../../types.js';
import { normalizeImageUrl } from '../../url/normalize.js';
import { cleanText, parsePrice } from '../text.js';
import type { AdapterProduct, PlatformAdapter } from './types.js';

/**
 * Magento 2 / Adobe Commerce (Luma-style themes). Product pages carry the price box with machine-readable
 * amounts (`data-price-amount`, `data-price-type` final / old), the SKU attribute, the page title, and the gallery
 * as a `mage/gallery/gallery` JSON block inside `data-mage-init` or a `<script type="text/x-magento-init">` tag,
 * whose `data` array lists every image with `full` (original) / `img` / `thumb` URLs.
 */
export const magentoAdapter: PlatformAdapter = {
  id: 'magento',
  fieldSource: 'magento',
  detect: (html, $) =>
    /text\/x-magento-init|data-mage-init|\/static\/(?:version\d+\/)?frontend\/|Magento_Ui|mage\/(?:gallery|cookies)|requirejs-config\.js/i.test(html) ||
    $('body.catalog-product-view, body.catalog-category-view').length > 0,
  extractProduct: ({ $, url, html }) => {
    const box = $('.product-info-main, .product-info-price, [data-role="priceBox"]').first();
    if (!box.length && !$('.product.attribute.sku').length) return null;
    // the product's own box first: widget grids above it carry the same price markup for other products
    const main = $('.product-info-main').first();
    const inMain = (sel: string) => (main.length && main.find(sel).length ? main.find(sel) : $(sel));
    const amount = (type: string): number | null => {
      const el = inMain(`[data-price-type="${type}"][data-price-amount]`).first();
      const n = Number(el.attr('data-price-amount'));
      if (Number.isFinite(n) && n > 0) return n;
      const txt = parsePrice(el.find('.price').first().text() || el.text());
      return txt.price;
    };
    const price = amount('finalPrice') ?? amount('basePrice') ?? parsePrice(inMain('.price-box .price').first().text()).price;
    const old = amount('oldPrice');
    const currency =
      cleanText($('meta[property="product:price:currency"]').attr('content')) ??
      parsePrice(inMain('[data-price-type="finalPrice"] .price').first().text() || inMain('.price-box .price').first().text()).currency;
    const sku = cleanText($('.product.attribute.sku .value').first().text()) ?? cleanText($('[itemprop="sku"]').first().text());
    const name = cleanText($('.product-info-main .page-title .base, .product-info-main .page-title span, h1.page-title span').first().text());
    const brand = cleanText($('.product.attribute.manufacturer .value, .product.attribute.brand .value, [itemprop="brand"] [itemprop="name"]').first().text());
    const description = cleanText($('.product.attribute.description .value, #description .value, .product.attribute.overview .value').first().text());
    const category = cleanText($('.breadcrumbs .items .item:not(.home):not(.product) a').last().text());
    const images = galleryImages($, url);
    if (!name && !sku && price === null && !images.length) return null;
    return { name, sku, brand, description, category, price, mrp: old !== null && price !== null && old > price ? old : null, currency, images, variants: configurableVariants($, html), source: images.length ? 'gallery-json' : 'markup' };
  },
  extractListing: ({ $, url }) => {
    const productUrls = new Set<string>();
    // a "Catalog Products List" widget (.block-products-list) shows other products, with its own pager (?<random name>=2)
    const notWidget = (_: number, el: Parameters<CheerioAPI>[0]) => !$(el).closest('.block-products-list').length;
    $('.products-grid .product-item a.product-item-link[href], .products.list .product-item a.product-item-link[href], .product-items .product-item-photo[href]').filter(notWidget).each((_, el) => {
      const href = $(el).attr('href');
      if (href) try { productUrls.add(new URL(href, url).toString()); } catch { /* ignore */ }
    });
    if (!productUrls.size) return null;
    const nextPages: string[] = [];
    const next = $('.pages .action.next[href], link[rel="next"][href]').filter(notWidget).first().attr('href');
    if (next) try { nextPages.push(new URL(next, url).toString()); } catch { /* ignore */ }
    return { productUrls: [...productUrls], nextPages };
  },
};

/** The gallery config: {"[data-gallery-role=gallery-placeholder]": {"mage/gallery/gallery": {"data": [{"full": …, "img": …, "thumb": …, "caption": …}]}}}. */
function galleryImages($: CheerioAPI, url: string): ImageCandidate[] {
  const out: ImageCandidate[] = [];
  const seen = new Set<string>();
  const push = (raw: unknown, alt: unknown, width: unknown) => {
    if (typeof raw !== 'string') return;
    const u = normalizeImageUrl(raw, url);
    if (!u || seen.has(u)) return;
    seen.add(u);
    out.push({ url: u, alt: typeof alt === 'string' && alt.trim() ? alt.trim() : null, source: 'magento', width: typeof width === 'number' ? width : null, order: out.length, gallery: true });
  };
  const visit = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { for (const n of node) visit(n); return; }
    const o = node as Record<string, unknown>;
    if (Array.isArray(o.data) && o.data.some((d) => d && typeof d === 'object' && ('full' in (d as object) || 'img' in (d as object)))) {
      for (const d of o.data as Array<Record<string, unknown>>) push(d.full ?? d.img ?? d.thumb, d.caption, null);
      return;
    }
    for (const v of Object.values(o)) visit(v);
  };
  $('script[type="text/x-magento-init"]').each((_, el) => { try { visit(JSON.parse($(el).html() ?? '')); } catch { /* not JSON */ } });
  $('[data-mage-init]').each((_, el) => { try { visit(JSON.parse($(el).attr('data-mage-init') ?? '')); } catch { /* not JSON */ } });
  if (!out.length) {
    $('.product.media img[src], .fotorama__stage__frame img[src], .gallery-placeholder img[src]').each((_, el) => push($(el).attr('src'), $(el).attr('alt'), Number($(el).attr('width')) || null));
  }
  return out;
}

/**
 * The configurable product's options: {attributes: {id: {label, options: [{id, label}]}}, index: {child id: {attribute id: option id}},
 * optionPrices: {child id: {finalPrice, oldPrice}}, images: {child id: [{full, img, isMain}]}}. Stock Magento keeps it as `spConfig` /
 * `jsonConfig` in `text/x-magento-init` (which Magento removes from the live page once it has run); the JaJuMa demo also writes it to
 * `const productJsonConfig = {…};` with a `sku` map.
 */
function configurableVariants($: CheerioAPI, html: string): ProductVariant[] {
  const roots: unknown[] = [];
  $('script[type="text/x-magento-init"]').each((_, el) => { try { roots.push(JSON.parse($(el).html() ?? '')); } catch { /* not JSON */ } });
  const jajuma = /productJsonConfig = (\{.*\});/.exec(html);
  if (jajuma) try { roots.push(JSON.parse(jajuma[1]!)); } catch { /* not JSON */ }
  const find = (node: unknown): Record<string, any> | null => {
    if (!node || typeof node !== 'object') return null;
    const o = node as Record<string, any>;
    if (o.attributes && o.index && typeof o.index === 'object') return o;
    for (const v of Object.values(o)) { const f = find(v); if (f) return f; }
    return null;
  };
  const cfg = roots.map(find).find(Boolean);
  if (!cfg) return [];
  const attrs = Object.entries(cfg.attributes as Record<string, any>).sort(([, a], [, b]) => (Number(a.position) || 0) - (Number(b.position) || 0));
  const variants = Object.entries(cfg.index as Record<string, Record<string, string>>).map(([child, picks]): ProductVariant => {
    const prices = cfg.optionPrices?.[child];
    const price = typeof prices?.finalPrice?.amount === 'number' ? prices.finalPrice.amount : null;
    const old = typeof prices?.oldPrice?.amount === 'number' ? prices.oldPrice.amount : null;
    const imgs: Array<Record<string, any>> = Array.isArray(cfg.images?.[child]) ? cfg.images[child] : [];
    const img = imgs.find((i) => i.isMain) ?? imgs[0];
    return {
      options: attrs.map(([id, a]) => ({ name: String(a.label), value: String((a.options as Array<Record<string, any>>).find((o) => o.id === picks[id])?.label ?? '') })),
      sku: typeof cfg.sku?.[child] === 'string' ? cfg.sku[child] : null,
      price,
      mrp: old !== null && price !== null && old > price ? old : null,
      stock: null,
      image: typeof (img?.full ?? img?.img) === 'string' ? img!.full ?? img!.img : null,
    };
  });
  return variants.length >= 2 ? variants : [];
}
