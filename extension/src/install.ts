// What happens around install and uninstall: a fresh store install opens the getting-started guide once, and Chrome
// opens a short feedback page on the site after the extension is removed. Only the version goes in that address.
// An unpacked copy (own testing, the e2e runs) does neither, so it never opens or counts on the live site.

export const WELCOME_URL = 'https://webproductscraper.com/guides/getting-started/';

/** chrome.runtime.onInstalled reason + chrome.management.getSelf() installType. */
export const shouldWelcome = (reason: string, installType: string): boolean => reason === 'install' && installType !== 'development';

export const uninstallUrl = (version: string): string => `https://webproductscraper.com/uninstall/?v=${encodeURIComponent(version)}`;

/** A made-up shop on the site that the panel reads without help, for a first try when the page has nothing to read. */
export const SAMPLE_SHOP_URL = 'https://webproductscraper.com/demo-shop/';

/** Step 1 shows "Try it on a sample shop" only when the page gave no products at all and no site is waiting to be allowed. */
export const showSampleShop = (productsOnPage: number, allowPending: boolean): boolean => productsOnPage === 0 && !allowPending;
