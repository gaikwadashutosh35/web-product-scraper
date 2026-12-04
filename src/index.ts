#!/usr/bin/env node
import path from 'node:path';
import { Command } from 'commander';
import { loadConfig, parseConfig, type ConfigOverrides } from './config/load.js';
import { scraperConfigSchema } from './config/schema.js';
import { Crawler } from './crawler/crawler.js';
import { buildReport, exportReport } from './export/report.js';
import { productsFromJson } from './export/json.js';
import { importWebScraperCsv, parseMappingOverrides } from './importers/webScraperCsv.js';
import { formatInspection, inspectUrl } from './inspect/inspect.js';
import { createRuntime } from './runtime.js';
import { buildWebScraperSitemap } from './sitemap/webScraperSitemap.js';
import { finaliseStatus } from './crawler/crawler.js';
import { StopCrawlError } from './http/fetcher.js';
import { writeJson } from './util/fs.js';
import { createLogger } from './util/logger.js';
import { readFile } from 'node:fs/promises';

const program = new Command();
program.name('jewellery-scraper').description('Polite website scraper producing products.json + original images for the Jewellery Image Generator.').version('0.1.0');
program.option('--log-level <level>', 'trace | debug | info | warn | error', process.env.LOG_LEVEL ?? 'info');

function cliOverrides(opts: Record<string, unknown>): ConfigOverrides {
  const num = (v: unknown): number | undefined => (v === undefined ? undefined : Number(v));
  return {
    maxProducts: num(opts.maxProducts),
    maxPages: num(opts.maxPages),
    maxDepth: num(opts.maxDepth),
    maxRequests: num(opts.maxRequests),
    requestDelayMs: num(opts.delay),
    download: opts.download === false ? false : undefined,
    renderMode: opts.render ? 'browser' : undefined,
    outputDir: typeof opts.out === 'string' ? opts.out : undefined,
  };
}

program
  .command('run')
  .description('Crawl the configured site and write output/<site>/products.json, products.csv, images/ and scrape-report.json')
  .requiredOption('-c, --config <file>', 'site configuration JSON')
  .option('--max-products <n>', 'override limits.maxProducts')
  .option('--max-pages <n>', 'override limits.maxPages')
  .option('--max-depth <n>', 'override limits.maxDepth')
  .option('--max-requests <n>', 'override limits.maxRequests')
  .option('--delay <ms>', 'override politeness.requestDelayMs')
  .option('--no-download', 'collect URLs only, do not download images')
  .option('--render', 'render pages with Playwright (JS-heavy sites, infinite scroll)')
  .option('--out <dir>', 'output directory (default: output)')
  .option('--append', 'merge into an existing output/<site>/products.json: skip products already scraped, continue ids, reuse downloaded images')
  .action(async (opts: Record<string, unknown>) => {
    const log = createLogger(program.opts().logLevel as string);
    const config = await loadConfig(opts.config as string, cliOverrides(opts));
    const rt = createRuntime(config, log);
    log.info({ site: rt.siteName, startUrls: config.site.startUrls, limits: config.limits, delayMs: config.politeness.requestDelayMs, download: config.images.download, render: config.render.mode }, 'starting crawl');

    const crawler = new Crawler(config, {
      fetcher: rt.fetcher,
      log,
      idGen: rt.idGen,
      dedupe: rt.dedupe,
      downloader: rt.downloader,
      onCheckpoint: async (products) => {
        await rt.writeOutputs(products);
        log.info({ products: products.length }, 'checkpoint written');
      },
    });
    if (opts.append) {
      const existingFile = path.join(rt.siteDir, 'products.json');
      try {
        const existing = JSON.parse(await readFile(existingFile, 'utf8')) as unknown;
        crawler.seedExisting(productsFromJson(existing));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') log.info({ existingFile }, 'append mode: no previous products.json, starting fresh');
        else throw new Error(`append mode: could not read ${existingFile}: ${(err as Error).message}`);
      }
    }
    const onSignal = (): void => {
      log.warn('interrupt received; finishing current page and writing outputs');
      crawler.stop('interrupted');
    };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    const result = await crawler.run();
    const report = buildReport(config, result.products[0]?.source_website ?? rt.siteName, result.products, result.stats, rt.fetcher.stats(), rt.dedupe.total, result.startedAt, result.finishedAt);
    await exportReport(report, path.join(rt.siteDir, 'scrape-report.json'));
    log.info(
      {
        outputDir: rt.siteDir,
        products: report.products_scraped,
        partial: report.products_partial,
        failed: report.products_failed,
        images: report.images_downloaded,
        duplicates: report.duplicate_images,
        requests: report.requests,
        stopped: report.stopped_reason,
        seconds: Math.round(report.total_execution_ms / 1000),
      },
      'crawl finished',
    );
  });

program
  .command('inspect')
  .description('Analyse one page: platform, structured data, image sources, pagination and a suggested config (one request)')
  .argument('<url>')
  .option('-c, --config <file>', 'existing site config to test selectors against')
  .option('--render', 'render with Playwright before inspecting')
  .option('--json', 'print the full report as JSON')
  .option('--out <file>', 'also write the JSON report to a file')
  .action(async (url: string, opts: Record<string, unknown>) => {
    const log = createLogger(program.opts().logLevel as string);
    const config = opts.config ? await loadConfig(opts.config as string, { renderMode: opts.render ? 'browser' : undefined }) : scraperConfigSchema.parse({ site: { startUrls: [url] }, render: { mode: opts.render ? 'browser' : 'http' }, politeness: { requestDelayMs: 0 } });
    const rt = createRuntime(config, log);
    try {
      const report = await inspectUrl(url, rt.fetcher, log, config);
      if (opts.out) await writeJson(opts.out as string, report);
      process.stdout.write((opts.json ? JSON.stringify(report, null, 2) : formatInspection(report)) + '\n');
    } finally {
      await rt.fetcher.close();
    }
  });

program
  .command('sitemap')
  .description('Generate a Web Scraper Chrome-extension sitemap from a site config (unset selectors become TODO placeholders)')
  .requiredOption('-c, --config <file>')
  .option('--out <file>', 'write the sitemap JSON here (default: print)')
  .option('--id <id>', 'sitemap id')
  .action(async (opts: Record<string, unknown>) => {
    const config = await loadConfig(opts.config as string);
    const { sitemap, warnings } = buildWebScraperSitemap(config, opts.id as string | undefined);
    for (const w of warnings) process.stderr.write(`warning: ${w}\n`);
    if (opts.out) {
      await writeJson(opts.out as string, sitemap);
      process.stdout.write(`sitemap written to ${opts.out as string}\n`);
    } else {
      process.stdout.write(JSON.stringify(sitemap, null, 2) + '\n');
    }
  });

program
  .command('import-webscraper')
  .description('Convert a Web Scraper Chrome-extension CSV export into products.json / products.csv (optionally downloading originals)')
  .argument('<csv>')
  .requiredOption('-c, --config <file>', 'site config (used for site name, limits, politeness and output dir)')
  .option('--map <spec>', 'column mapping overrides, e.g. "name=title|name,url=item_page_link,imageColumnPattern=^image"')
  .option('--download', 'download the images (respects rate limits and robots.txt)', false)
  .option('--out <dir>', 'output directory (default: output)')
  .action(async (csv: string, opts: Record<string, unknown>) => {
    const log = createLogger(program.opts().logLevel as string);
    const config = await loadConfig(opts.config as string, { download: Boolean(opts.download), outputDir: opts.out as string | undefined });
    const rt = createRuntime(config, log);
    const startedAt = new Date();
    const { products, rows, skippedRows } = await importWebScraperCsv(csv, config, rt.idGen, parseMappingOverrides(opts.map as string | undefined));
    log.info({ rows, skippedRows, products: products.length, images: products.reduce((n, p) => n + p.image_count, 0) }, 'csv parsed');
    let stopped: string | null = null;
    try {
      for (const p of products) {
        if (rt.downloader) {
          p.status = 'processing';
          await rt.downloader.downloadForProduct(p);
        } else {
          for (const i of p.images) i.status = 'skipped';
        }
        finaliseStatus(p, Boolean(rt.downloader));
      }
    } catch (err) {
      if (!(err instanceof StopCrawlError)) throw err;
      stopped = err.reason;
      log.warn({ reason: err.reason }, err.message);
    } finally {
      await rt.fetcher.close();
    }
    await rt.writeOutputs(products);
    const report = buildReport(
      config,
      products[0]?.source_website ?? rt.siteName,
      products,
      { pagesDiscovered: 0, pagesFetched: 0, pagesByKind: { homepage: 0, category: 0, collection: 0, listing: 0, product: products.length, other: 0 }, productsDiscovered: products.length, duplicateProductsSkipped: rows - skippedRows - products.length, robotsBlocked: 0, stoppedReason: stopped },
      rt.fetcher.stats(),
      rt.dedupe.total,
      startedAt,
      new Date(),
    );
    await exportReport(report, path.join(rt.siteDir, 'scrape-report.json'));
    log.info({ outputDir: rt.siteDir, products: products.length, downloaded: report.images_downloaded, duplicates: report.duplicate_images }, 'import finished');
  });

program
  .command('validate-config')
  .description('Validate a site configuration file')
  .argument('<file>')
  .action(async (file: string) => {
    const raw = JSON.parse(await readFile(file, 'utf8')) as unknown;
    const config = parseConfig(raw);
    process.stdout.write(`OK: ${file}\n${JSON.stringify(config, null, 2)}\n`);
  });

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(`error: ${(err as Error).message}\n`);
  process.exitCode = 1;
});
