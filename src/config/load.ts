import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { scraperConfigSchema, type ScraperConfig } from './schema.js';

export interface ConfigOverrides {
  maxProducts?: number;
  maxPages?: number;
  maxDepth?: number;
  maxRequests?: number;
  requestDelayMs?: number;
  download?: boolean;
  renderMode?: 'http' | 'browser';
  outputDir?: string;
}

/**
 * Environment variables named in the specification override the config file:
 * MAX_PRODUCTS, MAX_PAGES, MAX_DEPTH, MAX_REQUESTS, REQUEST_DELAY (ms).
 */
function envOverrides(env: NodeJS.ProcessEnv): ConfigOverrides {
  const num = (v: string | undefined): number | undefined => {
    if (v === undefined || v.trim() === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    maxProducts: num(env.MAX_PRODUCTS),
    maxPages: num(env.MAX_PAGES),
    maxDepth: num(env.MAX_DEPTH),
    maxRequests: num(env.MAX_REQUESTS),
    requestDelayMs: num(env.REQUEST_DELAY),
  };
}

export function applyOverrides(config: ScraperConfig, o: ConfigOverrides): ScraperConfig {
  const next: ScraperConfig = structuredClone(config);
  if (o.maxProducts !== undefined) next.limits.maxProducts = o.maxProducts;
  if (o.maxPages !== undefined) next.limits.maxPages = o.maxPages;
  if (o.maxDepth !== undefined) next.limits.maxDepth = o.maxDepth;
  if (o.maxRequests !== undefined) next.limits.maxRequests = o.maxRequests;
  if (o.requestDelayMs !== undefined) next.politeness.requestDelayMs = o.requestDelayMs;
  if (o.download !== undefined) next.images.download = o.download;
  if (o.renderMode !== undefined) next.render.mode = o.renderMode;
  if (o.outputDir !== undefined) next.output.dir = o.outputDir;
  return next;
}

export function parseConfig(raw: unknown): ScraperConfig {
  const result = scraperConfigSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
    throw new Error(`Invalid scraper configuration:\n${issues}`);
  }
  return result.data;
}

export async function loadConfig(file: string, cli: ConfigOverrides = {}, env = process.env): Promise<ScraperConfig> {
  const absolute = path.resolve(file);
  const text = await readFile(absolute, 'utf8');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Config file ${absolute} is not valid JSON: ${(err as Error).message}`);
  }
  const base = parseConfig(raw);
  return applyOverrides(applyOverrides(base, envOverrides(env)), cli);
}

/** Derive the output folder name (`output/<website-name>/`) from the site config. */
export function websiteName(config: ScraperConfig): string {
  if (config.site.name) return safeFolderName(config.site.name);
  const first = config.site.startUrls[0] ?? config.site.sitemapUrls[0];
  if (!first) throw new Error('site.name is required when no startUrls / sitemapUrls are configured');
  const host = new URL(first).hostname.replace(/^www\./, '');
  return safeFolderName(host);
}

export function safeFolderName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'site';
}
