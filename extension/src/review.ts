// A single, polite request for a store rating. The panel counts successful downloads on this device (nothing leaves
// the browser); on the first one (the second before 1.6.1) the "Download complete" dialog carries one extra line and a "Rate it" button. After
// that dialog has been shown with the request, it is never shown again, whatever the answer.

/** The store's review tab. Fixed to the published listing, so an unpacked copy points to the same place. */
export const REVIEW_URL = 'https://chromewebstore.google.com/detail/web-product-scraper/kadmncbolnfbdlklpnghcgagelbljjhn/reviews';

/** Ask on this successful download (1 = the first). */
export const ASK_ON = 1;

export const REVIEW_TEXT = 'If Web Product Scraper saved you time, a rating on the Chrome Web Store helps other sellers find it.';

export interface ReviewState {
  /** Successful downloads so far (Excel, CSV, JSON or the images & videos ZIP). */
  downloads: number;
  /** The request has been shown once; it is not shown again. */
  asked: boolean;
}

export const STORAGE_KEY = 'reviewAsk';

/** Read a stored value defensively: anything malformed counts as a fresh start. */
export function parseState(raw: unknown): ReviewState {
  const r = (raw ?? {}) as Partial<ReviewState>;
  const downloads = Number.isFinite(r.downloads) && (r.downloads as number) > 0 ? Math.floor(r.downloads as number) : 0;
  return { downloads, asked: r.asked === true };
}

/** One more successful download: the new state, and whether this dialog should carry the request. */
export function afterDownload(state: ReviewState): { state: ReviewState; ask: boolean } {
  const downloads = state.downloads + 1;
  const ask = !state.asked && downloads >= ASK_ON;
  return { state: { downloads, asked: state.asked || ask }, ask };
}
