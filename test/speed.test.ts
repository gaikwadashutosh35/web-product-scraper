import { describe, expect, it } from 'vitest';
import { FAST, faster, slower, speedFor } from '../extension/src/speed.js';

describe('auto speed per website (1.10.0)', () => {
  it('a website with no history starts fast; a remembered one starts where it worked', () => {
    expect(speedFor(undefined, 'shop.example')).toEqual(FAST);
    expect(speedFor({ 'shop.example': { concurrency: 2, delayMs: 4000 } }, 'shop.example')).toEqual({ concurrency: 2, delayMs: 4000 });
    expect(speedFor({ 'other.example': { concurrency: 2, delayMs: 4000 } }, 'shop.example')).toEqual(FAST);
    expect(speedFor({ 'shop.example': { concurrency: 0, delayMs: -1 } }, 'shop.example')).toEqual(FAST); // a broken entry
  });

  it('slows down on each failure, down to one page at a time and an 8-second pause', () => {
    expect(slower({ concurrency: 5, delayMs: 1000 })).toEqual({ concurrency: 4, delayMs: 2000 });
    let s = FAST;
    for (let i = 0; i < 10; i++) s = slower(s);
    expect(s).toEqual({ concurrency: 1, delayMs: 8000 });
  });

  it('after a clean run, one step back towards fast, never past it', () => {
    expect(faster({ concurrency: 2, delayMs: 4000 })).toEqual({ concurrency: 3, delayMs: 2000 });
    expect(faster(FAST)).toEqual(FAST);
  });
});
