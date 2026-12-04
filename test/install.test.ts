import { describe, expect, it } from 'vitest';
import { SAMPLE_SHOP_URL, shouldWelcome, showSampleShop, uninstallUrl, WELCOME_URL } from '../extension/src/install.js';

describe('welcome page and uninstall feedback (1.6.1)', () => {
  it('opens the getting-started guide once, on a fresh store install only', () => {
    expect(WELCOME_URL).toBe('https://webproductscraper.com/guides/getting-started/');
    expect(shouldWelcome('install', 'normal')).toBe(true);
    expect(shouldWelcome('update', 'normal')).toBe(false);
    expect(shouldWelcome('chrome_update', 'normal')).toBe(false);
    // an unpacked copy (own testing, the e2e runs) never opens the live site
    expect(shouldWelcome('install', 'development')).toBe(false);
  });

  it('sends only the version to the uninstall page', () => {
    expect(uninstallUrl('1.6.1')).toBe('https://webproductscraper.com/uninstall/?v=1.6.1');
  });

  it('offers the sample shop only when the page gives no products at all and no site needs allowing', () => {
    expect(SAMPLE_SHOP_URL).toBe('https://webproductscraper.com/demo-shop/');
    expect(showSampleShop(0, false)).toBe(true);   // nothing on this page (or a page Chrome will not let it read)
    expect(showSampleShop(12, false)).toBe(false); // products found, even if filters hide them all
    expect(showSampleShop(1, false)).toBe(false);  // a product page
    expect(showSampleShop(0, true)).toBe(false);   // "Allow this site" is the step to take, not a detour
  });
});

describe('permissions (1.9.0)', () => {
  it('asks for no content-settings permission: Chrome words it as camera, microphone and cookies for every site', async () => {
    const { readFileSync } = await import('node:fs');
    const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
    const all = [...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? [])];
    expect(all).not.toContain('contentSettings');
    expect(readFileSync(new URL('../extension/sidepanel.html', import.meta.url), 'utf8')).not.toContain('light-tabs');
  });
});
