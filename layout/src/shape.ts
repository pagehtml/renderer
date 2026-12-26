// Text measurement with HarfBuzz, cached per word and style. A book repeats the same
// words thousands of times, so each (style, word) is shaped once.
//
// Script, as browsers resolve it (UAX #24 and Chrome's ScriptRunIterator): characters of
// no script of their own (digits, punctuation, spaces) take the script of the text before
// them in the paragraph, or after them at its start. This matters: a font may draw digits
// differently in Hebrew (Frank Ruhl Libre's `locl` gives narrower digits for Hebrew), and
// a browser shapes "בשנת 1981" with those. So a word that starts with such characters is
// measured with its context script, which is part of the cache key.
import type { ImageBox } from '../../document/src/image';
import * as hb from 'harfbuzzjs';
import { drawnText, SMALL_CAPS, type DrawnText } from '../../document/src/letters';
import type { FontStack } from './fonts';

export interface TextStyle {
  /** Cache key: two styles with the same key must measure the same. */
  key: string;
  /** Font size in CSS px. */
  size: number;
  stack: FontStack;
  /** BCP 47, passed to HarfBuzz for runs in this language's script (language-specific forms). */
  lang?: string;
  /** False: shape without the font's kerning (`font-kerning: none`). Missing: with it. */
  kern?: boolean;
  /** `letter-spacing` in px, after every grapheme cluster that draws something. Missing: none. */
  spacing?: number;
  /** Drawn in capitals: all of it, or the lower-case letters at SMALL_CAPS of the size. */
  caps?: 'upper' | 'small';
  /** What is asked of the font past its own ways, as OpenType features: `-liga`, `+onum`. */
  features?: readonly string[];
  /** The width of a glyph as a share of its own (`--pagehtml-letter-width`); missing: 1. The space of `spacing` is not a part of it. */
  stretch?: number;
  /** An image: its one character, U+FFFC, is as wide as the image, and has no glyph. */
  image?: { width: number; height: number; /** With a border or margins, the image in its box; and one that floats, whose place in the line takes nothing. */ box?: ImageBox; float?: true; /** An equation: its drawing, how far under the baseline it goes, and how far the drawing stands out of it. */ src?: string; depth?: number; pad?: number };
}

/** A grapheme cluster of a word, in logical order, with its advance in px. */
export interface Cluster {
  /** UTF-16 offset in the word where the cluster starts. */
  offset: number;
  advance: number;
}

/** A shaped glyph: its face in the style's stack, its id, and where it sits (px, y up). */
export interface Glyph { face: number; glyph: number; cluster: number; x: number; y: number; advance: number; /** The shaping run it comes from, in logical order. */ run: number; /** A small capital: its size against the style's. */ small?: number }

/** ISO 15924, as HarfBuzz takes it. */
export type Script = 'Hebr' | 'Latn' | 'Arab' | 'Grek' | 'Cyrl' | (typeof SCRIPTS)[number][2];

/**
 * Scripts past the five looked up first, by block (Unicode Scripts.txt), in order. Characters of
 * no script of their own inside a block (the danda, the baht sign, the kana middle dot and long
 * sound mark) are left out.
 */
const SCRIPTS = [
  [0x531, 0x58f, 'Armn'], [0x700, 0x74f, 'Syrc'], [0x780, 0x7bf, 'Thaa'],
  [0x900, 0x963, 'Deva'], [0x966, 0x97f, 'Deva'], [0x980, 0x9ff, 'Beng'], [0xa00, 0xa7f, 'Guru'], [0xa80, 0xaff, 'Gujr'],
  [0xb00, 0xb7f, 'Orya'], [0xb80, 0xbff, 'Taml'], [0xc00, 0xc7f, 'Telu'], [0xc80, 0xcff, 'Knda'], [0xd00, 0xd7f, 'Mlym'], [0xd80, 0xdff, 'Sinh'],
  [0xe01, 0xe3a, 'Thai'], [0xe40, 0xe7f, 'Thai'], [0xe80, 0xeff, 'Laoo'], [0xf00, 0xfd4, 'Tibt'], [0x1000, 0x109f, 'Mymr'],
  [0x10a0, 0x10fa, 'Geor'], [0x10fc, 0x10ff, 'Geor'], [0x1100, 0x11ff, 'Hang'], [0x1200, 0x139f, 'Ethi'], [0x1780, 0x17ff, 'Khmr'],
  [0x2e80, 0x2fd5, 'Hani'], [0x3005, 0x3005, 'Hani'], [0x3007, 0x3007, 'Hani'], [0x3021, 0x3029, 'Hani'], [0x3041, 0x3096, 'Hira'], [0x309d, 0x309f, 'Hira'],
  [0x30a1, 0x30fa, 'Kana'], [0x30fd, 0x30ff, 'Kana'], [0x3131, 0x318e, 'Hang'], [0x31f0, 0x31ff, 'Kana'],
  [0x3400, 0x4dbf, 'Hani'], [0x4e00, 0x9fff, 'Hani'], [0xac00, 0xd7fb, 'Hang'], [0xf900, 0xfad9, 'Hani'],
] as const;

/** The script of a character that has one of its own, or null (Common, Inherited). */
export function scriptOf(cp: number): Script | null {
  if ((cp >= 0x5d0 && cp <= 0x5f4) || cp === 0x5be || cp === 0x5c0 || cp === 0x5c3 || cp === 0x5c6 || (cp >= 0xfb1d && cp <= 0xfb4f)) return 'Hebr';
  if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a) || (cp >= 0xc0 && cp <= 0x24f && cp !== 0xd7 && cp !== 0xf7) || (cp >= 0x1e00 && cp <= 0x1eff)) return 'Latn';
  // The Arabic comma is of no script (Unicode's Common), as other separators of numbers.
  if ((cp >= 0x600 && cp <= 0x6ff && cp !== 0x60c && !(cp >= 0x660 && cp <= 0x66c) && !(cp >= 0x6f0 && cp <= 0x6f9)) || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff)) return 'Arab';
  if (cp >= 0x370 && cp <= 0x3ff) return 'Grek';
  if (cp >= 0x400 && cp <= 0x4ff) return 'Cyrl';
  if (cp < 0x531) return null;
  for (const [from, to, script] of SCRIPTS) if (cp <= to) return cp >= from ? script : null;
  return null;
}

const featureSets: (hb.Feature[] | undefined)[] = [];
/** HarfBuzz features for a style: kerning off when the style says so, and no ligatures between spaced letters (CSS Text 3, §8.2). */
const features = (style: TextStyle, script: Script | null) => {
  const k = (style.kern === false ? 1 : 0) + (style.spacing && !(script && JOINED.has(script)) ? 2 : 0);
  if (style.features) return asked(style.features, k);
  return k ? (featureSets[k] ??= [...(k & 1 ? ['-kern'] : []), ...(k & 2 ? ['-liga', '-clig'] : [])].map((f) => hb.Feature.fromString(f)!)) : undefined;
};

const askedSets = new Map<string, hb.Feature[]>();
function asked(tags: readonly string[], k: number): hb.Feature[] {
  const id = `${k}${tags.join()}`;
  let hit = askedSets.get(id);
  // Between spaced letters none of the ligatures asked for is made either (CSS Text 3, §8.2). Of two that say one feature the last holds.
  if (!hit) askedSets.set(id, (hit = [...tags, ...(k & 1 ? ['-kern'] : []), ...(k & 2 ? ['-liga', '-clig', '-dlig', '-hlig'] : [])].map((f) => hb.Feature.fromString(f)!)));
  return hit;
}

/** Invisible characters and marks alone draw no letter: browsers put no letter-spacing after them. */
const SPACED = /[^\p{M}\p{Cf}\u00ad\u034f\u200b]/u;

/** Scripts whose letters join: a space between them would cut the word (CSS Text 3, §8.2). */
const JOINED = new Set<Script>(['Arab', 'Syrc']);
/**
 * Whether the character at `i` goes with letters that join: such a letter, or a sign or a digit
 * (not a space) in a word of them, or in one with no letter after them. `letter-spacing` adds nothing there.
 */
export function isJoined(text: string, i: number, context: Script | null = null): boolean {
  const own = scriptOf(text.charCodeAt(i));
  if (own) return JOINED.has(own);
  if (text[i] === ' ' || text[i] === '\u00a0') return false;
  const over = (from: number, step: number): Script | null => { for (let k = from; k >= 0 && k < text.length && text[k] !== ' ' && text[k] !== '\u00a0'; k += step) { const s = scriptOf(text.charCodeAt(k)); if (s) return s; } return null; };
  const s = over(i - 1, -1) ?? over(i + 1, 1) ?? context;
  return !!s && JOINED.has(s);
}
const takesSpace = (g: { segment: string; index: number }, text: string, context: Script | null) => SPACED.test(g.segment) && !isJoined(text, g.index, context);

export const RTL_SCRIPTS = new Set<Script>(['Hebr', 'Arab', 'Syrc', 'Thaa']);

/** A number as bidi sees it: digits, with separators only between digits (1,000 · 3.5 · 12:30, and the Arabic ٣٫٥ and ١،٢). */
const NUMBER = /[0-9\u0660-\u0669\u06f0-\u06f9]+(?:[.,:/\u060c\u066b\u066c][0-9\u0660-\u0669\u06f0-\u06f9]+)*[%\u066a]?/g;

/** The script a word at `at` inherits: the last script before it in the text, else the first after. */
export function contextScript(text: string, at: number): Script | null {
  for (let i = at - 1; i >= 0; i--) {
    const s = scriptOf(text.charCodeAt(i));
    if (s) return s;
  }
  for (let i = at; i < text.length; i++) {
    const s = scriptOf(text.charCodeAt(i));
    if (s) return s;
  }
  return null;
}

/**
 * The script a paragraph with no letter at all is shaped in: its language's (lang="he" gives
 * Hebrew digits). Browsers disagree here (WebKit follows lang, Chromium and Firefox do not),
 * so the drawing gives such a line this script explicitly.
 */
export function langScript(lang: string | undefined): Script | null {
  const l = (lang ?? '').toLowerCase().split('-')[0];
  return LANG_SCRIPT[l] ?? null;
}

const LANG_SCRIPT: Record<string, Script> = { he: 'Hebr', yi: 'Hebr', ar: 'Arab', fa: 'Arab', ur: 'Arab', hi: 'Deva', mr: 'Deva', ne: 'Deva', sa: 'Deva' };

/** Does the word need its context to be measured (it starts with no script of its own)? */
const needsContext = (word: string) => {
  for (let i = 0; i < word.length; i++) {
    if (scriptOf(word.charCodeAt(i))) return false;
  }
  return true;
};

const segmenter = new Intl.Segmenter('he', { granularity: 'grapheme' });

interface ShapingRun { face: number; start: number; end: number; script: Script | null; rtl: boolean; /** Of no script: it goes as the piece it is in does. */ neutral?: true; small?: number }

export class Shaper {
  private byStyle = new WeakMap<TextStyle, Map<string, number>>();
  private detail = new Map<string, Cluster[]>();
  private buffer = new hb.Buffer();
  stats = { hits: 0, misses: 0, shapeCalls: 0 };
  /** Characters no face has: reported, measured as zero. */
  missing = new Set<number>();

  private key(text: string, style: TextStyle, context: Script | null) {
    return style.key + '\u0000' + (context && needsContext(text) ? context + '\u0000' : '') + text;
  }

  /**
   * Width of a word in px. `context` is the script before the word in its paragraph
   * (contextScript); it only matters for a word of digits or punctuation alone.
   */
  width(text: string, style: TextStyle, context: Script | null = null): number {
    if (style.image) return style.image.width * text.length;
    // One table per style (styles are shared objects), so a hit builds no long key.
    let table = this.byStyle.get(style);
    if (!table) this.byStyle.set(style, (table = new Map()));
    const key = context && needsContext(text) ? context + '\u0000' + text : text;
    const hit = table.get(key);
    if (hit !== undefined) { this.stats.hits++; return hit; }
    this.stats.misses++;
    let w = 0;
    const d = drawnText(text, style);
    for (const run of this.runs(d, style, context)) w += this.shapeRun(d.text, run, style, null);
    if (style.spacing) for (const g of segmenter.segment(d.text)) if (takesSpace(g, d.text, context)) w += style.spacing;
    table.set(key, w);
    return w;
  }

  /** Advances of each grapheme cluster (a letter with its points is one). */
  clusters(text: string, style: TextStyle, context: Script | null = null): Cluster[] {
    if (style.image) return [...text].map((_, i) => ({ offset: i, advance: style.image!.width }));
    const key = this.key(text, style, context);
    const hit = this.detail.get(key);
    if (hit) return hit;
    // Advance per UTF-16 index, from HarfBuzz clusters, then summed per grapheme.
    const d = drawnText(text, style);
    let per = new Float64Array(d.text.length + 1);
    for (const run of this.runs(d, style, context)) this.shapeRun(d.text, run, style, per);
    if (style.spacing) for (const g of segmenter.segment(d.text)) if (takesSpace(g, d.text, context)) per[g.index] += style.spacing;
    if (d.at) { const own = new Float64Array(text.length + 1); d.at.forEach((to, i) => (own[to] += per[i])); per = own; }
    const out: Cluster[] = [];
    for (const g of segmenter.segment(text)) {
      let a = 0;
      for (let i = g.index; i < g.index + g.segment.length; i++) a += per[i];
      out.push({ offset: g.index, advance: a });
    }
    this.detail.set(key, out);
    return out;
  }

  /**
   * Glyphs of a word in visual order, left to right, with their pen positions in px from
   * the word's left edge (y up from the baseline). For drawing the engine's own reference
   * of a line and for the PDF; not cached. `cluster` is the UTF-16 offset in `text` where
   * the glyph's cluster starts (HarfBuzz's cluster), `advance` its pen advance. `order`:
   * the direction the runs go in, for text of one bidi level (a piece of a line); without
   * it, right to left if any run is.
   */
  glyphs(text: string, style: TextStyle, context: Script | null = null, order?: 'ltr' | 'rtl'): Glyph[] {
    if (style.image) return [];
    const d = drawnText(text, style), wide = style.stretch ?? 1;
    const runs = this.runs(d, style, context).map((r) => (order && r.neutral ? { ...r, rtl: order === 'rtl' } : r));
    const shaped = runs.map((run, ri) => {
      if (run.face < 0) return { rtl: false, glyphs: [] as (Glyph & { adv: number })[] };
      const face = style.stack.faces[run.face];
      this.fill(d.text, run, style);
      hb.shape(face.font, this.buffer, features(style, run.script));
      const scale = (style.size * (run.small ?? 1)) / face.upem;
      const infos = this.buffer.getGlyphInfos();
      const pos = this.buffer.getGlyphPositions();
      return { rtl: run.rtl, glyphs: infos.map((g, i) => ({ face: run.face, glyph: g.codepoint, cluster: g.cluster, x: pos[i].xOffset * scale * wide, y: pos[i].yOffset * scale, advance: pos[i].xAdvance * scale * wide, adv: pos[i].xAdvance * scale * wide, run: ri, ...(run.small ? { small: run.small } : {}) })) };
    });
    // HarfBuzz gives each run in visual order; runs of a right-to-left word go right to left.
    const visual = (order ? order === 'rtl' : shaped.some((s) => s.rtl)) ? [...shaped].reverse() : shaped;
    const out: Glyph[] = [];
    const put = (g: Glyph & { adv: number }, advance: number) => { out.push({ face: g.face, glyph: g.glyph, cluster: d.at ? d.at[g.cluster] : g.cluster, x: pen + g.x, y: g.y, advance, run: g.run, ...(g.small ? { small: g.small } : {}) }); pen += g.adv; };
    let pen = 0;
    if (style.spacing) {
      // The space goes to the right of the cluster, in either direction, as Chromium and WebKit
      // draw it: after its last glyph from left to right. The glyph's own advance stays the font's.
      const clusterOf = new Int32Array(d.text.length + 1);
      const spaced: boolean[] = [];
      let n = 0;
      for (const g of segmenter.segment(d.text)) { clusterOf.fill(n, g.index, g.index + g.segment.length); spaced[n++] = takesSpace(g, d.text, context); }
      const all = visual.flatMap((s) => s.glyphs);
      const lastOf = new Map<number, number>();
      all.forEach((g, i) => lastOf.set(clusterOf[g.cluster], i));
      all.forEach((g, i) => { const c = clusterOf[g.cluster]; if (lastOf.get(c) === i && spaced[c]) g.adv += style.spacing!; });
      for (const g of all) put(g, g.advance);
      return out;
    }
    for (const s of visual) for (const g of s.glyphs) put(g, g.adv);
    return out;
  }

  /** Words measured so far (distinct word and style pairs). */
  get size() { return this.stats.misses; }

  clear() { this.byStyle = new WeakMap(); this.detail.clear(); this.stats = { hits: 0, misses: 0, shapeCalls: 0 }; }

  /** Font runs of a word, each with the script it is shaped in and its direction. */
  private runs({ text, small }: DrawnText, style: TextStyle, context: Script | null) {
    let last: Script | null = context;
    // A font may draw two scripts (Latin and Arabic in Amiri): each is shaped apart, as browsers do.
    const runs = style.stack.runs(text).flatMap((r) => {
      const parts = [{ ...r, own: null as Script | null }];
      for (let i = r.start; i < r.end; i++) {
        const s = scriptOf(text.charCodeAt(i)), part = parts[parts.length - 1];
        if (!s || s === part.own) continue;
        if (!part.own) { part.own = s; continue; }
        part.end = i;
        parts.push({ face: r.face, start: i, end: r.end, own: s });
      }
      return parts;
    });
    // A run with no script of its own takes the one before it (the context at the word's start).
    // If nothing comes before, the first one after.
    const firstOwn = runs.find((r) => r.own)?.own ?? null;
    const out: ShapingRun[] = [];
    for (const r of runs) {
      const script = r.own ?? last ?? firstOwn ?? langScript(style.lang);
      if (r.own) { last = r.own; out.push({ face: r.face, start: r.start, end: r.end, script, rtl: RTL_SCRIPTS.has(r.own) }); continue; }
      // No script of its own: numbers go left to right (bidi EN, level 2); other neutrals
      // (punctuation, symbols) take the direction of the text around them (bidi rule N1/N2),
      // so "?." after a Hebrew word is shaped right to left, as the browser does.
      const rtlContext = !!script && RTL_SCRIPTS.has(script);
      const seg = text.slice(r.start, r.end);
      let at = 0;
      for (const m of seg.matchAll(NUMBER)) {
        if (m.index! > at) out.push({ face: r.face, start: r.start + at, end: r.start + m.index!, script, rtl: rtlContext, neutral: true });
        out.push({ face: r.face, start: r.start + m.index!, end: r.start + m.index! + m[0].length, script, rtl: false });
        at = m.index! + m[0].length;
      }
      if (at < seg.length) out.push({ face: r.face, start: r.start + at, end: r.end, script, rtl: rtlContext, neutral: true });
    }
    // Small capitals are of another size, so each stretch of them is shaped apart.
    if (small) return out.flatMap((r) => {
      const parts: ShapingRun[] = [];
      for (let a = r.start, z = a; a < r.end; a = z) { for (z = a + 1; z < r.end && small[z] === small[a];) z++; parts.push({ ...r, start: a, end: z, ...(small[a] ? { small: SMALL_CAPS } : {}) }); }
      return parts;
    });
    return out;
  }

  private fill(text: string, run: { start: number; end: number; script: Script | null; rtl: boolean }, style: TextStyle) {
    const b = this.buffer;
    b.reset();
    // The whole word as context, only this run shaped (pre/post context for HarfBuzz).
    b.addText(text, run.start, run.end - run.start);
    if (run.script) {
      b.setScript(run.script);
      // Digits and punctuation are laid left to right even inside Hebrew (bidi level 2).
      b.setDirection(run.rtl ? hb.Direction.RTL : hb.Direction.LTR);
      if (style.lang && run.script === langScript(style.lang)) b.setLanguage(style.lang);
    } else {
      b.guessSegmentProperties();
    }
  }

  private shapeRun(text: string, run: ShapingRun, style: TextStyle, per: Float64Array | null): number {
    if (run.face < 0) {
      for (const ch of text.slice(run.start, run.end)) this.missing.add(ch.codePointAt(0)!);
      return 0;
    }
    const face = style.stack.faces[run.face];
    this.stats.shapeCalls++;
    this.fill(text, run, style);
    hb.shape(face.font, this.buffer, features(style, run.script));
    const scale = (style.size * (run.small ?? 1) * (style.stretch ?? 1)) / face.upem;
    let w = 0;
    const infos = this.buffer.getGlyphInfos();
    const pos = this.buffer.getGlyphPositions();
    for (let i = 0; i < infos.length; i++) {
      const a = pos[i].xAdvance * scale;
      w += a;
      if (per) per[infos[i].cluster] += a;
    }
    return w;
  }
}
