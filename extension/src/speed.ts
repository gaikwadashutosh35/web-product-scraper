// Auto speed (1.10.0): a run starts fast and slows down when the shop pushes back (a page fails); the speed that
// worked is remembered per website (chrome.storage.local "speeds") and the next run there starts from it.

export interface Speed { concurrency: number; delayMs: number }

/** Where a website with no history starts: 5 product pages at a time, a 1-second pause. */
export const FAST: Speed = { concurrency: 5, delayMs: 1000 };

/** After a failure: one page fewer at a time and twice the pause (down to 1 at a time, 8 seconds). */
export const slower = (s: Speed): Speed => ({ concurrency: Math.max(1, s.concurrency - 1), delayMs: Math.min(8000, s.delayMs * 2) });

/** After a run without a failure: one step back towards FAST. */
export const faster = (s: Speed): Speed => ({ concurrency: Math.min(FAST.concurrency, s.concurrency + 1), delayMs: Math.max(FAST.delayMs, Math.round(s.delayMs / 2)) });

/** The remembered speed of a website, or FAST. */
export function speedFor(saved: unknown, host: string): Speed {
  const s = saved && typeof saved === 'object' ? (saved as Record<string, Partial<Speed>>)[host] : undefined;
  return s && Number(s.concurrency) >= 1 && Number(s.delayMs) >= 0 ? { concurrency: Number(s.concurrency), delayMs: Number(s.delayMs) } : FAST;
}
