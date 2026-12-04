export interface SrcsetCandidate {
  url: string;
  width: number | null;
  density: number | null;
}

/**
 * Parse an HTML `srcset` attribute following the WHATWG algorithm closely enough for
 * real-world CDNs (URLs may contain commas, descriptors are `123w` or `2x`).
 */
export function parseSrcset(value: string | null | undefined): SrcsetCandidate[] {
  if (!value) return [];
  const out: SrcsetCandidate[] = [];
  let i = 0;
  const s = value;
  const n = s.length;
  while (i < n) {
    while (i < n && /[\s,]/.test(s[i]!)) i++;
    if (i >= n) break;
    let start = i;
    while (i < n && !/\s/.test(s[i]!)) i++;
    let url = s.slice(start, i);
    let hasDescriptor = true;
    if (url.endsWith(',')) {
      url = url.replace(/,+$/, '');
      hasDescriptor = false;
    }
    let width: number | null = null;
    let density: number | null = null;
    if (hasDescriptor) {
      while (i < n && /\s/.test(s[i]!)) i++;
      start = i;
      while (i < n && s[i] !== ',') i++;
      const descriptors = s.slice(start, i).trim().split(/\s+/).filter(Boolean);
      for (const d of descriptors) {
        const m = /^(\d+(?:\.\d+)?)([wx])$/i.exec(d);
        if (!m) continue;
        if (m[2]!.toLowerCase() === 'w') width = Math.round(Number(m[1]));
        else density = Number(m[1]);
      }
      i++; // skip comma
    }
    if (url) out.push({ url, width, density });
  }
  return out;
}

/** Highest-resolution candidate: largest width, then largest density, then last listed. */
export function pickLargest(candidates: SrcsetCandidate[]): SrcsetCandidate | null {
  if (candidates.length === 0) return null;
  return candidates.reduce((best, c) => {
    const bw = best.width ?? -1;
    const cw = c.width ?? -1;
    if (cw !== bw) return cw > bw ? c : best;
    const bd = best.density ?? -1;
    const cd = c.density ?? -1;
    return cd >= bd ? c : best;
  });
}
