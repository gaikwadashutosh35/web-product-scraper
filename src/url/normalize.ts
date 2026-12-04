/**
 * URL normalisation: removes tracking noise and canonicalises formatting so the same
 * page / image is recognised no matter how it was linked. Nothing here changes the
 * resource a URL points at.
 */

export const DEFAULT_TRACKING_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'utm_source_platform',
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'msclkid',
  'yclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'srsltid',
  '_ga',
  '_gl',
  '_ke',
  '_hsenc',
  '_hsmi',
  'hsCtaTracking',
  // Shopify search / collection result tracking parameters
  '_pos',
  '_sid',
  '_ss',
  '_fid',
  '_psq',
  'pr_prod_strat',
  'pr_rec_id',
  'pr_rec_pid',
  'pr_ref_pid',
  'pr_seq',
];

const NON_HTML_EXTENSIONS =
  /\.(?:jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|pdf|zip|rar|7z|gz|mp4|mov|avi|mp3|wav|css|js|json|xml|txt|woff2?|ttf|eot)(?:$|\?)/i;

export interface NormalizeOptions {
  extraTrackingParams?: ReadonlyArray<string>;
  keepParams?: ReadonlyArray<string>;
}

/** Returns a normalised absolute http(s) URL, or null when the input is not a crawlable URL. */
export function normalizeUrl(raw: string, base?: string, opts: NormalizeOptions = {}): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(?:javascript|mailto|tel|sms|data|blob):/i.test(trimmed)) return null;
  let url: URL;
  try {
    url = base ? new URL(trimmed, base) : new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  url.hash = '';
  url.hostname = url.hostname.toLowerCase();
  if ((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443')) {
    url.port = '';
  }

  const strip = new Set([...DEFAULT_TRACKING_PARAMS, ...(opts.extraTrackingParams ?? [])].map((p) => p.toLowerCase()));
  const keep = new Set((opts.keepParams ?? []).map((p) => p.toLowerCase()));
  const entries = [...url.searchParams.entries()].filter(([k]) => keep.has(k.toLowerCase()) || !strip.has(k.toLowerCase()));
  entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  url.search = '';
  for (const [k, v] of entries) url.searchParams.append(k, v);

  let pathname = url.pathname.replace(/\/{2,}/g, '/');
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  url.pathname = pathname || '/';

  return url.href;
}

/** Normalise an image URL: resolves protocol-relative and relative references, keeps query (CDN size params are handled elsewhere). */
export function normalizeImageUrl(raw: string, base: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /^(?:data|blob|javascript):/i.test(trimmed)) return null;
  try {
    const url = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True when the URL's host is one of the allowed hosts (www. prefixes are treated as equivalent). */
export function isAllowedHost(url: string, allowedHosts: ReadonlyArray<string>): boolean {
  const host = hostOf(url);
  if (!host) return false;
  const bare = host.replace(/^www\./, '');
  return allowedHosts.some((h) => {
    const allowed = h.toLowerCase().replace(/^www\./, '');
    return bare === allowed || bare.endsWith(`.${allowed}`);
  });
}

export function looksLikeNonHtmlResource(url: string): boolean {
  return NON_HTML_EXTENSIONS.test(url);
}

/**
 * Key used to decide whether two URLs refer to the same product. Removes parameters such as
 * `variant` so a product linked with several variants is stored once.
 */
export function productIdentityKey(url: string, ignoredParams: ReadonlyArray<string>): string {
  try {
    const u = new URL(url);
    const ignore = new Set(ignoredParams.map((p) => p.toLowerCase()));
    const kept = [...u.searchParams.entries()].filter(([k]) => !ignore.has(k.toLowerCase()));
    u.search = '';
    for (const [k, v] of kept) u.searchParams.append(k, v);
    u.hash = '';
    u.hostname = u.hostname.replace(/^www\./, '');
    return u.href.toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

export function compilePatterns(patterns: ReadonlyArray<string>): RegExp[] {
  return patterns.map((p) => {
    try {
      return new RegExp(p, 'i');
    } catch (err) {
      throw new Error(`Invalid URL pattern "${p}": ${(err as Error).message}`);
    }
  });
}

export function matchesAny(url: string, patterns: ReadonlyArray<RegExp>): boolean {
  return patterns.some((re) => re.test(url));
}
