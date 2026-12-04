// Bundles the extension: node extension/build.mjs   (output in extension/dist/: content, sidepanel, background, picker (injected only when the user picks an element), catalogue (the PDF catalogue page), preview (the website preview, website/preview.html); load extension/ unpacked in Chrome)
import { build } from 'esbuild';

await build({
  entryPoints: ['extension/src/content.ts', 'extension/src/sidepanel.ts', 'extension/src/background.ts', 'extension/src/picker.ts', 'extension/src/catalogue.ts', 'extension/src/preview.ts'],
  outdir: 'extension/dist',
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  platform: 'browser',
  // the parser only needs cheerio's HTML side; the full entry pulls in Node-only networking
  alias: { cheerio: 'cheerio/slim' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
});
