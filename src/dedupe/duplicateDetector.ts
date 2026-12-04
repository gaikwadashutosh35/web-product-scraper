import { imageIdentityKey } from '../images/resolution.js';
import { sha256 } from '../util/hash.js';

export interface KnownImage {
  image_id: string;
  local_file: string | null;
}

/**
 * Detects duplicate images three ways, as required by the specification:
 *  - normalised URL (size variants of the same file collapse to one key),
 *  - hash of the normalised URL (stable id for reporting),
 *  - hash of the downloaded bytes (catches the same file served under different names).
 * Product ↔ image relationships are kept by the caller; only the physical download is skipped.
 */
export class DuplicateDetector {
  private byUrlKey = new Map<string, KnownImage>();
  private byUrlHash = new Map<string, KnownImage>();
  private byContent = new Map<string, KnownImage>();
  duplicateUrls = 0;
  duplicateContent = 0;

  urlHash(url: string): string {
    return sha256(imageIdentityKey(url));
  }

  findByUrl(url: string): KnownImage | undefined {
    return this.byUrlKey.get(imageIdentityKey(url)) ?? this.byUrlHash.get(this.urlHash(url));
  }

  registerUrl(url: string, known: KnownImage): void {
    this.byUrlKey.set(imageIdentityKey(url), known);
    this.byUrlHash.set(this.urlHash(url), known);
  }

  findByContent(hash: string): KnownImage | undefined {
    return this.byContent.get(hash);
  }

  registerContent(hash: string, known: KnownImage): void {
    this.byContent.set(hash, known);
  }

  noteDuplicateUrl(): void {
    this.duplicateUrls++;
  }

  noteDuplicateContent(): void {
    this.duplicateContent++;
  }

  get total(): number {
    return this.duplicateUrls + this.duplicateContent;
  }
}
