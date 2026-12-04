/**
 * Minimal sitemap parser (sitemap index + urlset with image extensions). Sitemaps are the
 * discovery source websites publish *for* crawlers, so they are preferred over rendering
 * JavaScript search pages. Regex-based on purpose: no XML dependency, tolerant of namespaces.
 */

export interface SitemapEntry {
  loc: string;
  /** Titles / captions from <image:title> / <image:caption>, useful for keyword filtering. */
  titles: string[];
  lastmod: string | null;
}

export interface ParsedSitemap {
  kind: 'index' | 'urlset' | 'unknown';
  children: string[];
  entries: SitemapEntry[];
}

function decode(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .trim();
}

function firstTag(block: string, tag: string): string | null {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(block);
  return m ? decode(m[1]!) : null;
}

function allTags(block: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(block))) out.push(decode(m[1]!));
  return out;
}

export function parseSitemap(xml: string): ParsedSitemap {
  if (/<sitemapindex[\s>]/i.test(xml)) {
    const children = allTags(xml, 'sitemap')
      .map((b) => firstTag(b, 'loc'))
      .filter((x): x is string => Boolean(x));
    return { kind: 'index', children, entries: [] };
  }
  if (/<urlset[\s>]/i.test(xml)) {
    const entries: SitemapEntry[] = [];
    for (const block of allTags(xml, 'url')) {
      const loc = firstTag(block, 'loc');
      if (!loc) continue;
      const titles = [...allTags(block, 'image:title'), ...allTags(block, 'image:caption')].filter(Boolean);
      entries.push({ loc, titles, lastmod: firstTag(block, 'lastmod') });
    }
    return { kind: 'urlset', children: [], entries };
  }
  return { kind: 'unknown', children: [], entries: [] };
}

/** True when the entry's URL or any image title matches the filter (case-insensitive). */
export function sitemapEntryMatches(entry: SitemapEntry, filter: RegExp | null): boolean {
  if (!filter) return true;
  if (filter.test(entry.loc)) return true;
  return entry.titles.some((t) => filter.test(t));
}
