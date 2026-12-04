import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import type { DuplicateDetector } from '../dedupe/duplicateDetector.js';
import type { Fetcher, FetchResult } from '../http/fetcher.js';
import { StopCrawlError } from '../http/fetcher.js';
import type { ImageRecord, ProductRecord } from '../types.js';
import { ensureDir, linkOrCopy, safeJoin } from '../util/fs.js';
import { sha256 } from '../util/hash.js';
import type { Logger } from '../util/logger.js';

export interface DownloaderOptions {
  fetcher: Fetcher;
  dedupe: DuplicateDetector;
  /** Absolute path of output/<website-name>/ */
  siteDir: string;
  minBytes: number;
  log: Logger;
}

const CONTENT_TYPE_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/pjpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/bmp': '.bmp',
  'image/tiff': '.tif',
};

/** Sniff the real file type from magic bytes so an HTML error page is never stored as an image. */
export function sniffImageExtension(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return '.png';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return '.gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return '.webp';
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (/avif|avis/.test(brand)) return '.avif';
    if (/heic|heix|mif1/.test(brand)) return '.heic';
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) return '.bmp';
  if ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a) || (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00)) return '.tif';
  return null;
}

/**
 * Downloads product images into output/<site>/images/<product_id>/NN-<type>.<ext>.
 * Bytes are written exactly as received: no resizing, recompression or metadata changes.
 */
export class ImageDownloader {
  constructor(private readonly o: DownloaderOptions) {}

  async downloadForProduct(product: ProductRecord): Promise<void> {
    const productDir = safeJoin(this.o.siteDir, 'images', product.product_id);
    await ensureDir(productDir);
    for (const image of product.images) {
      if (image.status !== 'pending') continue;
      try {
        await this.downloadOne(product, image, productDir);
      } catch (err) {
        if (err instanceof StopCrawlError) throw err;
        image.status = 'failed';
        image.error = (err as Error).message;
        this.o.log.warn({ product: product.product_id, image: image.image_id, url: image.image_url, err: image.error }, 'image download failed');
      }
    }
  }

  private async downloadOne(product: ProductRecord, image: ImageRecord, productDir: string): Promise<void> {
    const baseName = `${String(image.position).padStart(2, '0')}-${image.image_type}`;

    // Same URL (or a size variant of it) already downloaded for another product → link, don't re-download.
    const knownByUrl = this.o.dedupe.findByUrl(image.image_url);
    if (knownByUrl?.local_file) {
      await this.markDuplicate(image, knownByUrl.image_id, knownByUrl.local_file, productDir, baseName);
      this.o.dedupe.noteDuplicateUrl();
      return;
    }

    let result: FetchResult | null = null;
    let usedUrl = image.image_url;
    const upgrade = image.upgrade_candidate;
    if (upgrade) {
      const attempt = await this.o.fetcher.fetchBinary(upgrade);
      if (attempt.ok && !attempt.blockedByRobots && sniffImageExtension(attempt.body) && attempt.body.length >= this.o.minBytes) {
        result = attempt;
        usedUrl = upgrade;
        this.o.log.debug({ image: image.image_id, from: image.image_url, to: upgrade }, 'upgraded thumbnail to original');
      } else {
        this.o.log.debug({ image: image.image_id, candidate: upgrade, status: attempt.status }, 'upgrade candidate not served; using discovered URL');
      }
    }
    if (!result) {
      result = await this.o.fetcher.fetchBinary(image.image_url);
      usedUrl = image.image_url;
    }
    if (result.blockedByRobots) {
      image.status = 'skipped';
      image.error = 'blocked by robots.txt';
      return;
    }
    if (!result.ok) throw new Error(`HTTP ${result.status}`);
    const sniffed = sniffImageExtension(result.body);
    if (!sniffed) throw new Error(`response is not an image (content-type: ${result.contentType ?? 'unknown'})`);
    if (result.body.length < this.o.minBytes) throw new Error(`file too small (${result.body.length} bytes)`);

    const hash = sha256(result.body);
    image.image_url = usedUrl;
    image.content_hash = hash;

    const knownByContent = this.o.dedupe.findByContent(hash);
    if (knownByContent?.local_file) {
      await this.markDuplicate(image, knownByContent.image_id, knownByContent.local_file, productDir, baseName);
      this.o.dedupe.noteDuplicateContent();
      this.o.dedupe.registerUrl(image.original_url, knownByContent);
      return;
    }

    const ext = CONTENT_TYPE_EXT[(result.contentType ?? '').split(';')[0]!.trim().toLowerCase()] ?? sniffed;
    const fileName = `${baseName}${ext}`;
    const absolute = safeJoin(productDir, fileName);
    await writeFile(absolute, result.body);
    image.local_file = path.posix.join('images', product.product_id, fileName);
    image.status = 'downloaded';
    const known = { image_id: image.image_id, local_file: image.local_file };
    this.o.dedupe.registerContent(hash, known);
    this.o.dedupe.registerUrl(image.original_url, known);
    if (usedUrl !== image.original_url) this.o.dedupe.registerUrl(usedUrl, known);
  }

  private async markDuplicate(image: ImageRecord, ofId: string, existingRelative: string, productDir: string, baseName: string): Promise<void> {
    const ext = path.extname(existingRelative) || '.img';
    const target = safeJoin(productDir, `${baseName}${ext}`);
    const source = path.join(this.o.siteDir, existingRelative);
    await linkOrCopy(source, target);
    image.local_file = path.posix.join(path.posix.relative(this.o.siteDir.replace(/\\/g, '/'), productDir.replace(/\\/g, '/')), `${baseName}${ext}`);
    image.duplicate_of = ofId;
    image.status = 'duplicate';
  }
}
