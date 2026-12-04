/** The page's JSON-LD Product offer price, or null: the adapters that read a price from page data check it against this,
 *  so a recommendation's numbers are never taken for the page's own product. */
export function ldPrice(html: string): number | null {
  for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data: unknown = JSON.parse(m[1]!);
      for (const x of Array.isArray(data) ? data : [data]) {
        const o = x as { '@type'?: string; offers?: { price?: number | string } | Array<{ price?: number | string }> };
        const offer = Array.isArray(o?.offers) ? o.offers[0] : o?.offers;
        if (o?.['@type'] === 'Product' && offer?.price !== undefined) return Number(offer.price);
      }
    } catch { /* another script */ }
  }
  return null;
}
