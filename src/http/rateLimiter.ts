/**
 * Global request throttle: at most `concurrency` in flight and at least `minDelayMs`
 * (+ random jitter) between consecutive request starts. Single instance per crawl so
 * pages, JSON endpoints and image downloads all share the same budget.
 */
export class RateLimiter {
  private active = 0;
  private lastStart = 0;
  private waiters: Array<() => void> = [];

  constructor(
    private readonly minDelayMs: number,
    private readonly jitterMs: number,
    private readonly concurrency: number,
  ) {}

  async acquire(): Promise<void> {
    while (this.active >= this.concurrency) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active++;
    const wait = this.lastStart + this.minDelayMs + Math.floor(Math.random() * (this.jitterMs + 1)) - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastStart = Date.now();
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waiters.shift();
    if (next) next();
  }

  /** Push the next allowed start time into the future (used after 429 / Retry-After). */
  penalise(ms: number): void {
    this.lastStart = Math.max(this.lastStart, Date.now() + ms - this.minDelayMs);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
