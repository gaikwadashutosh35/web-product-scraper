/** Raised when the crawl must stop: request budget exhausted, or the site is signalling us to go away. */
export class StopCrawlError extends Error {
  constructor(
    public readonly reason: string,
    message?: string,
  ) {
    super(message ?? reason);
    this.name = 'StopCrawlError';
  }
}
