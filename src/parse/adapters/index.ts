import type { CheerioAPI } from 'cheerio';
import type { Platform } from '../../types.js';
import { bigCommerceAdapter } from './bigcommerce.js';
import { magentoAdapter } from './magento.js';
import { myntraAdapter } from './myntra.js';
import { flipkartAdapter } from './flipkart.js';
import { nykaaAdapter } from './nykaa.js';
import { meeshoAdapter } from './meesho.js';
import { nykaaFashionAdapter } from './nykaafashion.js';
import { openCartAdapter } from './opencart.js';
import { prestaShopAdapter } from './prestashop.js';
import { hikaShopAdapter } from './hikashop.js';
import { virtueMartAdapter } from './virtuemart.js';
import { shopifyAdapter } from './shopify.js';
import type { AdapterContext, AdapterProduct, PlatformAdapter } from './types.js';
import { wooCommerceAdapter } from './woocommerce.js';

export type { AdapterContext, AdapterProduct, PlatformAdapter } from './types.js';

/** Detection order matters only when a page carries markers of two platforms (a Shopify theme embedding a Woo widget): first wins. */
export const ADAPTERS: readonly PlatformAdapter[] = [shopifyAdapter, wooCommerceAdapter, magentoAdapter, bigCommerceAdapter, myntraAdapter, flipkartAdapter, nykaaAdapter, meeshoAdapter, nykaaFashionAdapter, openCartAdapter, prestaShopAdapter, hikaShopAdapter, virtueMartAdapter];

export function adapterFor(platform: Platform): PlatformAdapter | null {
  return ADAPTERS.find((a) => a.id === platform) ?? null;
}

export function detectAdapter(html: string, $: CheerioAPI): PlatformAdapter | null {
  for (const a of ADAPTERS) {
    try {
      if (a.detect(html, $)) return a;
    } catch {
      /* a broken detector must not break the page */
    }
  }
  return null;
}

/**
 * Run an adapter's product reader. Adapters supplement the generic engine, so a failure here is logged by the
 * caller and the page is read like any other; it never aborts the crawl.
 */
export function runAdapter(adapter: PlatformAdapter, ctx: AdapterContext, onError?: (err: Error) => void): AdapterProduct | null {
  try {
    return adapter.extractProduct(ctx);
  } catch (err) {
    onError?.(err instanceof Error ? err : new Error(String(err)));
    return null;
  }
}
