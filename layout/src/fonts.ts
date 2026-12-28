// Fonts as the engine sees them: an explicit list of faces, each with the unicode-range
// the page's @font-face gives it, picked per character the way a browser picks among
// faces of one family. Measuring and drawing then use the same file for every letter.
import * as hb from 'harfbuzzjs';
import { draws } from './draws';
import { MathFont } from './math';
import { woffToSfnt } from './woff';

export { draws } from './draws';

export interface FaceSource {
  /** Font file bytes: WOFF 1.0 or sfnt. */
  data: ArrayBuffer | Uint8Array;
  /** CSS unicode-range, e.g. "U+0590-05FF,U+FB1D-FB4F". Empty: every character. */
  unicodeRange?: string;
  /** CSS size-adjust, as a number: the size its letters are drawn in, of the font size. */
  sizeAdjust?: number;
  /** For reports only. */
  name: string;
}

export interface Face {
  name: string;
  font: hb.Font;
  /** Units of the font to one of the font size. With a size-adjust it is not the file's own unitsPerEm: the glyphs are that much smaller. */
  upem: number;
  ranges: [number, number][];
  /** Characters the file itself has, to report what no face covers. */
  covers: Set<number>;
  /** The font file as sfnt (WOFF unpacked), for embedding in a PDF. */
  data: Uint8Array;
}

export function parseUnicodeRange(range: string | undefined): [number, number][] {
  if (!range) return [[0, 0x10ffff]];
  return range.split(',').map((part) => {
    const m = part.trim().match(/^U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f]+))?$/);
    if (!m) throw new Error(`bad unicode-range: ${part}`);
    if (m[1].includes('?')) return [parseInt(m[1].replace(/\?/g, '0'), 16), parseInt(m[1].replace(/\?/g, 'F'), 16)];
    const a = parseInt(m[1], 16);
    return [a, m[2] ? parseInt(m[2], 16) : a];
  });
}

/** The files already read: a family made of another's files (document's like.ts) shares their glyphs and what they cover. */
const read = new WeakMap<object, Face>();
export function loadFace(src: FaceSource): Face {
  const own = { name: src.name, ranges: parseUnicodeRange(src.unicodeRange) }, had = read.get(src.data);
  if (had) return { ...had, ...own, upem: had.upem / (src.sizeAdjust ?? 1) };
  const data = woffToSfnt(src.data);
  const blob = new hb.Blob(data);
  const face = new hb.Face(blob);
  const font = new hb.Font(face);
  const file: Face = { ...own, font, upem: face.upem, covers: new Set(face.collectUnicodes()), data };
  read.set(src.data, file);
  return { ...file, upem: face.upem / (src.sizeAdjust ?? 1) };
}

/** The OpenType features of the letters (GSUB) that a file has: `liga`, `onum`, `ss01`. */
const forms = new WeakMap<Uint8Array, ReadonlySet<string>>();
export function formsOf(face: Face): ReadonlySet<string> {
  const had = forms.get(face.data);
  if (had) return had;
  const out = new Set<string>(), v = new DataView(face.data.buffer, face.data.byteOffset, face.data.byteLength), tag = (at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  try {
    const first = tag(0) === 'ttcf' ? v.getUint32(12) : 0;
    for (let i = 0, n = v.getUint16(first + 4); i < n; i++) {
      const at = first + 12 + i * 16;
      if (tag(at) !== 'GSUB') continue;
      const gsub = v.getUint32(at + 8), list = gsub + v.getUint16(gsub + 6);
      for (let k = 0, m = v.getUint16(list); k < m; k++) out.add(tag(list + 2 + k * 6));
    }
  } catch { /* a table that is cut short: what was read of it */ }
  forms.set(face.data, out);
  return out;
}

/**
 * One family made of several faces split by unicode-range (as @fontsource ships
 * Hebrew and Latin apart). As in CSS Fonts 4, a later face wins where ranges overlap.
 */
export class FontStack {
  /**
   * `faces` may hold several families, in font-family order; `family[i]` says which
   * family face i belongs to (all 0 when omitted). The first family that draws a
   * character wins; inside a family, the last face whose range covers it.
   */
  constructor(readonly faces: Face[], readonly family: number[] = faces.map(() => 0), /** Italic text in upright faces: each is drawn slanted, which changes no advance. */ readonly slanted: boolean[] = []) {}

  private memo = new Map<number, number>();

  /** Index of the face that draws this character, or -1. Combining marks follow their base (see runs). */
  faceOf(cp: number): number {
    const hit = this.memo.get(cp);
    if (hit !== undefined) return hit;
    let found = -1;
    const families = this.family.length ? Math.max(...this.family) + 1 : 0;
    for (let g = 0; g < families && found < 0; g++) {
      for (let i = this.faces.length - 1; i >= 0; i--) {
        if (this.family[i] !== g) continue;
        const f = this.faces[i];
        if (f.ranges.some(([a, b]) => cp >= a && cp <= b) && draws(f.covers, cp)) { found = i; break; }
      }
    }
    this.memo.set(cp, found);
    return found;
  }

  /**
   * Split text into runs of one face. A combining mark (nikud, cantillation) stays in
   * its base letter's run, as browsers keep a cluster in one font when that font has
   * the mark.
   */
  runs(text: string): { face: number; start: number; end: number }[] {
    const out: { face: number; start: number; end: number }[] = [];
    let i = 0;
    while (i < text.length) {
      const cp = text.codePointAt(i)!;
      const len = cp > 0xffff ? 2 : 1;
      const last = out[out.length - 1];
      let face: number;
      if (isIgnorable(cp)) {
        // Invisible controls (LRM, ZWJ, soft hyphen...) draw nothing: they join any run,
        // and HarfBuzz gives them no advance even where the font lacks them.
        face = last ? last.face : this.faceOf(nextVisible(text, i + len));
      } else {
        face = this.faceOf(cp);
        if (last && last.face >= 0 && isMark(cp) && this.faces[last.face].covers.has(cp)) face = last.face;
        else if (last && last.face >= 0 && face < 0 && isMark(cp)) {
          // A sign that no face has, of a letter that a face has whole (s and a caron, U+0161): HarfBuzz draws the
          // two as that letter, in the face that has it.
          const from = i - ([...text.slice(last.start, i)].pop()?.length ?? 0), whole = text.slice(from, i + len).normalize('NFC');
          const has = [...whole].length === 1 ? this.faceOf(whole.codePointAt(0)!) : -1;
          if (has >= 0) {
            if (has !== last.face) {
              last.end = from;
              if (last.end === last.start) out.pop();
              if (out[out.length - 1]?.face === has) out[out.length - 1].end = i; else out.push({ face: has, start: from, end: i });
            }
            face = has;
          }
        }
      }
      const now = out[out.length - 1];
      if (now && now.face === face) now.end = i + len;
      else out.push({ face, start: i, end: i + len });
      i += len;
    }
    // A run of invisible controls alone at the start takes the face of what follows.
    for (let k = 0; k + 1 < out.length; k++) {
      if (out[k].face === -1 && [...text.slice(out[k].start, out[k].end)].every((c) => isIgnorable(c.codePointAt(0)!))) out[k].face = out[k + 1].face;
    }
    return out;
  }
}

function nextVisible(text: string, from: number): number {
  for (let i = from; i < text.length; i++) {
    const cp = text.codePointAt(i)!;
    if (!isIgnorable(cp)) return cp;
  }
  return 0x20;
}

/** Unicode general category M*, enough for Hebrew points and accents. */
export const isMark = (cp: number) => /\p{M}/u.test(String.fromCodePoint(cp));

/** Default-ignorable code points that matter in Hebrew text (bidi marks, joiners, soft hyphen). */
export const isIgnorable = (cp: number) =>
  cp === 0xad || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2060 && cp <= 0x2069) || cp === 0xfeff || cp === 0x34f;

export interface FontFile {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  face: Face;
}

/**
 * The fonts a document may use, by family, weight and style, and the stacks made from
 * them for a font-family list. Matching follows CSS Fonts 4 in the simple cases the
 * profile allows: the nearest weight (heavier first above 500), italic falling back to
 * the upright face (the browser then slants it, which changes no advance). Families the
 * library lacks are skipped; `fallback` families are tried after the list.
 */
export class FontLibrary {
  private files: FontFile[] = [];
  private stacks = new Map<string, FontStack>();
  /** Family names a document asked for that the library does not have. */
  unknown = new Set<string>();

  constructor(public fallback: string[] = []) {}

  add(family: string, weight: number, style: 'normal' | 'italic', face: Face) {
    this.files.push({ family: family.toLowerCase(), weight, style, face });
    this.stacks.clear();
    this.mathFont = undefined;
  }

  has(family: string) { return this.files.some((f) => f.family === family.toLowerCase()); }

  private mathFont?: MathFont | null;
  /** The font equations are set in: one with a MATH table, STIX Two Math before any other. Null: none here. */
  math(): MathFont | null {
    if (this.mathFont === undefined) {
      this.mathFont = null;
      const first = (f: FontFile) => (f.family === 'stix two math' ? 0 : /math/.test(f.family) ? 1 : 2);
      for (const f of [...this.files].sort((a, b) => first(a) - first(b))) { this.mathFont = MathFont.of(f.face); if (this.mathFont) break; }
      if (!this.mathFont) this.unknown.add('math');
    }
    return this.mathFont;
  }

  /** What identifies the library for a cache of layout (checkpoints): the fallback families, and family, weight, style, size and units of each file, in order. */
  fingerprint(): string {
    return `fallback:${this.fallback.join(',')};` + this.files.map((f) => `${f.family}|${f.weight}|${f.style}|${f.face.data.length}|${f.face.upem}|${f.face.ranges.map((r) => r.join('-')).join(',')}`).join(';');
  }

  private facesOf(family: string, weight: number, italic: boolean): FontFile[] {
    const all = this.files.filter((f) => f.family === family);
    if (!all.length) return [];
    const byStyle = all.filter((f) => (f.style === 'italic') === italic);
    const pool = byStyle.length ? byStyle : all;
    const weights = [...new Set(pool.map((f) => f.weight))];
    const pick = weights.sort((a, b) => {
      const da = Math.abs(a - weight), db = Math.abs(b - weight);
      return da - db || (weight > 500 ? b - a : a - b);
    })[0];
    return pool.filter((f) => f.weight === pick);
  }

  stack(families: string[], weight: number, italic: boolean): FontStack {
    const key = `${families.join(',')}|${weight}|${italic}`;
    let s = this.stacks.get(key);
    if (s) return s;
    const faces: Face[] = [];
    const group: number[] = [], slanted: boolean[] = [];
    let g = 0;
    for (const fam of [...families, ...this.fallback]) {
      const name = fam.toLowerCase();
      const found = this.facesOf(name, weight, italic);
      if (!found.length) { if (!['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui'].includes(name)) this.unknown.add(fam); continue; }
      if (found.some((f) => faces.includes(f.face))) continue;
      for (const f of found) { faces.push(f.face); group.push(g); slanted.push(italic && f.style !== 'italic'); }
      g++;
    }
    s = new FontStack(faces, group, slanted);
    this.stacks.set(key, s);
    return s;
  }
}
