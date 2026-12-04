// Runs the extension's extraction on a saved page, exactly as the content script does (cheerio/slim).
//   npx tsx extension/check.ts <saved.html> <page-url>            product page
//   npx tsx extension/check.ts --listing <saved.html> <page-url>  collection page (product + next-page links)
//   npx tsx extension/check.ts --records <saved.html> <page-url>  collection page as records (collection feed / cards)
// Add --profile <profile.json> (a site profile as shown under Settings → Site profiles → Edit) to read the page
// with those taught rules merged over the bundled config.
import { readFile } from 'node:fs/promises';
import * as cheerio from 'cheerio/slim';
import { parseProfile, type SiteProfile } from '../src/profile/profile.js';
import { extractListing, extractListingRecords, extractProduct, fetchJsonFetcher } from './src/extract.js';

const args = process.argv.slice(2);
let profile: SiteProfile | null = null;
const at = args.indexOf('--profile');
if (at !== -1) {
  const file = args[at + 1];
  if (!file) throw new Error('--profile needs a JSON file');
  const parsed = parseProfile(JSON.parse(await readFile(file, 'utf8')));
  if (!parsed.ok) throw new Error(`profile: ${parsed.error}`);
  profile = parsed.profile;
  args.splice(at, 2);
}
const mode = args[0] === '--listing' ? 'listing' : args[0] === '--records' ? 'records' : 'product';
const [file, url] = mode === 'product' ? args : args.slice(1);
if (!file || !url) throw new Error('usage: npx tsx extension/check.ts [--listing|--records] [--profile profile.json] <saved.html> <page-url>');
const html = await readFile(file, 'utf8');
const $ = cheerio.load(html);
const result = mode === 'listing'
  ? extractListing(url, html, $, profile)
  : mode === 'records'
    ? await extractListingRecords(url, html, $, fetchJsonFetcher(fetch), profile)
    : await extractProduct(url, html, $, 'check', fetchJsonFetcher(fetch), profile);
console.log(JSON.stringify(result, null, 1));
