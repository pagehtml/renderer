// What the PDF needs to know about a font file (OpenType, sfnt): its tables, metrics and
// name. Read directly from the bytes, from the tables the OpenType specification defines.

export interface FontInfo {
  /** `glyf` outlines (TrueType) or `CFF ` (PostScript). */
  outlines: 'truetype' | 'cff';
  postscriptName: string;
  unitsPerEm: number;
  bbox: [number, number, number, number];
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
  /** post: underline position (negative: below the baseline) and thickness, font units. */
  underlinePosition: number;
  underlineThickness: number;
  /** OS/2: strikeout position (above the baseline) and size, font units. */
  strikeoutPosition: number;
  strikeoutSize: number;
  numGlyphs: number;
  /** Advance width of each glyph, font units. */
  advances: Uint16Array;
  /** The font's own glyph for each character it maps (cmap, format 4 or 12). */
  cmap: Map<number, number>;
}

export function tables(data: Uint8Array): Map<string, { offset: number; length: number }> {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = v.getUint16(4);
  const out = new Map<string, { offset: number; length: number }>();
  for (let i = 0; i < n; i++) {
    const at = 12 + i * 16;
    const tag = String.fromCharCode(data[at], data[at + 1], data[at + 2], data[at + 3]);
    out.set(tag, { offset: v.getUint32(at + 8), length: v.getUint32(at + 12) });
  }
  return out;
}

export function fontInfo(data: Uint8Array): FontInfo {
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const t = tables(data);
  const need = (tag: string) => { const x = t.get(tag); if (!x) throw new Error(`font has no ${tag} table`); return x.offset; };
  const head = need('head'), hhea = need('hhea'), maxp = need('maxp'), hmtx = need('hmtx');
  const unitsPerEm = v.getUint16(head + 18);
  const bbox: [number, number, number, number] = [v.getInt16(head + 36), v.getInt16(head + 38), v.getInt16(head + 40), v.getInt16(head + 42)];
  const numGlyphs = v.getUint16(maxp + 4);
  const metrics = v.getUint16(hhea + 34);
  const advances = new Uint16Array(numGlyphs);
  for (let g = 0; g < numGlyphs; g++) advances[g] = v.getUint16(hmtx + 4 * Math.min(g, metrics - 1));
  let ascent = v.getInt16(hhea + 4), descent = v.getInt16(hhea + 6);
  let capHeight = ascent, strikeoutPosition = Math.round(unitsPerEm * 0.25), strikeoutSize = Math.round(unitsPerEm * 0.05);
  const os2 = t.get('OS/2');
  if (os2) {
    const o = os2.offset;
    strikeoutSize = v.getInt16(o + 26);
    strikeoutPosition = v.getInt16(o + 28);
    if (v.getUint16(o) >= 2 && os2.length >= 90) capHeight = v.getInt16(o + 88);
    if (!ascent && !descent) { ascent = v.getInt16(o + 68); descent = v.getInt16(o + 70); }
  }
  let italicAngle = 0, underlinePosition = -Math.round(unitsPerEm * 0.1), underlineThickness = Math.round(unitsPerEm * 0.05);
  const post = t.get('post');
  if (post) {
    italicAngle = v.getInt32(post.offset + 4) / 65536;
    underlinePosition = v.getInt16(post.offset + 8);
    underlineThickness = v.getInt16(post.offset + 10);
  }
  return {
    outlines: t.has('CFF ') ? 'cff' : 'truetype', postscriptName: postscriptName(data, t.get('name')?.offset), unitsPerEm, bbox, ascent, descent, capHeight, italicAngle,
    underlinePosition, underlineThickness, strikeoutPosition, strikeoutSize, numGlyphs, advances, cmap: readCmap(v, t.get('cmap')?.offset),
  };
}

/** The Unicode subtable of `cmap`: format 12 (full repertoire) if there is one, else format 4. */
function readCmap(v: DataView, at: number | undefined): Map<number, number> {
  const out = new Map<number, number>();
  if (at === undefined) return out;
  const n = v.getUint16(at + 2);
  let best = -1, bestFormat = 0;
  for (let i = 0; i < n; i++) {
    const r = at + 4 + i * 8;
    const platform = v.getUint16(r), encoding = v.getUint16(r + 2), off = at + v.getUint32(r + 4);
    const format = v.getUint16(off);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    if ((format === 12 && bestFormat !== 12) || (format === 4 && !bestFormat)) { best = off; bestFormat = format; }
  }
  if (best < 0) return out;
  if (bestFormat === 12) {
    const groups = v.getUint32(best + 12);
    for (let g = 0; g < groups; g++) {
      const p = best + 16 + g * 12;
      const s = v.getUint32(p), e = v.getUint32(p + 4), gid = v.getUint32(p + 8);
      for (let c = s; c <= e && c - s < 0x10000; c++) out.set(c, gid + (c - s));
    }
    return out;
  }
  const segs = v.getUint16(best + 6) / 2;
  const ends = best + 14, starts = ends + segs * 2 + 2, deltas = starts + segs * 2, ranges = deltas + segs * 2;
  for (let s = 0; s < segs; s++) {
    const end = v.getUint16(ends + s * 2), start = v.getUint16(starts + s * 2), delta = v.getInt16(deltas + s * 2), ro = v.getUint16(ranges + s * 2);
    for (let c = start; c <= end && c !== 0xffff; c++) {
      let gid: number;
      if (!ro) gid = (c + delta) & 0xffff;
      else { const g = v.getUint16(ranges + s * 2 + ro + (c - start) * 2); gid = g ? (g + delta) & 0xffff : 0; }
      if (gid) out.set(c, gid);
    }
  }
  return out;
}

/** Name ID 6, from a Windows (UTF-16) or a Mac (Roman) record. */
function postscriptName(data: Uint8Array, at: number | undefined): string {
  if (at === undefined) return 'Font';
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const count = v.getUint16(at + 2), strings = at + v.getUint16(at + 4);
  let mac = '';
  for (let i = 0; i < count; i++) {
    const r = at + 6 + i * 12;
    if (v.getUint16(r + 6) !== 6) continue;
    const platform = v.getUint16(r), len = v.getUint16(r + 8), off = strings + v.getUint16(r + 10);
    if (platform === 3 || platform === 0) {
      let s = '';
      for (let k = 0; k < len; k += 2) s += String.fromCharCode(v.getUint16(off + k));
      return clean(s);
    }
    if (platform === 1) mac = clean(String.fromCharCode(...data.subarray(off, off + len)));
  }
  return mac || 'Font';
}

const clean = (s: string) => s.replace(/[^\x21-\x7e]|[[\](){}<>/%]/g, '') || 'Font';
