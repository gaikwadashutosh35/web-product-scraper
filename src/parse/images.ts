import type { ImageCandidate, Platform, SelectedImage } from '../types.js';
import { imageIdentityKey, looksLikeThumbnail, sizeHint, sourcePriority, upgradeCandidate } from '../images/resolution.js';

export interface SelectImagesOptions {
  platform: Platform;
  maxImages: number;
  upgradeThumbnails: boolean;
  /** What is known about the product, so images can be scored by how clearly they belong to it. */
  relation?: {
    name?: string | null;
    sku?: string | null;
    handle?: string | null;
    externalId?: string | null;
  };
  /** The page's own URL. A relative `<img src="x.jpg">` inherits the product folder, which must not count as "the URL carries the handle". */
  pageUrl?: string;
}

/**
 * Turn raw candidates from every extractor into the final ordered image list:
 * 1. group size variants of the same physical image,
 * 2. keep the highest-resolution URL per group,
 * 3. score each image by how clearly it belongs to this product (gallery membership, source, URL / alt text
 *    relation, declared size), drop generic finds that are unrelated when the product's own gallery is known,
 * 4. order by score (ties: gallery first, then discovery order),
 * 5. classify main / gallery / thumbnail / unknown and attach one upgrade candidate.
 */
export function selectProductImages(candidates: ImageCandidate[], opts: SelectImagesOptions): SelectedImage[] {
  const groups = new Map<string, ImageCandidate[]>();
  for (const c of candidates) {
    const key = imageIdentityKey(c.url);
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }

  const nameTokens = tokens(opts.relation?.name);
  const ids = [opts.relation?.sku, opts.relation?.handle, opts.relation?.externalId].map((v) => (v ?? '').toLowerCase().trim()).filter((v) => v.length >= 4);

  const galleryKeys = [...groups].filter(([, list]) => list.some((c) => c.gallery)).map(([key]) => key);
  const pageDir = pageDirKey(opts.pageUrl);
  const scored: Array<{ best: ImageCandidate; gallery: boolean; order: number; score: number; reasons: string[] }> = [];
  for (const [key, list] of groups) {
    const best = [...list].sort(compareResolution)[0]!;
    const gallery = list.some((c) => c.gallery);
    const order = Math.min(...list.filter((c) => (gallery ? c.gallery : true)).map((c) => c.order));
    const reasons: string[] = [];
    let score = 0;
    if (gallery) { score += 3; reasons.push('in the product gallery / structured data'); }
    const sp = Math.max(...list.map((c) => sourcePriority(c.source))) / 100;
    score += sp;
    reasons.push(`source ${best.source}`);
    const idPart = pageDir && key.startsWith(pageDir) ? key.slice(pageDir.length) : key;
    if (ids.some((id) => idPart.includes(id))) { score += 2; reasons.push('URL carries the product id / handle / SKU'); }
    // a page-scan find that is named like the gallery's files (same folder, same file-name stem: ring-1 … ring-3) is another angle of this product
    else if (!gallery && galleryKeys.some((g) => sameFamily(g, key))) { score += 1.5; reasons.push('named like the gallery images'); }
    const alt = list.map((c) => c.alt ?? '').join(' ');
    const overlap = nameTokens.length ? tokens(alt).filter((t) => nameTokens.includes(t)).length : 0;
    if (overlap >= Math.min(2, nameTokens.length) && overlap > 0) { score += 1; reasons.push('alt text names the product'); }
    const width = best.width ?? sizeHint(best.url);
    const height = best.height ?? null;
    if ((width ?? 0) >= 400 || (height ?? 0) >= 400) { score += 0.5; reasons.push(`${width ?? height} px`); }
    else if (width !== null && width < 200 && !(opts.upgradeThumbnails && upgradeCandidate(best.url, opts.platform))) { score -= 0.5; reasons.push(`small (${width} px), no larger version known`); }
    scored.push({ best, gallery, order, score, reasons });
  }

  // When the product's own gallery is known, a generic find must show some relation to the product to stay:
  // this is what keeps "recommended" and "recently viewed" photos out on shops without structured data.
  const hasGallery = scored.some((s) => s.gallery);
  const kept = hasGallery ? scored.filter((s) => s.gallery || s.score >= 1.5) : scored;

  // gallery images keep the shop's own order (the first is the shop's main photo); page-scan finds follow, best-scored first
  kept.sort((a, b) => {
    if (a.gallery !== b.gallery) return a.gallery ? -1 : 1;
    if (a.gallery) return a.order - b.order;
    if (b.score !== a.score) return b.score - a.score;
    return a.order - b.order;
  });

  return kept.slice(0, opts.maxImages).map(({ best, gallery, score, reasons }, idx) => {
    const thumb = looksLikeThumbnail(best.url);
    const upgrade = opts.upgradeThumbnails && thumb ? upgradeCandidate(best.url, opts.platform) : null;
    let type: SelectedImage['image_type'];
    if (idx === 0) type = 'main';
    else if (gallery) type = 'gallery';
    else type = 'unknown';
    if (thumb && !upgrade && idx !== 0) type = 'thumbnail';
    return {
      url: best.url,
      original_url: best.url,
      alt: best.alt ?? list_alt(candidates, best.url),
      source: best.source,
      width: best.width ?? sizeHint(best.url),
      image_type: type,
      upgrade_candidate: upgrade,
      score: Math.round(score * 100) / 100,
      reasons,
    };
  });
}

/** The identity-key prefix of the page's own folder ("shop.example/pearl-necklace/"), used to ignore that part of a relative image URL. */
function pageDirKey(pageUrl: string | undefined): string | null {
  if (!pageUrl) return null;
  const key = imageIdentityKey(pageUrl);
  const cut = key.lastIndexOf('/');
  return cut > 0 ? key.slice(0, cut + 1) : null;
}

/** Same folder and a shared file-name stem of at least four letters (digits and separators stripped): "ring-1" ~ "ring-3", not two random CDN hashes. */
function sameFamily(a: string, b: string): boolean {
  const dirA = a.slice(0, a.lastIndexOf('/'));
  const dirB = b.slice(0, b.lastIndexOf('/'));
  if (dirA !== dirB) return false;
  const stem = (k: string) => k.slice(k.lastIndexOf('/') + 1).replace(/\.[a-z0-9]+$/i, '').replace(/[\d_.-]+$/, '');
  const sa = stem(a);
  const sb = stem(b);
  let i = 0;
  while (i < sa.length && i < sb.length && sa[i] === sb[i]) i++;
  const shared = sa.slice(0, i).replace(/[^a-z]/g, '');
  return shared.length >= 4 && (i === sa.length || i === sb.length);
}

function tokens(text: string | null | undefined): string[] {
  return (text ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !STOP.has(t));
}

const STOP = new Set(['with', 'from', 'that', 'this', 'for', 'and', 'the', 'women', 'men', 'girls', 'boys', 'ladies', 'gold', 'plated', 'silver', 'design', 'style', 'stylish', 'set', 'pack', 'piece', 'image', 'photo', 'product', 'view']);

function list_alt(candidates: ImageCandidate[], url: string): string | null {
  const key = imageIdentityKey(url);
  return candidates.find((c) => c.alt && imageIdentityKey(c.url) === key)?.alt ?? null;
}

/** Larger explicit width first, then non-thumbnail URLs, then more trustworthy sources, then discovery order. */
function compareResolution(a: ImageCandidate, b: ImageCandidate): number {
  const aw = a.width ?? sizeHint(a.url);
  const bw = b.width ?? sizeHint(b.url);
  const aThumb = looksLikeThumbnail(a.url);
  const bThumb = looksLikeThumbnail(b.url);
  if (aThumb !== bThumb) return aThumb ? 1 : -1;
  if (aw !== null && bw !== null && aw !== bw) return bw - aw;
  if ((aw === null) !== (bw === null)) return aw === null ? 1 : -1;
  const sp = sourcePriority(b.source) - sourcePriority(a.source);
  if (sp !== 0) return sp;
  return a.order - b.order;
}
