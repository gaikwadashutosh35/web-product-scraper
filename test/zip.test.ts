import { describe, expect, it } from 'vitest';
import { dosDateTime, xlsx, zipStored } from '../extension/src/xlsx.js';

/** Read the time/date fields of every local header and central-directory entry in a stored zip. */
function stamps(zip: Uint8Array): Array<{ where: string; time: number; date: number }> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const out: Array<{ where: string; time: number; date: number }> = [];
  for (let i = 0; i + 4 <= zip.length; i++) {
    const sig = v.getUint32(i, true);
    if (sig === 0x04034b50) out.push({ where: 'local', time: v.getUint16(i + 10, true), date: v.getUint16(i + 12, true) });
    if (sig === 0x02014b50) out.push({ where: 'central', time: v.getUint16(i + 12, true), date: v.getUint16(i + 14, true) });
  }
  return out;
}
const dosToDate = (time: number, date: number) =>
  new Date(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);

describe('zip entry dates (1.2.2)', () => {
  it('writes the download time into every header, so Windows no longer shows 30-12-1899', () => {
    const when = new Date(2026, 8, 25, 14, 37, 58);
    const enc = new TextEncoder();
    const zip = zipStored([
      { name: 'Black Round Pendant/Black Round Pendant-1.jpg', data: enc.encode('photo') },
      { name: 'products.csv', data: enc.encode('code,name\n') },
    ], when);
    const s = stamps(zip);
    expect(s.filter((x) => x.where === 'local')).toHaveLength(2);
    expect(s.filter((x) => x.where === 'central')).toHaveLength(2);
    for (const x of s) {
      expect(x.date).not.toBe(0x21); // the old placeholder: 1 Jan 1980
      expect(dosToDate(x.time, x.date)).toEqual(when);
    }
  });

  it('encodes MS-DOS time in 2-second steps and clamps years to the format\'s range', () => {
    expect(dosDateTime(new Date(2026, 8, 25, 14, 37, 59))).toEqual({ time: (14 << 11) | (37 << 5) | 29, date: (46 << 9) | (9 << 5) | 25 });
    expect(dosDateTime(new Date(1975, 0, 1)).date >> 9).toBe(0);
    expect(dosDateTime(new Date(2200, 0, 1)).date >> 9).toBe(127);
  });

  it('dates the parts of the Excel file too, by default with the current time', () => {
    const before = Date.now();
    const s = stamps(xlsx('Products', ['name'], [['Ring']]));
    expect(s.length).toBe(10); // 5 parts, each with a local and a central header
    for (const x of s) expect(Math.abs(dosToDate(x.time, x.date).getTime() - before)).toBeLessThan(5_000);
  });
});
