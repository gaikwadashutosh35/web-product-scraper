/** Stable, zero-padded sequential identifiers: SCRAPE-000001, IMG-000001. */
export class IdGenerator {
  private counters = new Map<string, number>();

  constructor(private readonly width = 6) {}

  next(prefix: string): string {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return `${prefix}-${String(n).padStart(this.width, '0')}`;
  }

  /** Continue numbering after existing ids (used when importing / resuming). */
  seed(prefix: string, lastNumber: number): void {
    const current = this.counters.get(prefix) ?? 0;
    if (lastNumber > current) this.counters.set(prefix, lastNumber);
  }
}

export const PRODUCT_ID_PREFIX = 'SCRAPE';
export const IMAGE_ID_PREFIX = 'IMG';
