// The digits a font has for Hebrew text alone (Frank Ruhl Libre's are narrower), as a font of ten letters that draws them
// whatever is around them. For an engine that does not choose them by itself (render's digits.ts).
import * as hb from 'harfbuzzjs';
import { loadFace } from './fonts';

const DIGITS = '0123456789';
export interface HebrewDigits { /** The font: these ten in the place of its plain ones, and no other letter. */ data: Uint8Array; /** The width of all ten, of the font size: for Hebrew, and plain. */ hebrew: number; plain: number }

const made = new WeakMap<object, HebrewDigits | null>();
/** Null when the font has one kind, or no digits. */
export function hebrewDigits(source: ArrayBuffer | Uint8Array): HebrewDigits | null {
  const had = made.get(source);
  if (had !== undefined) return had;
  const face = loadFace({ name: '', data: source }), out = ((): HebrewDigits | null => {
    if (![...DIGITS].every((d) => face.covers.has(d.codePointAt(0)!))) return null;
    const shaped = (script: string, lang?: string) => {
      const b = new hb.Buffer();
      b.addText(DIGITS, 0, DIGITS.length); b.setScript(script); b.setDirection(hb.Direction.LTR);
      if (lang) b.setLanguage(lang);
      hb.shape(face.font, b, [hb.Feature.fromString('-kern')!]);
      return { ids: b.getGlyphInfos().map((g) => g.codepoint), width: b.getGlyphPositions().reduce((n, p) => n + p.xAdvance, 0) / face.upem };
    };
    const he = shaped('Hebr', 'he'), plain = shaped('Zyyy');
    if (he.ids.length !== DIGITS.length || he.ids.every((g, i) => g === plain.ids[i])) return null;
    return { data: withLetters(face.data, he.ids), hebrew: he.width, plain: plain.width };
  })();
  made.set(source, out);
  return out;
}

/** The font with another `cmap`: the ten digits, each to its glyph. */
function withLetters(sfnt: Uint8Array, ids: number[]): Uint8Array {
  const src = new DataView(sfnt.buffer, sfnt.byteOffset, sfnt.byteLength), n = src.getUint16(4), size = 28 + 12 * ids.length, at = (sfnt.length + 3) & ~3;
  const out = new Uint8Array(at + size), v = new DataView(out.buffer);
  out.set(sfnt);
  // One table: Windows, all of Unicode; format 12, a group for each digit.
  [[at + 2, 1], [at + 4, 3], [at + 6, 10], [at + 12, 12]].forEach(([p, x]) => v.setUint16(p, x));
  [[at + 8, 12], [at + 16, size - 12], [at + 24, ids.length]].forEach(([p, x]) => v.setUint32(p, x));
  ids.forEach((g, i) => { const p = at + 28 + 12 * i; v.setUint32(p, 0x30 + i); v.setUint32(p + 4, 0x30 + i); v.setUint32(p + 8, g); });
  let sum = 0;
  for (let p = at; p < at + size; p += 4) sum = (sum + v.getUint32(p)) >>> 0;
  for (let i = 0; i < n; i++) {
    const rec = 12 + 16 * i;
    if (v.getUint32(rec) !== 0x636d6170) continue;
    v.setUint32(rec + 4, sum); v.setUint32(rec + 8, at); v.setUint32(rec + 12, size);
  }
  return out;
}
