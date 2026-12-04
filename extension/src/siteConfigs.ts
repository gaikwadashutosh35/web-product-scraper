import { scraperConfigSchema, type ScraperConfig } from '../../src/config/schema.js';
import deodap from '../../configs/deodap.in.json';
import amazon from '../../configs/amazon.in.json';
import flipkart from '../../configs/flipkart.com.json';
import decathlon from '../../configs/decathlon.in.json';
import myntra from '../../configs/myntra.com.json';
import tatacliq from '../../configs/tatacliq.com.json';
import snapdeal from '../../configs/snapdeal.com.json';
import lenskart from '../../configs/lenskart.com.json';
import firstcry from '../../configs/firstcry.com.json';
import purplle from '../../configs/purplle.com.json';
import bewakoof from '../../configs/bewakoof.com.json';
import souledstore from '../../configs/thesouledstore.com.json';
import mamaearth from '../../configs/mamaearth.in.json';
import nike from '../../configs/nike.in.json';
import { BUNDLED_HOSTS } from './hosts.js';
import { applyProfile, type SiteProfile } from '../../src/profile/profile.js';

/** Site configs bundled into the extension, keyed by host (the hosts are listed in hosts.ts). Same files the CLI uses. */
const BUNDLED: Record<string, unknown> = {
  'deodap.in': deodap,
  'www.deodap.in': deodap,
  'amazon.in': amazon,
  'www.amazon.in': amazon,
  'flipkart.com': flipkart,
  'www.flipkart.com': flipkart,
  'decathlon.in': decathlon,
  'www.decathlon.in': decathlon,
  'myntra.com': myntra,
  'www.myntra.com': myntra,
  'tatacliq.com': tatacliq,
  'www.tatacliq.com': tatacliq,
  'snapdeal.com': snapdeal,
  'www.snapdeal.com': snapdeal,
  'lenskart.com': lenskart,
  'www.lenskart.com': lenskart,
  'firstcry.com': firstcry,
  'www.firstcry.com': firstcry,
  'purplle.com': purplle,
  'www.purplle.com': purplle,
  'bewakoof.com': bewakoof,
  'www.bewakoof.com': bewakoof,
  'thesouledstore.com': souledstore,
  'www.thesouledstore.com': souledstore,
  'mamaearth.in': mamaearth,
  'www.mamaearth.in': mamaearth,
  'nike.in': nike,
  'www.nike.in': nike,
};
for (const h of BUNDLED_HOSTS) if (!(h in BUNDLED)) throw new Error(`hosts.ts lists ${h} but siteConfigs.ts has no config for it`);

/**
 * Shops that run the same site on many country domains. The config's selectors and URL patterns are written
 * for the family, and the page's own host becomes the allowed host, so amazon.com is read like amazon.in.
 */
const FAMILIES: Array<{ host: RegExp; config: unknown }> = [
  { host: /^(?:[\w-]+\.)*amazon\.[a-z]{2,3}(?:\.[a-z]{2})?$/i, config: amazon },
];

/**
 * The bundled config for the page's host (else a default config: structured data only, no selectors), with the
 * user's saved site profile for that host merged on top when one is given.
 */
export function siteConfigFor(pageUrl: string, profile?: SiteProfile | null): ScraperConfig {
  const host = new URL(pageUrl).hostname;
  const family = BUNDLED[host] ? null : FAMILIES.find((f) => f.host.test(host));
  const raw = BUNDLED[host]
    ?? (family ? forHost(family.config, host, pageUrl) : { site: { name: host, startUrls: [pageUrl], allowedHosts: [host] } });
  const config = scraperConfigSchema.parse(raw);
  // in the browser the product's own data is enough; a whole-page image scan would add "recommended" products
  config.images.genericScan = false;
  return profile && profile.host.toLowerCase() === host.toLowerCase() ? applyProfile(config, profile) : config;
}

/** The family's config with this country domain as the shop: only the host-dependent parts change. */
function forHost(config: unknown, host: string, pageUrl: string): unknown {
  const clone = JSON.parse(JSON.stringify(config)) as { site: Record<string, unknown> };
  clone.site.name = host;
  clone.site.startUrls = [pageUrl];
  clone.site.allowedHosts = [...new Set([host, host.replace(/^www\./, ''), `www.${host.replace(/^www\./, '')}`])];
  return clone;
}
