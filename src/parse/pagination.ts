import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { PageLink } from './links.js';

/**
 * Pagination of a listing, so a run can read "pages 5 to 12" instead of "the next N pages".
 *
 * Three kinds are recognised, best first:
 * - `url`: the page number is in the address (`?page=7`, `&p=7`, `/page/7/`, `/p7`); any page can be opened
 *   directly. The template is learnt from the page's own numbered and next links and must rebuild one of them
 *   exactly, so it is never a guess.
 * - `next-link`: there are next links but no page number in them; pages are reached one after the other.
 * - `click`: the shop changes pages with buttons that have no address; pages are reached by pressing them in a tab.
 */
export type PageTemplate =
  | { kind: 'query'; param: string; base: string }
  | { kind: 'path'; before: string; after: string; base: string; first: string };

export interface Pagination {
  mode: 'url' | 'next-link' | 'click' | 'none';
  /** The page this listing is on (1 when the address has no page number). */
  current: number;
  /** The last page, when the shop says so ("Page 1 of 333") or its numbered links show it. */
  total: number | null;
  template: PageTemplate | null;
}

const PAGE_PARAM = /^(?:page|p|pg|pagenum|pagenumber|page_number|pageno|page_no|paged|pageindex|currentpage|current_page|pagina|seite)$/i;
/** "/page/7/", "/p/7", "/page-7", "/p7" at the end of a path. */
const PATH_PAGE = /^(.*?)(\/page\/|\/p\/|\/page-|\/p)(\d{1,5})(\/?)$/i;
const PAGE_OF = /^\s*page\s+([\d,]+)\s+(?:of|\/)\s+([\d,]+)\s*$/i;
const OF_PAGES = /^\s*([\d,]+)\s+(?:of|\/)\s+([\d,]+)\s+pages?\s*$/i;
const NEXT_WORD = /^(?:next|next page|›|»|→|>|>>|older)$/i;
export const PAGER_SELECTOR = 'nav, [class*="pagination" i], [class*="pager" i], [class*="paging" i], [aria-label*="pagination" i], [role="navigation"], [data-testid*="pagination" i]';

const int = (s: string | null | undefined): number | null => {
  if (s === null || s === undefined) return null;
  const t = s.replace(/,/g, '').trim();
  return /^\d{1,5}$/.test(t) ? Number(t) : null;
};

/** The address of page `n`. Page 1 is the listing's own address when that address carried no page number. */
export function pageUrlFor(t: PageTemplate, n: number): string {
  if (t.kind === 'query') {
    const u = new URL(t.base);
    if (n <= 1 && !u.searchParams.has(t.param)) return u.toString();
    u.searchParams.set(t.param, String(n));
    return u.toString();
  }
  // page 1 of a /page/N/ listing is the listing's own address, not /page/1
  if (n <= 1) return t.first;
  return `${t.before}${n}${t.after}`;
}

/** A template from one link to page `k`, on the same listing as `current`. */
function templateFrom(current: URL, target: string, k: number): PageTemplate | null {
  let c: URL;
  try { c = new URL(target); } catch { return null; }
  if (c.origin !== current.origin) return null;
  for (const [name, value] of c.searchParams) {
    if (PAGE_PARAM.test(name) && int(value) === k && c.pathname === current.pathname) return { kind: 'query', param: name, base: current.toString() };
  }
  const m = PATH_PAGE.exec(c.pathname);
  if (m && int(m[3]) === k) {
    const listingPath = (p: string) => (PATH_PAGE.test(p) ? p.replace(PATH_PAGE, '$1') : p).replace(/\/$/, '');
    if (listingPath(current.pathname) === m[1]!.replace(/\/$/, '')) {
      // follow the shop's own trailing-slash style, as the current address shows it (links may have been normalised)
      const slash = current.pathname.endsWith('/') ? '/' : m[4]!;
      return { kind: 'path', before: `${c.origin}${m[1]}${m[2]}`, after: `${slash}${c.search}`, base: current.toString(), first: `${c.origin}${m[1]!.replace(/\/$/, '')}${slash}${current.search}` };
    }
  }
  return null;
}

/** The page number a link points at, read from its own address (a page-named parameter or a /page/N path). */
function pageNumberIn(target: string): number | null {
  try {
    const c = new URL(target);
    for (const [name, value] of c.searchParams) if (PAGE_PARAM.test(name) && int(value) !== null) return int(value);
    const m = PATH_PAGE.exec(c.pathname);
    return m ? int(m[3]) : null;
  } catch {
    return null;
  }
}

function currentUnder(t: PageTemplate, url: URL): number {
  if (t.kind === 'query') return int(url.searchParams.get(t.param)) ?? 1;
  const m = PATH_PAGE.exec(url.pathname);
  return m ? Number(m[3]) : 1;
}

/**
 * Read the listing's pagination from its links (`links`, and the next-page URLs already found in `nextPages`) and
 * its text. A template is accepted only when it rebuilds the link it was learnt from.
 */
export function detectPagination($: CheerioAPI, pageUrl: string, nextPages: string[], links: PageLink[]): Pagination {
  let url: URL;
  try { url = new URL(pageUrl); } catch { return { mode: 'none', current: 1, total: null, template: null }; }

  const numbered = links.map((l) => ({ url: l.url, n: int(l.text) })).filter((x): x is { url: string; n: number } => x.n !== null && x.n > 0);
  const tries = [...numbered, ...nextPages.map((u) => ({ url: u, n: pageNumberIn(u) })).filter((x): x is { url: string; n: number } => x.n !== null)];
  let template: PageTemplate | null = null;
  for (const t of tries) {
    const cand = templateFrom(url, t.url, t.n);
    if (!cand) continue;
    const rebuilt = new URL(pageUrlFor(cand, t.n));
    const target = new URL(t.url);
    // the shop may add its own tracking parameters to a link; everything the template writes must match
    const same = rebuilt.pathname.replace(/\/$/, '') === target.pathname.replace(/\/$/, '') && [...rebuilt.searchParams].every(([k, v]) => target.searchParams.get(k) === v || !target.searchParams.has(k));
    if (same) { template = cand; break; }
  }
  const current = template ? currentUnder(template, url) : 1;

  // the shop's own "Page 1 of 333", read per element: Flipkart prints the page numbers straight after it
  let total: number | null = null;
  $('body *').each((_, el) => {
    if (total !== null) return;
    const own = $(el).contents().filter((_, c) => c.type === 'text').text();
    const m = PAGE_OF.exec(own) ?? OF_PAGES.exec(own);
    if (m) total = int(m[2]);
  });
  if (total === null) {
    $('body *').each((_, el) => {
      if (total !== null || $(el).children().length > 3) return;
      const m = PAGE_OF.exec($(el).text()) ?? OF_PAGES.exec($(el).text());
      if (m) total = int(m[2]);
    });
  }
  if (total === null && template) {
    const t = template;
    const pages = numbered.filter((x) => templateFrom(url, x.url, x.n)?.kind === t.kind).map((x) => x.n);
    // the last page is often printed without a link ("1 2 3 … 7" on Amazon): read the numbers of the pager itself
    $(PAGER_SELECTOR).filter((_, box) => $(box).find('a[href]').toArray().some((a) => int($(a).text()) !== null)).find('*').each((_, el) => {
      if ($(el).children().length) return;
      const n = int($(el).text());
      if (n !== null) pages.push(n);
    });
    if (pages.length) total = Math.max(current, ...pages);
  }

  if (template) return { mode: 'url', current, total, template };
  if (nextPages.length) return { mode: 'next-link', current, total, template: null };

  // pressable controls without an address inside a pager: page numbers or a "next" control
  let clickable = false;
  let maxButton = 0;
  $(PAGER_SELECTOR).find('button, [role="button"], a').each((_, el) => {
    const href = $(el).attr('href');
    if ((el as Element).tagName === 'a' && href && !/^#|^javascript:/i.test(href)) return;
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    if (NEXT_WORD.test(text) || /next/i.test($(el).attr('aria-label') ?? '')) clickable = true;
    const n = int(text);
    if (n !== null) { clickable = true; maxButton = Math.max(maxButton, n); }
  });
  if (clickable) return { mode: 'click', current: 1, total: total ?? (maxButton > 1 ? maxButton : null), template: null };
  return { mode: 'none', current: 1, total, template: null };
}
