# Web Product Scraper

A free Chrome extension that turns an online shop's product pages into a spreadsheet and a folder of photos.

Open a category, search or product page and the side panel lists its products as a table, with name, price and list price as numbers, SKU, brand, stock, description, and every image and video. Download it as Excel, CSV or JSON, as a Shopify or WooCommerce import file, as a ZIP with a folder of full-size photos for each product, or as a PDF catalogue with a WhatsApp button on every product.

- Chrome Web Store: https://chromewebstore.google.com/detail/web-product-scraper/kadmncbolnfbdlklpnghcgagelbljjhn
- Website and guides: https://webproductscraper.com/

There is no account and no paid tier, and everything stays in your browser.

## What it does

- **Reads the page you are on.** Shopify, WooCommerce, Magento 2 and BigCommerce stores each have their own reader. Other shops are read from the product data they publish (JSON-LD, Open Graph, embedded theme data).
- **Scrapes many pages in one run.** Up to 500 listing pages per run, read quick from the list cards or full from each product page. A run can also read a pasted list of links.
- **Repeats and watches prices.** A page can be read again every day or week, with a notification when a price drops. Price changes are marked as up, down or new in your list.
- **Exports what you need.** Excel, CSV, JSON, a shop import file, a photo and video ZIP, or a PDF catalogue. Search, filter and tick rows first, and the export holds exactly those rows.
- **Learns odd shops.** If a shop is read wrong, Teach this site lets you click the right value once, and every page of that shop is read correctly from then on.

## Privacy

The scraped list lives in Chrome's local storage. The extension sends nothing anywhere unless you type the address of your own tool in its settings, or switch on the optional AI tags (off by default), which send the chosen products' names, descriptions and prices to get suggestions.

Access to a shop is requested one site at a time, when you start a run there. The extension opens only a few tabs at once, waits between page loads, and stops by itself if a site starts refusing. Please respect each site's terms of use.

## Run it from source

You need Node.js 20 or newer.

```bash
npm install
npm run build:extension
```

Then in Chrome open `chrome://extensions`, turn on Developer mode, choose Load unpacked, and select the `extension/` folder.

## Develop

| Command | What it does |
|---|---|
| `npm test` | Runs the unit tests (Vitest) against the saved shop pages in `test/fixtures/` |
| `npm run typecheck` | Type-checks the shared parsing code in `src/` |
| `npm run typecheck:extension` | Type-checks the extension |
| `npm run build:extension` | Bundles the extension into `extension/dist/` |

## Layout

```
extension/            the Chrome extension (manifest, side panel, background worker, content script, e2e scripts)
src/parse/            product readers: one adapter per platform, plus structured data, variants, stock, images, reviews
src/                  shared code the extension imports (profiles, pagination, URL handling)
configs/              bundled settings for specific shops
test/                 unit tests and saved shop pages used as fixtures
```

Adding a platform means adding an adapter in `src/parse/adapters/`, registering it in `src/parse/adapters/index.ts`, and adding a fixture and a test.

## Author

Made by Ashutosh Gaikwad, an independent developer.
