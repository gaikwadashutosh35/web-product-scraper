// Hosts with a bundled site config. Kept apart from siteConfigs.ts (which pulls in the config schema) so the
// background worker can know the shop hosts without bundling the parser.
export const BUNDLED_HOSTS: string[] = ['deodap.in', 'www.deodap.in', 'amazon.in', 'www.amazon.in', 'flipkart.com', 'www.flipkart.com', 'decathlon.in', 'www.decathlon.in', 'myntra.com', 'www.myntra.com', 'tatacliq.com', 'www.tatacliq.com', 'snapdeal.com', 'www.snapdeal.com', 'lenskart.com', 'www.lenskart.com', 'firstcry.com', 'www.firstcry.com', 'purplle.com', 'www.purplle.com', 'bewakoof.com', 'www.bewakoof.com', 'thesouledstore.com', 'www.thesouledstore.com', 'mamaearth.in', 'www.mamaearth.in', 'nike.in', 'www.nike.in'];

/** Shops running on many country domains (amazon.in, amazon.com, amazon.co.uk …): one config serves them all. */
export const BUNDLED_HOST_PATTERNS: RegExp[] = [/^(?:[\w-]+\.)*amazon\.[a-z]{2,3}(?:\.[a-z]{2})?$/i];

/** Is this host one the extension already carries a config for? */
export function isBundledHost(host: string): boolean {
  const bare = host.replace(/^www\./, '');
  return BUNDLED_HOSTS.some((h) => h.replace(/^www\./, '') === bare) || BUNDLED_HOST_PATTERNS.some((re) => re.test(host));
}
