import type { ImageCandidate } from '../../types.js';
import type { PlatformAdapter } from './types.js';
import { countFrom, ratingFrom } from '../stock.js';

/**
 * Myntra (myntra.com). Product pages carry a JSON-LD Product with one photo; the whole gallery, the MRP and the
 * sizes are in the page's own data, `window.__myx = { pdpData: … }`: `media.albums` ("default" holds the photos as
 * full-size `imageURL`s on assets.myntassets.com), `price.discounted` / `mrp`, and `sizes[].available`.
 */
interface MyxImage { imageURL?: string; secureSrc?: string }
interface MyxPdp {
  id?: number | string;
  name?: string;
  mrp?: number;
  brand?: { name?: string };
  price?: { discounted?: number; mrp?: number };
  media?: { albums?: Array<{ name?: string; images?: MyxImage[] }> };
  sizes?: Array<{ available?: boolean }>;
  ratings?: { averageRating?: number; totalCount?: number };
}

/** The page's `window.__myx` object, or null when the page has none (or it is not JSON). */
export function myntraData(html: string): { pdpData?: MyxPdp } | null {
  // the assignment, not any other mention of the name (other scripts read window.__myx)
  const m = /window\.__myx\s*=\s*\{/.exec(html);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const end = html.indexOf('</script>', open);
  if (end < 0) return null;
  try { return JSON.parse(html.slice(open, end).trim().replace(/;\s*$/, '')) as { pdpData?: MyxPdp }; } catch { return null; }
}

export const myntraAdapter: PlatformAdapter = {
  id: 'myntra',
  fieldSource: 'myntra',
  detect: (html) => html.includes('window.__myx') && html.includes('myntassets.com'),
  extractProduct: ({ html }) => {
    const pdp = myntraData(html)?.pdpData;
    if (!pdp?.id) return null;
    const images: ImageCandidate[] = [];
    const seen = new Set<string>();
    const album = pdp.media?.albums?.find((a) => a.name === 'default') ?? pdp.media?.albums?.[0];
    for (const im of album?.images ?? []) {
      const raw = im.imageURL;
      if (!raw) continue;
      const u = raw.replace(/^http:/, 'https:');
      if (seen.has(u)) continue;
      seen.add(u);
      images.push({ url: u, alt: pdp.name ?? null, source: 'myntra', width: null, order: images.length, gallery: true });
    }
    const price = pdp.price?.discounted ?? null;
    const mrp = pdp.mrp ?? pdp.price?.mrp ?? null;
    const sizes = pdp.sizes ?? [];
    return {
      name: pdp.name ?? null,
      sku: String(pdp.id),
      externalId: String(pdp.id),
      brand: pdp.brand?.name ?? null,
      price,
      mrp: mrp !== null && price !== null && mrp > price ? mrp : null,
      currency: 'INR',
      stock: sizes.length ? (sizes.some((s) => s.available) ? 'in stock' : 'out of stock') : null,
      rating: ratingFrom(pdp.ratings?.averageRating),
      reviewCount: countFrom(pdp.ratings?.totalCount),
      images,
      source: 'page data (window.__myx.pdpData)',
    };
  },
};
