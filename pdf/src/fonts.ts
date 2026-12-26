// The document's fonts in the PDF: each face the page drew with becomes a Type 0 font
// with Identity-H encoding, whose codes are the glyph ids the shaper gave (ISO 32000-1,
// §9.7). Only the glyphs in use are embedded. A ToUnicode map gives each glyph its text,
// for copying and search. One glyph id has one text per font, so a glyph drawn for two
// texts (a space and a no-break space, a letter in two clusters) goes in a second font
// over the same file, with a map of its own.
import { embeddingOf, mustBeWhole, type Face } from '../../layout/src/index';
import { fontInfo, type FontInfo } from './sfnt';
import type { Subsetter } from './subset';
import { name, num, Ref, Str, type PdfWriter, type Value } from './writer';

interface Variant { ref: Ref; res: string; text: Map<number, string> }
interface Embedded { face: Face; info: FontInfo; glyphs: Set<number>; variants: Variant[]; /** TrueType: codes past the glyph ids, each a glyph with another text. */ more: number[]; codes: Map<string, number>; /** Glyphs drawn as shapes. */ shapes: Map<number, string> }

export class Fonts {
  /** By the file: a face may be there twice, in two sizes (size-adjust). */
  private faces = new Map<Uint8Array, Embedded>();
  private count = 0;

  constructor(private readonly pdf: PdfWriter) {}

  /** The size the glyphs of a face are drawn in at a font size: its size-adjust is in its upem. */
  size(face: Face, size: number): number { return (size * this.info(face).unitsPerEm) / face.upem; }

  /** Metrics of a face, read from its file once. */
  info(face: Face): FontInfo { return this.entry(face).info; }

  private entry(face: Face): Embedded {
    let e = this.faces.get(face.data);
    if (!e) this.faces.set(face.data, (e = { face, info: fontInfo(face.data), glyphs: new Set([0]), variants: [], more: [], codes: new Map(), shapes: new Map() }));
    return e;
  }

  /**
   * A glyph's advance in the PDF's own unit, thousandths of the font size, as written in
   * /W. The content stream places every glyph itself, so this only matters to readers.
   * A glyph with no advance (a point) gets one thousandth: pdf.js starts a new text item
   * when the text moves back after a glyph of no width, and a word that starts, left to
   * right, with a point (a furtive patah) would lose it to an item of its own.
   */
  width(face: Face, glyph: number): number {
    const info = this.info(face);
    return Number(num(((info.advances[glyph] ?? 0) * 1000) / info.unitsPerEm, 3)) || 1;
  }

  /**
   * The font resource to draw `glyph` with when it stands for `text` (empty: no text of
   * its own, as the second glyph of a cluster), and its code there.
   */
  use(face: Face, glyph: number, text: string): { res: string; code: number } {
    const e = this.entry(face);
    e.glyphs.add(glyph);
    if (e.info.outlines === 'truetype') {
      // One font for all of a word, whatever its letters stand for: a reader parts it where the font changes.
      const v = (e.variants[0] ??= { ref: this.pdf.alloc(), res: `F${++this.count}`, text: new Map() }), had = v.text.get(glyph), key = `${glyph} ${text}`;
      if (had === undefined) v.text.set(glyph, text);
      if (had === undefined || had === text) return { res: v.res, code: glyph };
      let code = e.codes.get(key);
      if (code === undefined && e.info.numGlyphs + e.more.length <= 0xffff) { e.codes.set(key, (code = e.info.numGlyphs + e.more.length)); e.more.push(glyph); v.text.set(code, text); }
      if (code !== undefined) return { res: v.res, code };
    }
    for (const v of e.variants) {
      const had = v.text.get(glyph);
      if (had === undefined) { v.text.set(glyph, text); return { res: v.res, code: glyph }; }
      if (had === text) return { res: v.res, code: glyph };
    }
    const v: Variant = { ref: this.pdf.alloc(), res: `F${++this.count}`, text: new Map([[glyph, text]]) };
    e.variants.push(v);
    return { res: v.res, code: glyph };
  }

  /** The letters of this face may stand for more than one text each: a TrueType file, whose codes are ours to give. */
  manyTexts(face: Face): boolean { return this.info(face).outlines === 'truetype'; }

  private readonly drawn: Record<string, Ref> = {};
  /** The resource of a glyph drawn as a shape, in font units, and not as text. Empty: it draws nothing. */
  shape(face: Face, glyph: number): string {
    const e = this.entry(face);
    let res = e.shapes.get(glyph);
    if (res === undefined) {
      const path = shapeOf(face.font.glyphToPath(glyph));
      res = path && `G${Object.keys(this.drawn).length + 1}`;
      if (path) this.drawn[res] = this.pdf.stream({ Type: name('XObject'), Subtype: name('Form'), BBox: path.box, Resources: {} }, `${path.ops} f`);
      e.shapes.set(glyph, res);
    }
    return res;
  }
  shapes(): Record<string, Ref> { return this.drawn; }

  /** Resource name → font object, for the pages' resources. */
  resources(): Record<string, Ref> {
    const out: Record<string, Ref> = {};
    for (const e of this.faces.values()) for (const v of e.variants) out[v.res] = v.ref;
    return out;
  }

  /** Write every font: the file (cut down), its descriptor, the CID font, and a Type 0 font per variant. */
  finish(subset?: Subsetter) {
    for (const e of this.faces.values()) {
      if (!e.variants.length) continue;
      const { info } = e;
      const glyphs = [...e.glyphs].sort((a, b) => a - b);
      // A font whose maker forbids a part of it goes in whole.
      const whole = !subset || mustBeWhole(embeddingOf(e.face.data).fsType), data = whole ? e.face.data : subset(e.face.data, glyphs);
      const k = 1000 / info.unitsPerEm, glyphOf = (c: number) => (c < info.numGlyphs ? c : e.more[c - info.numGlyphs]);
      const fontName = whole && subset ? info.postscriptName : `${subsetTag(glyphs, info.postscriptName)}+${info.postscriptName}`;
      const file = info.outlines === 'cff'
        ? this.pdf.stream({ Subtype: name('OpenType') }, data)
        : this.pdf.stream({ Length1: data.length }, data);
      const descriptor = this.pdf.add({
        Type: name('FontDescriptor'), FontName: name(fontName), Flags: 4,
        FontBBox: info.bbox.map((x) => Math.round(x * k)), ItalicAngle: info.italicAngle,
        Ascent: Math.round(info.ascent * k), Descent: Math.round(info.descent * k), CapHeight: Math.round(info.capHeight * k), StemV: 80,
        [info.outlines === 'cff' ? 'FontFile3' : 'FontFile2']: file,
      });
      const cid = this.pdf.add({
        Type: name('Font'), Subtype: name(info.outlines === 'cff' ? 'CIDFontType0' : 'CIDFontType2'), BaseFont: name(fontName),
        CIDSystemInfo: { Registry: new Str('Adobe'), Ordering: new Str('Identity'), Supplement: 0 },
        FontDescriptor: descriptor, DW: 0, W: widths([...glyphs, ...e.more.map((_g, i) => info.numGlyphs + i)], (c) => this.width(e.face, glyphOf(c))),
        CIDToGIDMap: info.outlines === 'cff' ? undefined : e.more.length ? this.pdf.stream({}, glyphMap(info.numGlyphs, e.more)) : name('Identity'),
      });
      for (const v of e.variants) {
        const toUnicode = this.pdf.stream({}, cmap(v.text));
        this.pdf.add({ Type: name('Font'), Subtype: name('Type0'), BaseFont: name(fontName), Encoding: name('Identity-H'), DescendantFonts: [cid], ToUnicode: toUnicode }, v.ref);
      }
    }
  }
}

/** Code → glyph (§9.7.4.2), two bytes each: the glyph ids themselves, and then what was added. */
function glyphMap(own: number, more: number[]): Uint8Array {
  const out = new Uint8Array(2 * (own + more.length));
  for (let c = 0; c < own + more.length; c++) { const g = c < own ? c : more[c - own]; out[2 * c] = g >> 8; out[2 * c + 1] = g & 255; }
  return out;
}

/** An outline as HarfBuzz tells it (an SVG path) in the operators of a PDF, and its box. */
function shapeOf(svg: string): { ops: string; box: number[] } | '' {
  const ops: string[] = [], xs: number[] = [], ys: number[] = [];
  let x = 0, y = 0;
  for (const [, op, list] of svg.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const v = (list.match(/-?[\d.]+(?:e-?\d+)?/g) ?? []).map(Number);
    for (let i = 0; i < v.length; i += 2) { xs.push(v[i]); ys.push(v[i + 1]); }
    if (op === 'Z') { ops.push('h'); continue; }
    if (op === 'Q') { const [a, b, c, d] = v; ops.push([x + (2 * (a - x)) / 3, y + (2 * (b - y)) / 3, c + (2 * (a - c)) / 3, d + (2 * (b - d)) / 3, c, d].map((n) => num(n, 2)).join(' ') + ' c'); }
    else ops.push(`${v.map((n) => num(n, 2)).join(' ')} ${op === 'M' ? 'm' : op === 'L' ? 'l' : 'c'}`);
    [x, y] = v.slice(-2);
  }
  return ops.length ? { ops: ops.join(' '), box: [Math.floor(Math.min(...xs)), Math.floor(Math.min(...ys)), Math.ceil(Math.max(...xs)), Math.ceil(Math.max(...ys))] } : '';
}

/** /W: runs of consecutive ids, `first [w1 w2 ...]` (§9.7.4.3). */
function widths(glyphs: number[], width: (g: number) => number): Value[] {
  const out: Value[] = [];
  for (let i = 0; i < glyphs.length;) {
    let j = i + 1;
    while (j < glyphs.length && glyphs[j] === glyphs[j - 1] + 1) j++;
    out.push(glyphs[i], glyphs.slice(i, j).map(width));
    i = j;
  }
  return out;
}

/** Six capital letters from the glyph set and the name (§9.6.4), the same for the same subset. */
function subsetTag(glyphs: number[], ps: string): string {
  let h = 2166136261;
  for (const g of glyphs) h = Math.imul(h ^ g, 16777619);
  for (let i = 0; i < ps.length; i++) h = Math.imul(h ^ ps.charCodeAt(i), 16777619);
  let tag = '';
  for (let i = 0; i < 6; i++) { tag += String.fromCharCode(65 + ((h >>> 0) % 26)); h = Math.imul(h, 16777619) ^ i; }
  return tag;
}

const hex4 = (n: number) => n.toString(16).padStart(4, '0').toUpperCase();
const utf16 = (s: string) => { let o = ''; for (let i = 0; i < s.length; i++) o += hex4(s.charCodeAt(i)); return o; };

/** A ToUnicode CMap (Adobe technical note 5411): glyph id → text. */
function cmap(text: Map<number, string>): string {
  const entries = [...text].filter(([, t]) => t !== '').sort((a, b) => a[0] - b[0]);
  let body = '';
  for (let i = 0; i < entries.length; i += 100) {
    const part = entries.slice(i, i + 100);
    body += `${part.length} beginbfchar\n` + part.map(([g, t]) => `<${hex4(g)}> <${utf16(t)}>`).join('\n') + '\nendbfchar\n';
  }
  return '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n'
    + body + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n';
}
