// npm run e2e: every local browser check (dynamic listings, teaching, page ranges, the list across websites, the tables' search / filters / sort / remove / markup / PDF, the sample shop, photos as JPG and Google Sheets, the check above the downloads, the views and the compact list, the catalogue website with Add / Edit product, AI tags, AI descriptions, product reviews). The 300-product run is separate: npm run e2e:perf.
const dynamic = require('./dynamic.cjs');
const teach = require('./teach.cjs');
const pages = require('./pages.cjs');
const list = require('./list.cjs');
const table = require('./table.cjs');
const sample = require('./sample.cjs');
const photos = require('./photos.cjs');
const checks = require('./checks.cjs');
const views = require('./views.cjs');
const website = require('./website.cjs');
const speed = require('./speed.cjs');
const aitags = require('./aitags.cjs');
const aidesc = require('./aidesc.cjs');
const reviews = require('./reviews.cjs');

(async () => {
  let ok = true;
  for (const run of [dynamic, teach, pages, list, table, sample, photos, checks, views, website, speed, aitags, aidesc, reviews]) ok = (await run()) && ok;
  console.log(ok ? '\nall browser checks passed' : '\nsome browser checks FAILED (see above and docs/quality/e2e-results.json)');
  process.exit(ok ? 0 : 1);
})().catch((err) => { console.error(err); process.exit(1); });
