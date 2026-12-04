import { describe, expect, it } from 'vitest';
import { imageKind, withExt } from '../extension/src/exports.js';

const bytes = (...b: Array<number | string>) => new Uint8Array(b.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));

describe('photo files named by what they really are (1.7.0)', () => {
  it('tells the image type from the first bytes, not from the address', () => {
    expect(imageKind(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0))).toBe('jpg');
    expect(imageKind(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe('png');
    expect(imageKind(bytes('GIF89a'))).toBe('gif');
    expect(imageKind(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('webp');
    expect(imageKind(bytes(0, 0, 0, 0x1c, 'ftypavif'))).toBe('avif');
    expect(imageKind(bytes('<html>'))).toBeNull();
    expect(imageKind(bytes(0xff))).toBeNull();
  });

  it('swaps only the last extension of a ZIP path', () => {
    expect(withExt('shop/Blue Mug/Blue Mug-1.jpg', 'webp')).toBe('shop/Blue Mug/Blue Mug-1.webp');
    expect(withExt('shop/A.B/A.B-2.png', 'jpg')).toBe('shop/A.B/A.B-2.jpg');
    expect(withExt('shop/x/x-3', 'jpg')).toBe('shop/x/x-3.jpg');
  });
});
