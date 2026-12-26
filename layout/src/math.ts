// An equation set in type: MathML Core's rules, with the numbers of a font
// that has a MATH table (OpenType). No browser is asked: what comes out is a drawing of the
// letters' own outlines with a baseline, the same on every screen and in the PDF.
import { isDisplay, styledText, type MathEl } from '../../document/src/math';
import { svgUrl } from '../../document/src/svg';
import * as hb from 'harfbuzzjs';
import type { Face } from './fonts';
import type { Glyph } from './shape';

// ---- The font's MATH table ---------------------------------------------------------------

const NAMES = ('scriptPercent scriptScriptPercent delimitedMinHeight displayOperatorMinHeight mathLeading axisHeight accentBaseHeight flattenedAccentBaseHeight subscriptShiftDown subscriptTopMax subscriptBaselineDropMin superscriptShiftUp superscriptShiftUpCramped superscriptBottomMin superscriptBaselineDropMax '
  + 'subSuperscriptGapMin superscriptBottomMaxWithSubscript spaceAfterScript upperLimitGapMin upperLimitBaselineRiseMin lowerLimitGapMin lowerLimitBaselineDropMin stackTopShiftUp stackTopDisplayShiftUp stackBottomShiftDown stackBottomDisplayShiftDown stackGapMin stackDisplayGapMin '
  + 'stretchStackTopShiftUp stretchStackBottomShiftDown stretchStackGapAboveMin stretchStackGapBelowMin fractionNumeratorShiftUp fractionNumeratorDisplayShiftUp fractionDenominatorShiftDown fractionDenominatorDisplayShiftDown fractionNumeratorGapMin fractionNumDisplayGapMin fractionRuleThickness fractionDenominatorGapMin fractionDenomDisplayGapMin '
  + 'skewedFractionHorizontalGap skewedFractionVerticalGap overbarVerticalGap overbarRuleThickness overbarExtraAscender underbarVerticalGap underbarRuleThickness underbarExtraDescender radicalVerticalGap radicalDisplayVerticalGap radicalRuleThickness radicalExtraAscender radicalKernBeforeDegree radicalKernAfterDegree radicalDegreeRaisePercent').split(' ');
interface Part { glyph: number; start: number; end: number; full: number; extends: boolean }
interface Construction { variants: { glyph: number; size: number }[]; parts: Part[] }

export class MathFont {
  readonly c: Record<string, number> = {};
  private italics = new Map<number, number>();
  private accents = new Map<number, number>();
  private vert = new Map<number, Construction>();
  private horiz = new Map<number, Construction>();
  private overlap = 0;
  private paths = new Map<number, string>();
  private buffer = new hb.Buffer();

  /** Null when the font has no MATH table. */
  static of(face: Face): MathFont | null {
    const d = new DataView(face.data.buffer, face.data.byteOffset, face.data.byteLength);
    for (let i = 0; i < d.getUint16(4); i++) { const at = 12 + 16 * i; if (d.getUint32(at) === 0x4d415448) return new MathFont(face, new DataView(face.data.buffer, face.data.byteOffset + d.getUint32(at + 8), d.getUint32(at + 12))); }
    return null;
  }

  private constructor(readonly face: Face, d: DataView) {
    const u = (at: number) => d.getUint16(at), s = (at: number) => d.getInt16(at), C = u(4), G = u(6), V = u(8);
    NAMES.forEach((n, i) => { this.c[n] = i < 2 ? s(C + 2 * i) : i < 4 ? u(C + 2 * i) : s(C + 8 + 4 * (i - 4)); });
    const cover = (at: number): number[] => {
      const out: number[] = [];
      if (u(at) === 1) for (let i = 0; i < u(at + 2); i++) out.push(u(at + 4 + 2 * i));
      else for (let i = 0; i < u(at + 2); i++) { const r = at + 4 + 6 * i; for (let g = u(r); g <= u(r + 2); g++) out.push(g); }
      return out;
    };
    const values = (off: number, to: Map<number, number>) => { if (off) cover(G + off + u(G + off)).forEach((g, i) => to.set(g, s(G + off + 4 + 4 * i))); };
    values(u(G), this.italics); values(u(G + 2), this.accents);
    this.overlap = u(V);
    const nv = u(V + 6), nh = u(V + 8);
    const read = (off: number, n: number, first: number, to: Map<number, Construction>) => {
      if (!off || !n) return;
      const g = cover(V + off);
      for (let i = 0; i < n; i++) {
        const at = V + u(V + 10 + 2 * (first + i)), a = u(at), one: Construction = { variants: [], parts: [] };
        for (let k = 0; k < u(at + 2); k++) one.variants.push({ glyph: u(at + 4 + 4 * k), size: u(at + 6 + 4 * k) });
        if (a) for (let k = 0; k < u(at + a + 4); k++) { const p = at + a + 6 + 10 * k; one.parts.push({ glyph: u(p), start: u(p + 2), end: u(p + 4), full: u(p + 6), extends: !!(u(p + 8) & 1) }); }
        to.set(g[i], one);
      }
    };
    read(u(V + 2), nv, 0, this.vert); read(u(V + 4), nh, nv, this.horiz);
  }

  italic(g: number) { return this.italics.get(g) ?? 0; }
  /** Where an accent stands over the glyph, or undefined: over its middle. */
  accent(g: number) { return this.accents.get(g); }
  has(text: string) { return [...text].every((c) => this.face.covers.has(c.codePointAt(0)!)); }
  path(g: number) { let p = this.paths.get(g); if (p === undefined) this.paths.set(g, (p = this.face.font.glyphToPath(g))); return p; }
  /** Its ink, font units: left, right, above and below the baseline. */
  ink(g: number) { const e = this.face.font.glyphExtents(g); return e ? { left: e.xBearing, right: e.xBearing + e.width, asc: e.yBearing, desc: -(e.yBearing + e.height) } : { left: 0, right: 0, asc: 0, desc: 0 }; }
  shape(text: string, level: number): { glyph: number; x: number; y: number; advance: number }[] {
    const b = this.buffer;
    b.reset(); b.addText(text); b.setDirection(hb.Direction.LTR); b.setScript('Zmth'); b.setLanguage('en');
    hb.shape(this.face.font, b, level ? [hb.Feature.fromString(`ssty=${Math.min(level, 2)}`)!] : undefined);
    const pos = b.getGlyphPositions();
    return b.getGlyphInfos().map((g, i) => ({ glyph: g.codepoint, x: pos[i].xOffset, y: pos[i].yOffset, advance: pos[i].xAdvance }));
  }
  /** The glyph drawn at least so long, one of its larger ones or put together of parts: what to draw, along the way it grows. */
  grown(g: number, way: 'vert' | 'horiz', want: number): { glyph: number; at: number }[] {
    const c = this[way].get(g);
    if (!c) return [{ glyph: g, at: 0 }];
    const hit = c.variants.find((v) => v.size >= want);
    if (hit) return [{ glyph: hit.glyph, at: 0 }];
    if (!c.parts.length) return [{ glyph: c.variants[c.variants.length - 1]?.glyph ?? g, at: 0 }];
    for (let n = 0; n < 1000; n++) {
      const list = c.parts.flatMap((p) => (p.extends ? Array.from({ length: n }, () => p) : [p]));
      if (list.length < 2) { if (list.length && !c.parts.some((p) => p.extends)) return [{ glyph: list[0].glyph, at: 0 }]; if (!list.length || list[0].full < want) continue; }
      const most = list.slice(1).map((p, i) => Math.max(this.overlap, Math.min(list[i].end, p.start, p.full - 1, list[i].full - 1))), long = list.reduce((a, p) => a + p.full, 0) - this.overlap * most.length;
      if (long < want) continue;
      // As much of the overlap as brings it to the length wanted.
      const spare = most.reduce((a, x) => a + x - this.overlap, 0), k = spare > 0 ? Math.min(1, (long - want) / spare) : 0;
      let at = 0;
      return list.map((p, i) => { if (i) at -= this.overlap + (most[i - 1] - this.overlap) * k; const here = at; at += p.full; return { glyph: p.glyph, at: here }; });
    }
    return [{ glyph: g, at: 0 }];
  }
}

// ---- Operators ---------------------------------------------------------------------------

interface Op { l: number; r: number; stretchy?: boolean; symmetric?: boolean; large?: boolean; limits?: boolean }
const REL = 5 / 18, BIN = 4 / 18, THIN = 3 / 18;
const OPEN = '([{⌈⌊⟨⟦⟪⟮⦃⦅❲', CLOSE = ')]}⌉⌋⟩⟧⟫⟯⦄⦆❳', BARS = '|‖∣∥', SUMS = '∏∐∑⋀⋁⋂⋃⨀⨁⨂⨃⨄⨅⨆⨉', INTS = '∫∬∭∮∯∰∱∲∳⨋⨌';
const BINARY = '+-−±∓×÷*∗∘∙·⋅∩∪∧∨⊕⊖⊗⊘⊙⊎⊓⊔⊞⊟⊠⊡∖⋆⋄†‡△▽⨯⩽';
const inRange = (c: number, ...r: number[]) => { for (let i = 0; i < r.length; i += 2) if (c >= r[i] && c <= r[i + 1]) return true; return false; };
function operator(t: string, form: 'prefix' | 'infix' | 'postfix'): Op {
  const c = t.codePointAt(0) ?? 0;
  if ([...t].length === 1) {
    if (OPEN.includes(t) || CLOSE.includes(t)) return { l: 0, r: 0, stretchy: true, symmetric: true };
    if (BARS.includes(t) && form !== 'infix') return { l: 0, r: 0, stretchy: true, symmetric: true };
    if (SUMS.includes(t)) return { l: THIN, r: THIN, large: true, limits: true, symmetric: true };
    if (INTS.includes(t)) return { l: THIN, r: THIN, large: true, symmetric: true };
    if (t === ',' || t === ';') return { l: 0, r: THIN };
    if (/[\u2061-\u2064!%'′″‴°]/.test(t)) return { l: 0, r: 0 };
    if (t === '/') return { l: 0, r: 0 };
    if (form !== 'infix') { if (/[∂∇√]/.test(t)) return { l: 0, r: form === 'prefix' && t !== '√' ? 0 : 0 }; if (BINARY.includes(t) || /[¬∀∃∄]/.test(t)) return { l: 0, r: 0 }; }
    if (BINARY.includes(t)) return { l: BIN, r: BIN };
    if (inRange(c, 0x2190, 0x21ff, 0x27f0, 0x27ff, 0x2900, 0x297f)) return { l: REL, r: REL, stretchy: true };
    if (inRange(c, 0x23b4, 0x23b5, 0x23dc, 0x23e1)) return { l: 0, r: 0, stretchy: true };
    if (/[ˆ^˜~¯‾_˙¨´`ˇ˘\u0300-\u036f\u20d0-\u20ef]/.test(t)) return { l: 0, r: 0, stretchy: true };
    if (/[…⋯⋮⋱⋰.]/.test(t)) return { l: 0, r: 0 };
  }
  return { l: REL, r: REL };
}

// ---- Setting -----------------------------------------------------------------------------

type Mark = { path: string; k: number; x: number; y: number } | { x: number; y: number; w: number; h: number };
interface Box { w: number; asc: number; desc: number; marks: Mark[]; /** The italic correction of its last glyph, and of one glyph, where an accent stands. */ ic?: number; peak?: number; /** What stands round an operator. */ l?: number; r?: number; one?: boolean }
interface At { size: number; display: boolean; level: number; cramped: boolean }
export interface SetMath { width: number; asc: number; desc: number; svg: string }
export interface MathText { glyphs(text: string, size: number): { glyphs: Glyph[]; faces: Face[]; width: number; asc: number; desc: number } }

const none = (): Box => ({ w: 0, asc: 0, desc: 0, marks: [] });
const shifted = (m: Mark[], dx: number, dy: number): Mark[] => (dx || dy ? m.map((x) => ({ ...x, x: x.x + dx, y: x.y + dy })) : m);
const rtl = (t: string) => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(t);
const stretches = (m: MathEl | undefined): MathEl | undefined => { while (m && /^(mrow|mstyle|mpadded|msub|msup|msubsup|munder|mover|munderover|semantics)$/.test(m.tag) && m.kids.length && (/^m(sub|sup|under|over|subsup|underover)$/.test(m.tag) || m.kids.length === 1)) m = m.kids[0]; return m?.tag === 'mo' ? m : undefined; };

export class MathSetter {
  /** `core`: as MathML Core has it to the letter, to be measured against a browser. */
  constructor(private readonly font: MathFont, private readonly text?: MathText, private readonly core = false) {}

  set(m: MathEl, size: number, color: string): SetMath {
    const display = isDisplay(m);
    const b = this.row(m.kids, { size, display, level: 0, cramped: false });
    // Ink may stand out of the box (an italic's tail): the drawing holds it, with half a px to spare.
    const pad = Math.max(1, size * 0.15), n = (x: number) => String(+x.toFixed(3)), w = b.w + 2 * pad, h = b.asc + b.desc + 2 * pad;
    const marks = b.marks.map((x) => ('path' in x ? (x.path ? `<path transform="matrix(${+x.k.toFixed(6)} 0 0 ${-+x.k.toFixed(6)} ${n(x.x)} ${n(x.y)})" d="${x.path}"/>` : '') : `<rect x="${n(x.x)}" y="${n(x.y)}" width="${n(x.w)}" height="${n(x.h)}"/>`)).join('');
    return { width: b.w, asc: b.asc, desc: b.desc, svg: svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="${n(-pad)} ${n(-b.asc - pad)} ${n(w)} ${n(h)}"><g fill="${color}">${marks}</g></svg>`) };
  }
  /** How far the drawing stands out of the box, each way. */
  static pad(size: number) { return Math.max(1, size * 0.15); }

  private px(at: At) { const c = this.font.c; return at.size * (at.level <= 0 ? 1 : at.level === 1 ? c.scriptPercent / 100 : c.scriptScriptPercent / 100); }
  private k(at: At) { return this.px(at) / this.font.face.upem; }
  private c(name: string, at: At) { return this.font.c[name] * this.k(at); }

  private glyph(g: number, at: At): Box { const k = this.k(at), i = this.font.ink(g); return { w: this.font.face.font.glyphHAdvance(g) * k, asc: i.asc * k, desc: i.desc * k, marks: [{ path: this.font.path(g), k, x: 0, y: 0 }], ic: this.font.italic(g) * k, peak: (this.font.accent(g) ?? NaN) * k, one: true }; }

  private words(t: string, at: At): Box {
    if (!t) return none();
    const k = this.k(at), out = none();
    out.asc = out.desc = -Infinity;
    // What the font of the equations does not have is in the text's own: Hebrew in a fraction.
    const parts = this.font.has(t) || !this.text ? [t] : t.split(/([\u0590-\u05ff\ufb1d-\ufb4f]+(?:[ "'\u05f3\u05f4-]+[\u0590-\u05ff\ufb1d-\ufb4f]+)*)/).filter(Boolean);
    if (parts.length > 1 && rtl(t) && !/\p{L}/u.test(t.replace(/[\u0590-\u08ff]/g, ''))) parts.reverse();
    let last = -1, count = 0;
    for (const p of parts) {
      if (this.font.has(p) || !this.text) for (const g of this.font.shape(p, at.level)) {
        const i = this.font.ink(g.glyph);
        out.marks.push({ path: this.font.path(g.glyph), k, x: out.w + g.x * k, y: -g.y * k });
        out.asc = Math.max(out.asc, (i.asc + g.y) * k); out.desc = Math.max(out.desc, (i.desc - g.y) * k); out.w += g.advance * k; last = g.glyph; count++;
      } else {
        const s = this.text.glyphs(p, this.px(at));
        for (const g of s.glyphs) { const f = s.faces[g.face]; out.marks.push({ path: f.font.glyphToPath(g.glyph), k: this.px(at) / f.upem, x: out.w + g.x, y: -g.y }); }
        out.asc = Math.max(out.asc, s.asc); out.desc = Math.max(out.desc, s.desc); out.w += s.width; last = -1; count += 2;
      }
    }
    if (!Number.isFinite(out.asc)) out.asc = out.desc = 0;
    if (last >= 0) out.ic = this.font.italic(last) * k;
    if (count === 1) { out.one = true; out.peak = (this.font.accent(last) ?? NaN) * k; }
    return out;
  }

  private op(m: MathEl, form: 'prefix' | 'infix' | 'postfix'): Op {
    const a = m.attrs ?? {}, d = operator(m.text ?? '', (a.form as typeof form) ?? form), is = (k: string, v: boolean | undefined) => (a[k] === undefined ? v : a[k] === 'true');
    return { l: this.length(a.lspace) ?? d.l, r: this.length(a.rspace) ?? d.r, stretchy: is('stretchy', d.stretchy), symmetric: is('symmetric', d.symmetric), large: is('largeop', d.large), limits: is('movablelimits', d.limits) };
  }
  /** A length in em. */
  private length(v: string | undefined, at?: At): number | undefined {
    const m = /^\s*(-?[\d.]+)(em|ex|px|pt|cm|mm|in)?\s*$/.exec(v ?? '');
    if (!m) return undefined;
    const px = ({ px: 1, pt: 4 / 3, cm: 96 / 2.54, mm: 96 / 25.4, in: 96 } as Record<string, number>)[m[2]];
    return px ? (+m[1] * px) / (at ? this.px(at) : 16) : +m[1] * (m[2] === 'ex' ? 0.47 : 1);
  }

  private operatorBox(m: MathEl, at: At, form: 'prefix' | 'infix' | 'postfix', stretch?: { asc: number; desc: number }): Box {
    const o = this.op(m, form), t = (m.text ?? '').replace(/-/g, '−'), em = this.px(at);
    let b = this.words(t.replace(/[\u2061-\u2064]/g, ''), at);
    if ([...t].length === 1 && this.font.has(t) && b.marks.length === 1) {
      const g = this.font.shape(t, at.level)[0].glyph, k = this.k(at), axis = this.c('axisHeight', at);
      if (o.stretchy && stretch && stretch.asc + stretch.desc > 0) {
        let { asc, desc } = stretch;
        if (o.symmetric) { const s = Math.max(asc - axis, desc + axis); asc = s + axis; desc = s - axis; }
        const min = this.length(m.attrs?.minsize, at), max = this.length(m.attrs?.maxsize, at), want = Math.min(max === undefined ? Infinity : max * em, Math.max(asc + desc, min === undefined ? 0 : min * em));
        b = this.upright(this.font.grown(g, 'vert', want / k), k, (asc - desc) / 2);
      } else if (o.large && at.display) b = this.upright(this.font.grown(g, 'vert', this.font.c.displayOperatorMinHeight), k, null);
    }
    // In a script there is no space round a sign, unless it is said (TeX, and Word).
    const tight = !this.core && at.level > 0 && !o.large, own = (v: string | undefined, x: number) => (tight && v === undefined ? 0 : x * em);
    return { ...b, l: own(m.attrs?.lspace, o.l), r: own(m.attrs?.rspace, o.r) };
  }
  /** Glyphs put one on the other from the bottom, their middle `mid` over the baseline (null: where the glyph has it). */
  private upright(list: { glyph: number; at: number }[], k: number, mid: number | null): Box {
    const out = none();
    let top = -Infinity, bottom = Infinity;
    for (const p of list) {
      const i = this.font.ink(p.glyph), y = list.length > 1 ? p.at + i.desc : 0;
      top = Math.max(top, y + i.asc); bottom = Math.min(bottom, y - i.desc); out.w = Math.max(out.w, this.font.face.font.glyphHAdvance(p.glyph) * k);
      out.marks.push({ path: this.font.path(p.glyph), k, x: 0, y: -y * k });
    }
    const by = mid === null ? 0 : mid - ((top + bottom) / 2) * k;
    out.marks = shifted(out.marks, 0, -by); out.asc = top * k + by; out.desc = -bottom * k - by; out.ic = list.length === 1 ? this.font.italic(list[0].glyph) * k : 0; out.one = true;
    return out;
  }
  /** A glyph drawn as wide as `want` px: one of its wider ones, or put together. */
  private wide(t: string, want: number, at: At, most = false): Box {
    const k = this.k(at), g = this.font.shape(t, at.level)[0].glyph;
    let list = this.font.grown(g, 'horiz', want / k);
    // An accent is no wider than what it is over.
    if (most) { let best = g; for (let w = this.widthOf(g); w * k <= want;) { const next = this.font.grown(g, 'horiz', w + 1)[0].glyph; best = next !== best && this.widthOf(next) * k <= want ? next : best; if (this.widthOf(next) <= w) break; w = this.widthOf(next); } list = [{ glyph: best, at: 0 }]; }
    const out = none();
    let right = 0;
    out.asc = out.desc = -Infinity;
    for (const p of list) { const i = this.font.ink(p.glyph), x = list.length > 1 ? p.at - i.left : 0; out.asc = Math.max(out.asc, i.asc * k); out.desc = Math.max(out.desc, i.desc * k); right = Math.max(right, list.length > 1 ? x + i.right : this.font.face.font.glyphHAdvance(p.glyph)); out.marks.push({ path: this.font.path(p.glyph), k, x: x * k, y: 0 }); }
    out.w = right * k; if (list.length === 1) { out.one = true; out.peak = (this.font.accent(list[0].glyph) ?? NaN) * k; if (!out.w) { const i = this.font.ink(list[0].glyph); out.marks = shifted(out.marks, -i.left * k, 0); out.w = (i.right - i.left) * k; out.peak = NaN; } }
    return out;
  }
  private widthOf(g: number) { const i = this.font.ink(g); return i.right - i.left; }

  private row(kids: MathEl[], at: At, inner?: { asc: number; desc: number }): Box {
    const shown = kids.filter((k) => !/^(annotation|annotation-xml|mprescripts)$/.test(k.tag)), form = (i: number): 'prefix' | 'infix' | 'postfix' => (shown.length < 2 ? 'infix' : i === 0 ? 'prefix' : i === shown.length - 1 ? 'postfix' : 'infix');
    const grows = shown.map((k, i) => { const o = stretches(k); return !!o && !!this.op(o, form(i)).stretchy && !/[\u2190-\u21ff\u27f0-\u27ff^~¯‾_]/.test(o.text ?? ''); });
    const boxes = shown.map((k, i) => (grows[i] ? null : this.box(k, at, form(i))));
    const tall = { asc: Math.max(inner?.asc ?? 0, ...boxes.map((b) => b?.asc ?? -Infinity)), desc: Math.max(inner?.desc ?? 0, ...boxes.map((b) => b?.desc ?? -Infinity)) };
    const some = boxes.some((b) => b) || inner;
    const out = none();
    if (shown.length) out.asc = out.desc = -Infinity;
    shown.forEach((k, i) => {
      const b = boxes[i] ?? this.box(k, at, form(i), some ? tall : undefined), l = shown.length > 1 ? b.l ?? 0 : 0, r = shown.length > 1 ? b.r ?? 0 : 0;
      out.w += l;
      out.marks.push(...shifted(b.marks, out.w, 0));
      out.w += b.w + r; out.asc = Math.max(out.asc, b.asc); out.desc = Math.max(out.desc, b.desc);
      if (shown.length === 1) { out.ic = b.ic; out.peak = b.peak; out.one = b.one; out.l = b.l; out.r = b.r; }
      else if (i === shown.length - 1) out.ic = b.ic;
    });
    return out;
  }

  private box(m: MathEl, at0: At, form: 'prefix' | 'infix' | 'postfix' = 'infix', stretch?: { asc: number; desc: number }): Box {
    const a = m.attrs ?? {}, at = { ...at0 };
    if (a.displaystyle) at.display = a.displaystyle === 'true';
    if (a.scriptlevel) at.level = /^[+-]/.test(a.scriptlevel) ? Math.max(0, at.level + +a.scriptlevel) : +a.scriptlevel || 0;
    const small: At = { ...at, display: false, level: at.level + 1 }, k = m.kids, empty = el0;
    switch (m.tag) {
      case 'mi': return this.words([...(m.text ?? '')].length === 1 && a.mathvariant !== 'normal' ? styledText(m.text!, 'italic') : m.text ?? '', at);
      case 'mn': case 'mtext': return this.words((m.text ?? '').replace(/\u00a0/g, ' '), at);
      case 'ms': return this.words(`"${m.text ?? ''}"`, at);
      case 'mo': return this.operatorBox(m, at, form, stretch);
      case 'mspace': return { ...none(), w: (this.length(a.width, at) ?? 0) * this.px(at), asc: (this.length(a.height, at) ?? 0) * this.px(at), desc: (this.length(a.depth, at) ?? 0) * this.px(at) };
      case 'mfrac': return this.fraction(k[0] ?? empty, k[1] ?? empty, at, a.linethickness);
      case 'msqrt': return this.root(this.row(k, { ...at, cramped: true }), null, at);
      case 'mroot': return this.root(this.box(k[0] ?? empty, { ...at, cramped: true }), this.box(k[1] ?? empty, { ...at, display: false, level: at.level + 2, cramped: true }), at);
      case 'msub': return this.scripts(this.base(k[0], at, form, stretch), k[0], this.box(k[1] ?? empty, { ...small, cramped: true }), null, at);
      case 'msup': return this.scripts(this.base(k[0], at, form, stretch), k[0], null, this.box(k[1] ?? empty, small), at);
      case 'msubsup': return this.scripts(this.base(k[0], at, form, stretch), k[0], this.box(k[1] ?? empty, { ...small, cramped: true }), this.box(k[2] ?? empty, small), at);
      case 'munder': return this.limits(m, k[0], k[1], undefined, at, form, stretch);
      case 'mover': return this.limits(m, k[0], undefined, k[1], at, form, stretch);
      case 'munderover': return this.limits(m, k[0], k[1], k[2], at, form, stretch);
      case 'mmultiscripts': {
        const cut = k.findIndex((x) => x.tag === 'mprescripts'), post = k.slice(1, cut < 0 ? undefined : cut), pre = cut < 0 ? [] : k.slice(cut + 1), some = (x: MathEl | undefined) => x && !(x.tag === 'mrow' && !x.kids.length) && x.tag !== 'none' ? x : undefined;
        const base = this.base(k[0], at, form, stretch), two = (p: MathEl[]) => [some(p[0]) && this.box(p[0], { ...small, cramped: true }), some(p[1]) && this.box(p[1], small)].map((x) => x || null);
        const [ps, pu] = two(post), [bs, bu] = two(pre), all = this.scripts(base, k[0], ps, pu, at);
        if (!bs && !bu) return all;
        const before = this.scripts({ ...base, marks: [], w: 0, ic: 0 }, undefined, bs, bu, at), w = Math.max(bs?.w ?? 0, bu?.w ?? 0);
        return { ...all, w: all.w + w, asc: Math.max(all.asc, before.asc), desc: Math.max(all.desc, before.desc), marks: [...before.marks, ...shifted(all.marks, w, 0)] };
      }
      case 'mtable': return this.table(m, at);
      case 'mphantom': return { ...this.row(k, at), marks: [] };
      case 'mpadded': {
        const b = this.row(k, at), v = (n: string, own: number) => { const x = this.length(a[n], at); return x === undefined ? own : x * this.px(at); };
        return { ...b, w: v('width', b.w), asc: v('height', b.asc), desc: v('depth', b.desc), marks: shifted(b.marks, 0, -v('voffset', 0)) };
      }
      case 'menclose': {
        const b = this.row(k, at), t = this.c('overbarRuleThickness', at), g = this.px(at) * 0.2, how = a.notation ?? 'box', w = b.w + 2 * (g + t), top = b.asc + g + t, bottom = b.desc + g + t, marks = shifted(b.marks, g + t, 0);
        if (/box|top/.test(how)) marks.push({ x: 0, y: -top, w, h: t });
        if (/box|bottom/.test(how)) marks.push({ x: 0, y: bottom - t, w, h: t });
        if (/box|left/.test(how)) marks.push({ x: 0, y: -top, w: t, h: top + bottom });
        if (/box|right/.test(how)) marks.push({ x: w - t, y: -top, w: t, h: top + bottom });
        if (/horizontalstrike/.test(how)) marks.push({ x: 0, y: (bottom - top) / 2, w, h: t });
        return { w, asc: top, desc: bottom, marks };
      }
      case 'semantics': return this.box(k[0] ?? empty, at, form, stretch);
      default: {
        const o = stretches(m);
        return k.length === 1 ? this.box(k[0], at, o ? form : 'infix', stretch) : this.row(k, at);
      }
    }
  }
  private base(m: MathEl | undefined, at: At, form: 'prefix' | 'infix' | 'postfix', stretch?: { asc: number; desc: number }): Box { return m ? this.box(m, at, form, stretch) : none(); }

  private fraction(n: MathEl, d: MathEl, at: At, line: string | undefined): Box {
    const down: At = at.display ? { ...at, display: false } : { ...at, level: at.level + 1 }, a = this.box(n, down), b = this.box(d, { ...down, cramped: true });
    const own = this.c('fractionRuleThickness', at), t = line === undefined || line === 'medium' ? own : line === 'thin' ? own / 2 : line === 'thick' ? own * 2 : (this.length(line, at) ?? +line) * (/[a-z]/.test(line) ? this.px(at) : own), axis = this.c('axisHeight', at), D = at.display;
    let up: number, dn: number;
    if (t > 0) {
      up = Math.max(this.c(D ? 'fractionNumeratorDisplayShiftUp' : 'fractionNumeratorShiftUp', at), axis + t / 2 + this.c(D ? 'fractionNumDisplayGapMin' : 'fractionNumeratorGapMin', at) + a.desc);
      dn = Math.max(this.c(D ? 'fractionDenominatorDisplayShiftDown' : 'fractionDenominatorShiftDown', at), -axis + t / 2 + this.c(D ? 'fractionDenomDisplayGapMin' : 'fractionDenominatorGapMin', at) + b.asc);
    } else {
      up = this.c(D ? 'stackTopDisplayShiftUp' : 'stackTopShiftUp', at); dn = this.c(D ? 'stackBottomDisplayShiftDown' : 'stackBottomShiftDown', at);
      const gap = this.c(D ? 'stackDisplayGapMin' : 'stackGapMin', at) - (up - a.desc + dn - b.asc);
      if (gap > 0) { up += gap / 2; dn += gap / 2; }
    }
    const side = this.core ? 0 : this.px(at) * 0.08, w = Math.max(a.w, b.w), marks = [...shifted(a.marks, side + (w - a.w) / 2, -up), ...shifted(b.marks, side + (w - b.w) / 2, dn)];
    if (t > 0) marks.push({ x: side, y: -axis - t / 2, w, h: t });
    return { w: w + 2 * side, asc: Math.max(up + a.asc, axis + t / 2), desc: Math.max(dn + b.desc, -axis + t / 2), marks };
  }

  private root(b: Box, deg: Box | null, at: At): Box {
    const t = this.c('radicalRuleThickness', at), gap = this.c(at.display ? 'radicalDisplayVerticalGap' : 'radicalVerticalGap', at), k = this.k(at), g = this.font.shape('√', 0)[0].glyph;
    const want = b.asc + b.desc + gap + t, sign = this.upright(this.font.grown(g, 'vert', want / k), k, 0), tall = sign.asc + sign.desc, spare = Math.max(0, tall - want) / 2, top = b.asc + gap + spare + t;
    let x = 0;
    const marks: Mark[] = [];
    let asc = top + this.c('radicalExtraAscender', at);
    if (deg) {
      const before = this.c('radicalKernBeforeDegree', at), after = this.c('radicalKernAfterDegree', at), raise = (this.font.c.radicalDegreeRaisePercent / 100) * tall - (tall - top);
      marks.push(...shifted(deg.marks, Math.max(0, before), -raise - deg.desc)); asc = Math.max(asc, raise + deg.asc + deg.desc);
      x = Math.max(0, before) + deg.w + after; if (x < 0) x = 0;
    }
    marks.push(...shifted(sign.marks, x, sign.asc - top));
    x += sign.w;
    marks.push({ x, y: -top, w: b.w, h: t }, ...shifted(b.marks, x, 0));
    return { w: x + b.w, asc, desc: Math.max(b.desc, tall - top), marks };
  }

  private scripts(base: Box, m: MathEl | undefined, sub: Box | null, sup: Box | null, at: At): Box {
    const large = !!m && stretches(m) !== undefined && !!this.op(stretches(m)!, 'prefix').large, ic = base.ic ?? 0;
    let up = 0, dn = 0;
    if (sub) dn = Math.max(this.c('subscriptShiftDown', at), base.desc + this.c('subscriptBaselineDropMin', at), sub.asc - this.c('subscriptTopMax', at));
    if (sup) up = Math.max(this.c(at.cramped ? 'superscriptShiftUpCramped' : 'superscriptShiftUp', at), base.asc - this.c('superscriptBaselineDropMax', at), sup.desc + this.c('superscriptBottomMin', at));
    if (sub && sup) {
      const short = this.c('subSuperscriptGapMin', at) - (up - sup.desc + dn - sub.asc);
      if (short > 0) { const lift = Math.min(short, Math.max(0, this.c('superscriptBottomMaxWithSubscript', at) - (up - sup.desc))); up += lift; dn += short - lift; }
    }
    // A letter that leans gives its superscript room; under a large operator the subscript goes in.
    const xs = base.w - (large ? ic : 0), xu = base.w + (large || this.core ? 0 : ic), w = Math.max(sub ? xs + sub.w : 0, sup ? xu + sup.w : 0, base.w) + this.c('spaceAfterScript', at);
    return { w, asc: Math.max(base.asc, sup ? up + sup.asc : -Infinity, sub ? sub.asc - dn : -Infinity), desc: Math.max(base.desc, sub ? dn + sub.desc : -Infinity, sup ? sup.desc - up : -Infinity), marks: [...base.marks, ...(sub ? shifted(sub.marks, xs, dn) : []), ...(sup ? shifted(sup.marks, xu, -up) : [])], ...(base.l !== undefined ? { l: base.l, r: base.r } : {}) };
  }

  private limits(m: MathEl, b: MathEl | undefined, under: MathEl | undefined, over: MathEl | undefined, at: At, form: 'prefix' | 'infix' | 'postfix', stretch?: { asc: number; desc: number }): Box {
    const core = stretches(b), small: At = { ...at, display: false, level: at.level + 1 }, accent = m.attrs?.accent === 'true', accentUnder = m.attrs?.accentunder === 'true';
    const base = this.base(b, accent ? { ...at, cramped: true } : at, form, stretch), o = core && this.op(core, form);
    if (o?.limits && !at.display) return this.scripts(base, b, under ? this.box(under, { ...small, cramped: true }) : null, over ? this.box(over, small) : null, at);
    const RULE = /^[¯‾_\u0304\u0305\u0331\u0332]$/, arrow = /^[\u2190-\u21ff\u23b4\u23b5\u23dc-\u23e1\u27f0-\u27ff]$/;
    /** What stands over or under: a line, a brace that grows, an accent, or words of its own. */
    const part = (x: MathEl, acc: boolean, level: At): { b: Box; rule?: boolean; grown?: boolean } => {
      const t = x.tag === 'mo' ? x.text ?? '' : '';
      if (RULE.test(t)) return { b: { ...none(), w: base.w, asc: this.c('overbarRuleThickness', at), desc: 0, marks: [{ x: 0, y: -this.c('overbarRuleThickness', at), w: base.w, h: this.c('overbarRuleThickness', at) }] }, rule: true };
      if (arrow.test(t) && this.font.has(t) && this.op(x, 'infix').stretchy) return { b: this.wide(t, base.w, acc ? at : level), grown: true };
      if (acc && [...t].length === 1 && this.font.has(t)) return { b: this.wide(ACCENTS[t] && this.font.has(ACCENTS[t]) ? ACCENTS[t] : t, base.one ? 0 : base.w, at, true) };
      return { b: this.box(x, acc ? at : level) };
    };
    const slant = o?.large ? (base.ic ?? 0) / 2 : 0, U = under && part(under, accentUnder, { ...small, cramped: true }), O = over && part(over, accent, small);
    let w = base.w, left = 0, asc = base.asc, desc = base.desc;
    const marks: { m: Mark[]; x: number; y: number }[] = [{ m: base.marks, x: 0, y: 0 }], put = (x: Box, dx: number, y: number) => { marks.push({ m: x.marks, x: dx, y }); left = Math.min(left, dx); w = Math.max(w, dx + x.w); };
    if (O) {
      const mid = base.w / 2 + slant;
      if (O.rule || (O.grown && accent)) { const y = base.asc + this.c('overbarVerticalGap', at) + O.b.desc; put(O.b, (base.w - O.b.w) / 2, -y); asc = y + O.b.asc + (O.rule ? this.c('overbarExtraAscender', at) : 0); }
      else if (accent) { const d = Math.min(base.asc, this.c('accentBaseHeight', at)), y = base.asc - d, peak = base.one && Number.isFinite(base.peak) ? base.peak! : base.w / 2 + (base.one ? (base.ic ?? 0) / 2 : 0), own = Number.isFinite(O.b.peak) ? O.b.peak! : O.b.w / 2; marks.push({ m: O.b.marks, x: peak - own, y: -y }); asc = Math.max(asc, y + O.b.asc); }
      else { const y = o?.large || !O.grown ? Math.max(base.asc + this.c('upperLimitGapMin', at) + O.b.desc, base.asc + this.c('upperLimitBaselineRiseMin', at)) : Math.max(base.asc + this.c('stretchStackGapBelowMin', at) + O.b.desc, this.c('stretchStackTopShiftUp', at)); put(O.b, mid - O.b.w / 2, -y); asc = y + O.b.asc; }
    }
    if (U) {
      const mid = base.w / 2 - slant;
      if (U.rule) { const y = base.desc + this.c('underbarVerticalGap', at) + U.b.asc; put(U.b, 0, y); desc = y + this.c('underbarExtraDescender', at); }
      else if (accentUnder || U.grown) { const y = base.desc + this.c('underbarVerticalGap', at) + U.b.asc; put(U.b, mid - U.b.w / 2, y); desc = y + U.b.desc; }
      else { const y = Math.max(base.desc + this.c('lowerLimitGapMin', at) + U.b.asc, base.desc + this.c('lowerLimitBaselineDropMin', at)); put(U.b, mid - U.b.w / 2, y); desc = y + U.b.desc; }
    }
    return { w: w - left, asc, desc, marks: marks.flatMap((x) => shifted(x.m, x.x - left, x.y)), ...(base.l !== undefined ? { l: base.l, r: base.r } : {}), ...(accent && base.one ? { one: true, peak: base.peak, ic: base.ic } : {}) };
  }

  private table(m: MathEl, at: At): Box {
    const inner: At = m.attrs?.displaystyle === 'true' ? { ...at, display: true } : { ...at, display: false }, em = this.px(at), px = 0.4 * em, py = 0.5 * em * 0.47, aligns = (m.attrs?.columnalign ?? '').split(/\s+/).filter(Boolean);
    const rows = m.kids.filter((r) => r.tag === 'mtr').map((r) => r.kids.filter((c) => c.tag === 'mtd').map((c) => ({ b: this.row(c.kids, inner), align: c.attrs?.columnalign })));
    const n = Math.max(0, ...rows.map((r) => r.length)), wide = Array.from({ length: n }, (_, i) => Math.max(0, ...rows.map((r) => r[i]?.b.w ?? 0)));
    // Columns that meet, right and then left, are the two sides of an equals sign: no space between them.
    const gap = Array.from({ length: n }, (_, i) => (i && aligns[(i - 1) % aligns.length] === 'right' && aligns[i % aligns.length] === 'left' ? 0 : i ? 2 * px : 0)), out = none();
    let y = 0;
    const lines = rows.map((r) => { const asc = Math.max(0.5 * em, ...r.map((c) => c.b.asc)) + py, desc = Math.max(0.2 * em, ...r.map((c) => c.b.desc)) + py, at2 = y + asc; y = at2 + desc; return at2; });
    const lift = y / 2 + this.c('axisHeight', at);
    rows.forEach((r, i) => { let x = px; r.forEach((c, j) => { x += gap[j]; const al = c.align ?? aligns[Math.min(j, aligns.length - 1)] ?? 'center'; out.marks.push(...shifted(c.b.marks, x + (al === 'left' ? 0 : al === 'right' ? wide[j] - c.b.w : (wide[j] - c.b.w) / 2), lines[i] - lift)); x += wide[j]; }); });
    out.w = wide.reduce((a, x) => a + x, 0) + gap.reduce((a, x) => a + x, 0) + 2 * px; out.asc = lift; out.desc = y - lift;
    return out;
  }
}
const el0: MathEl = { tag: 'mrow', kids: [] };
/** Accents as the font has them to be put over a letter. */
const ACCENTS: Record<string, string> = { '^': '\u0302', ˆ: '\u0302', '~': '\u0303', '˜': '\u0303', '˙': '\u0307', '.': '\u0307', '¨': '\u0308', '´': '\u0301', '`': '\u0300', ˇ: '\u030c', '˘': '\u0306', '→': '\u20d7' };
