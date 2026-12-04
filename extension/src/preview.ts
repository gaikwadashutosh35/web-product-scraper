// The website preview (1.10.0): extension/website/preview.html?p=<page>. Builds the page the visitor asked for from
// the products and settings the panel saved (step 4 → Website → Preview website) and shows it with the extension's
// own site.css, site.js and fonts; photos load from their addresses. The ZIP is built from the same buildSite().
import { buildSite, previewHtml, type SiteProduct, type SiteShop } from './website.js';

void (async () => {
  const { sitePreview } = (await chrome.storage.local.get('sitePreview')) as { sitePreview?: { shop: SiteShop; products: SiteProduct[] } };
  if (!sitePreview) { document.body.textContent = 'Open the preview from the extension: step 4, Website, Preview website.'; return; }
  const path = new URLSearchParams(location.search).get('p') || 'index.html';
  const files = buildSite(sitePreview.shop, sitePreview.products);
  const page = files.find((f) => f.name === path) ?? files.find((f) => f.name === '404.html')!;
  document.open();
  document.write(previewHtml(page.text, page.name));
  document.close();
})();
