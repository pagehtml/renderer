// Line breaking. A paragraph becomes boxes (words), glue (spaces) and penalties
// (places to break without a space, such as after a maqaf), and is broken either by
// Knuth and Plass (the whole paragraph at once, as TeX does) or first-fit (line by
// line, as browsers do; used while typing).
import { LineBreaker } from 'linebreak';
import bidiFactory from 'bidi-js';
import type { Eastern, Hanging, InlineStyle, TabStop } from '../../document/src/model';
import { hyphenPlaces } from './hyphen';
import { breakTabs } from './tabs';
import { contextScript, RTL_SCRIPTS, scriptOf, type Shaper, type TextStyle } from './shape';

const bidi = bidiFactory();

export type Item =
  | { type: 'box'; width: number; start: number; end: number; /** A tab: its width is its line's to say (tabs.ts). */ tab?: true }
  | { type: 'glue'; width: number; stretch: number; shrink: number; start: number; end: number; /** Px of the mark before it that stand past the edge when a line ends here (`hanging-punctuation`). */ past?: number }
  | { type: 'penalty'; width: number; penalty: number; flagged: boolean; at: number; /** Inside a word, which a hyphen as wide as `width` parts here; `after`: what the parting adds to the rest of the word. */ hyphen?: true; /** A place to break in a word wider than its line, when the line has no other (`overflow-wrap: break-word`). */ resort?: true; /** The width of a stop before it, below 0, that hangs past the edge if it must. */ hang?: true; /** As of a glue; `width` is without it. `sign`: the whole width of the hyphen. */ past?: number; sign?: number; after?: number };

/** A stretch of the paragraph in one text style. */
export interface StyledRange {
  start: number;
  end: number;
  style: TextStyle;
  /** It looks as the one before it and goes on from it: shaped as one with it. */
  joined?: boolean;
}

/** What is read above text[start, end), in a style of its own; `look`: of the letter under it. */
export interface Reading { start: number; end: number; text: string; style: TextStyle; look: InlineStyle; width: number; /** Its baseline over that of its text, and its top over it. */ up: number; top: number; /** How much wider it is than what is under it, px. */ more: number }

export interface ParagraphSpec {
  text: string;
  /** The paragraph's own style; also the whole text's, when there are no runs. */
  style: TextStyle;
  /** Styled runs covering the text in order (a document read from HTML). */
  runs?: StyledRange[];
  /** First-line indent in px; below 0, a hanging one. */
  indent: number;
  /** Paragraph direction, for the bidi levels kerning a space needs. */
  dir?: 'rtl' | 'ltr';
  /** The calls of notes in it: each stands apart in the direction of the text (`levelsOf`). */
  calls?: readonly Call[];
  /** Where its tabs stop. Missing: at every half inch. */
  tabs?: ParagraphTabs;
  /** Stretches whose words may be parted with a hyphen (`hyphens: auto`, in a language that has patterns). */
  hyphens?: readonly { start: number; end: number }[];
  /** How many lines one after another may end in a parted word, how much of a line stays empty before a word is parted (px), and that a word in capitals is not. */
  hyphenLimit?: { lines?: number; zone?: number; caps?: false };
  /** A justified line is filled between its letters as well, and the last one as the others; `kashida`: how much of it goes into Arabic words. */
  letterFill?: boolean; fillLast?: boolean; kashida?: 'low' | 'medium' | 'high'; /** Its Hebrew letters may be drawn wide (`--pagehtml-wide-letters`). */ wideLetters?: boolean;
  /** Past a space this wide its letters take of what a justified line lacks, each this much at most, px. */
  spaceMax?: { word: number; letter: number };
  /** The part of its width a space may shrink to in a justified line; without it, 2/3. */
  spaceMin?: number;
  /** The least its last line should be long, px (`--pagehtml-last-line-min`). */
  lastMin?: number;
  /** The lines from the second up to this many start after its first word: `width` from the block's edge, px. */
  opening?: { lines: number; width: number };
  /** Room between Chinese and other letters, a stop that hangs, and breaks inside words. */
  eastern?: Eastern;
  /** Marks that stand past the edge of its lines: `room`: no further than this, px; `centered`: not at the end of a line that stands in the middle. */
  hanging?: Hanging & { room: number; centered?: true };
  /** Its words wider than a line are broken: how wide the lines of its column are, px. */
  breakWords?: number;
  /** What is read above stretches of it. Such a stretch is not broken, and has room for its reading. */
  readings?: readonly Reading[];
  /** Not even where the text has a soft hyphen (`hyphens: none`). */
  whole?: boolean;
}

export interface ParagraphTabs {
  /** The paragraph's own stops, in px from the start edge of its column or cell. */
  stops: readonly TabStop[];
  /** The distance of the stops after them. */
  size: number;
  /** From that edge to the block's own, and from the block's end edge to the column's. */
  origin: number;
  room: number;
  /** The first line hangs: the block's own edge is a stop too. */
  hanging?: boolean;
}

/** A tab on a line: its offset, its width, and what fills it. */
export interface LineTab { at: number; width: number; leader?: TabStop['leader'] }

/** Run index holding text offset `at` (the last run when `at` is the end). */
export function runAt(runs: StyledRange[], at: number): number {
  let lo = 0, hi = runs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (runs[mid].start <= at) lo = mid; else hi = mid - 1;
  }
  return lo;
}

/** Where the sign of a note's call stands in the text. */
export interface Call { start: number; end: number }
/** The calls among the runs of a block, a sign of several looks as one; undefined: none. */
export function callsOf(runs: readonly { start: number; end: number; note?: string }[] | undefined): Call[] | undefined {
  let out: Call[] | undefined, last: string | undefined;
  for (const r of runs ?? []) {
    if (r.end <= r.start) continue;
    if (r.note !== undefined) { const c = out?.at(-1); if (c && c.end === r.start && last === r.note) c.end = r.end; else (out ??= []).push({ start: r.start, end: r.end }); }
    last = r.note;
  }
  return out;
}

/**
 * Bidi embedding levels of a text. `seams`: before which characters a call starts or ends beside
 * text it must not be put in order with, and the level the call itself stands at (`inOrder`).
 */
export interface Levels { levels: Uint8Array; seams?: Map<number, number> }

/**
 * The levels of a text (UAX #9). The sign of a note's call is no part of the sentence: it is resolved
 * as in an isolate of the paragraph's direction (`unicode-bidi: isolate`), so it turns nothing beside
 * it and has its place from what is around it. The isolating characters are only in what is
 * resolved here, never in the text. Without them two stretches of one level could touch that are
 * not one (an English word and the digit of its note, in Hebrew): the seams part them.
 */
export function levelsOf(text: string, dir: 'rtl' | 'ltr', calls?: readonly Call[]): Levels {
  if (!calls?.length) return { levels: bidi.getEmbeddingLevels(text, dir).levels };
  const open = dir === 'rtl' ? '\u2067' : '\u2066', odd = dir === 'rtl' ? 1 : 0;
  let said = '', at = 0;
  for (const c of calls) { said += text.slice(at, c.start) + open + text.slice(c.start, c.end) + '\u2069'; at = c.end; }
  const all = bidi.getEmbeddingLevels(said + text.slice(at), dir).levels, levels = new Uint8Array(text.length);
  const seams = new Map<number, number>();
  let from = 0;
  calls.forEach((c, k) => {
    levels.set(all.subarray(from + 2 * k, c.start + 2 * k), from);
    const before = all[c.start + 2 * k], after = all[c.end + 2 * k + 1];
    // The lowest levels that hold it where it stands: beside words of the paragraph's own direction, those it always had.
    const inside = all.subarray(c.start + 2 * k + 1, c.end + 2 * k + 1), least = before % 2 === odd ? before : before + 1;
    const lowest = inside.reduce((m, v) => Math.min(m, v), 255), down = Math.max(0, lowest - (lowest % 2 === odd ? 0 : 1) - least);
    for (let i = c.start; i < c.end; i++) levels[i] = inside[i - c.start] - down;
    seams.set(c.start, before);
    seams.set(c.end, after);
    from = c.end;
  });
  levels.set(all.subarray(from + 2 * calls.length), from);
  for (const [i, lv] of seams) if (i === 0 || i === text.length || Math.min(levels[i - 1], levels[i]) <= lv) seams.delete(i);
  return seams.size ? { levels, seams } : { levels };
}

/** What stands on a line in visual order, left to right (UAX #9, rule L2): runs reversed from the highest level down to the lowest odd one. A seam stands between two for the while, at its own level. */
export function inOrder<T extends { start: number; level: number }>(all: readonly T[], seams?: Map<number, number>): T[] {
  const out: { level: number; of?: T }[] = [];
  let seen = -1;
  for (const u of all) {
    const lv = u.start === seen ? undefined : seams?.get(u.start);
    if (lv !== undefined && out.length) out.push({ level: lv });
    seen = u.start;
    out.push({ level: u.level, of: u });
  }
  let max = 0, minOdd = 255;
  for (const u of out) { max = Math.max(max, u.level); if (u.level & 1) minOdd = Math.min(minOdd, u.level); }
  for (let lv = max; lv >= minOdd && lv > 0; lv--) {
    for (let a = 0; a < out.length;) {
      if (out[a].level < lv) { a++; continue; }
      let z = a;
      while (z < out.length && out[z].level >= lv) z++;
      out.splice(a, z - a, ...out.slice(a, z).reverse());
      a = z;
    }
  }
  return out.flatMap((u) => (u.of ? [u.of] : []));
}

const levelCache = new WeakMap<ParagraphSpec, Levels>();
/** The levels of a paragraph with its seams, computed once per paragraph spec. */
export function paragraphBidi(p: ParagraphSpec): Levels {
  let lv = levelCache.get(p);
  if (!lv) levelCache.set(p, (lv = levelsOf(p.text, p.dir ?? 'rtl', p.calls)));
  return lv;
}
/** Bidi embedding levels of a paragraph (UAX #9). */
export const paragraphLevels = (p: ParagraphSpec): Uint8Array => paragraphBidi(p).levels;

const EXPLICIT = /[\u202a-\u202e\u2066-\u2069]/;
const BRACKET = /[()[\]{}\u2329\u232a\u3008-\u3011]/;
const isStrong = (c: number) => scriptOf(c) !== null || c === 0x200e || c === 0x200f;

/**
 * Levels of text[a, b) without the whole paragraph: with no explicit embeddings, a
 * character's level depends only on the strong characters nearest it, so bidi runs on the
 * text from the last strong character before `a` to the first one after `b`. Returns the
 * levels and the offset of their first character. A note's call is in it whole, and its sign is
 * never such a character: it says nothing of the direction around it.
 */
export function localLevels(p: ParagraphSpec, a: number, b: number): Levels & { offset: number } {
  const { text, calls } = p;
  if (EXPLICIT.test(text)) return { ...paragraphBidi(p), offset: 0 };
  let s = a - 1, k = calls ? calls.length - 1 : -1;
  for (; s >= 0; s--) {
    while (k >= 0 && calls![k].start > s) k--;
    if (k >= 0 && s < calls![k].end) { s = calls![k].start; continue; }
    if (isStrong(text.charCodeAt(s))) break;
  }
  s = Math.max(0, s);
  let e = b, n = 0;
  // From inside a call, or right at its end: past it.
  for (; e < text.length; e++) {
    while (calls && n < calls.length && calls[n].end <= e) n++;
    if (calls && n < calls.length && calls[n].start <= e) { e = calls[n].end - 1; continue; }
    if (isStrong(text.charCodeAt(e))) break;
  }
  e = Math.min(text.length, e + 1);
  // A bracket is resolved with its pair (UAX #9, N0), which may lie outside the window.
  if (BRACKET.test(text.slice(s, e))) return { ...paragraphBidi(p), offset: 0 };
  const { levels, seams } = levelsOf(text.slice(s, e), p.dir ?? 'rtl', calls?.filter((c) => c.start >= s && c.end <= e).map((c) => ({ start: c.start - s, end: c.end - s })));
  return { levels, ...(seams ? { seams: new Map([...seams].map(([i, lv]) => [i + s, lv])) } : {}), offset: s };
}


/** Does text[a, b) hold a strong character against the paragraph's direction (so maybe two bidi runs)? */
function mixed(p: ParagraphSpec, a: number, b: number): boolean {
  const rtl = (p.dir ?? 'rtl') === 'rtl';
  let against = false, other = false;
  for (let i = a; i < b; i++) {
    const c = p.text.charCodeAt(i);
    const s = scriptOf(c);
    // Digits go left to right in either; the Arabic ones are set apart from a left-to-right text as well.
    const arabicDigit = (c >= 0x660 && c <= 0x669) || (c >= 0x6f0 && c <= 0x6f9);
    const isAgainst = arabicDigit || (rtl ? (s !== null && !RTL_SCRIPTS.has(s)) || (c >= 0x30 && c <= 0x39) : s !== null && RTL_SCRIPTS.has(s));
    if (isAgainst) against = true;
    // Anything else but a mark may sit on another level: a letter of the other direction, a
    // neutral at the edge of the run.
    else if (!(c >= 0x300 && c <= 0x36f) && !(c >= 0x591 && c <= 0x5c7 && c !== 0x5be && c !== 0x5c0 && c !== 0x5c3 && c !== 0x5c6)) other = true;
    if (against && other) return true;
  }
  // The sign of a call after a word against it is of the word's kind, and is not in one run with it.
  return against && !!p.calls?.some((c) => c.start < b && c.end > a);
}

/**
 * The pieces text[a, b) is shaped in, as browsers shape it: a new piece at every change of
 * run (another font, so no kerning across it) and of bidi level (each direction run is
 * shaped apart, so "x." at the end of a Hebrew sentence is "x" and "." with no kerning).
 * Levels are computed only for a word that may hold two directions, unless given.
 */
export function pieces(p: ParagraphSpec, a: number, b: number, levels?: Levels): [number, number, TextStyle][] {
  const { runs } = p;
  const out: [number, number, TextStyle][] = [];
  let lv = levels?.levels, seams = levels?.seams, off = 0;
  if (!lv && mixed(p, a, b)) ({ levels: lv, seams, offset: off } = localLevels(p, a, b));
  const push = (s: number, e: number, style: TextStyle) => {
    if (!lv) { out.push([s, e, style]); return; }
    for (let i = s; i < e;) {
      let j = i + 1;
      while (j < e && lv[j - off] === lv[i - off] && !seams?.has(j)) j++;
      out.push([i, j, style]);
      i = j;
    }
  };
  if (!runs?.length) push(a, b, p.style);
  else for (let r = runAt(runs, a); r < runs.length && runs[r].start < b; r++) {
    const s = Math.max(a, runs[r].start);
    // One look in two elements is one stretch.
    while (r + 1 < runs.length && runs[r + 1].joined && runs[r].end < b) r++;
    const e = Math.min(b, runs[r].end);
    if (e > s) push(s, e, runs[r].style);
  }
  return out;
}

const EAST = /[\u2e80-\u2fd5\u3005\u3007\u3021-\u3029\u3040-\u30fa\u30fc-\u30ff\u31c0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/, OTHER = /[\p{L}\p{M}]/u, DIGIT = /\p{Nd}/u;
/** The room of `text-autospace` against the size of the Chinese or Japanese letter (CSS Text 4, §9.4). */
export const AUTOSPACE = 1 / 8;
/** All of it is Chinese or Japanese. */
export const isEast = (t: string): boolean => [...t].every((c) => EAST.test(c));
const gapMemo = new WeakMap<ParagraphSpec, Map<number, number> | null>();
/** Where `text-autospace` puts room: after which characters, and how much, px. Null: nowhere. */
export function gapsOf(p: ParagraphSpec): Map<number, number> | null {
  if (!p.eastern?.alpha && !p.eastern?.digits) return null;
  let out = gapMemo.get(p);
  if (out !== undefined) return out;
  out = null;
  const { text } = p, { alpha, digits } = p.eastern, takes = (ch: string) => (digits && DIGIT.test(ch) && ch < '\uff00') || (alpha && OTHER.test(ch) && !EAST.test(ch) && !/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7ff\uff00-\uffef]/.test(ch));
  for (let i = 0; i + 1 < text.length; i++) {
    const a = text[i], b = text[i + 1], east = EAST.test(a);
    if (east === EAST.test(b) || !takes(east ? b : a)) continue;
    (out ??= new Map()).set(i, styleAt(p, east ? i : i + 1).size * AUTOSPACE);
  }
  gapMemo.set(p, out);
  return out;
}

const roomMemo = new WeakMap<ParagraphSpec, Map<number, [number, number]>>();
/** The room of readings wider than what is under them: before and after which characters, px. Around each letter of Chinese or Japanese, or around the word; it stands at the end of a line too. */
export function roomsOf(p: ParagraphSpec): Map<number, [number, number]> | null {
  if (!p.readings) return null;
  let out = roomMemo.get(p);
  if (out) return out;
  out = new Map();
  for (const r of p.readings) {
    if (!(r.more > 0)) continue;
    const under = p.text.slice(r.start, r.end), half = r.more / 2;
    if (isEast(under)) for (let i = r.start; i < r.end; i++) out.set(i, [half / under.length, half / under.length]);
    else { out.set(r.start, [half, 0]); out.set(r.end - 1, [out.get(r.end - 1)?.[0] ?? 0, half]); }
  }
  roomMemo.set(p, out);
  return out;
}

/** Width of text[a, b) in px, measured in the pieces browsers shape it in, with the room `text-autospace` puts after its letters. */
export function measure(p: ParagraphSpec, shaper: Shaper, a: number, b: number): number {
  const w = shaped(p, shaper, a, b), gaps = p.eastern && gapsOf(p), rooms = roomsOf(p);
  if (!gaps && !rooms) return w;
  let more = 0;
  for (let i = a; i < b; i++) { more += gaps?.get(i) ?? 0; const r = rooms?.get(i); if (r) more += r[0] + r[1]; }
  return w + more;
}
function shaped(p: ParagraphSpec, shaper: Shaper, a: number, b: number): number {
  // The common case, one run and one direction, without building the pieces.
  const runs = p.runs;
  const r = runs?.length ? runAt(runs, a) : -1;
  if ((r < 0 || runs![r].end >= b) && !mixed(p, a, b)) return shaper.width(p.text.slice(a, b), r < 0 ? p.style : runs![r].style, contextScript(p.text, a));
  let w = 0;
  for (const [s, e, style] of pieces(p, a, b)) w += shaper.width(p.text.slice(s, e), style, contextScript(p.text, s));
  return w;
}

/** The text style at an offset. */
export const styleAt = (p: ParagraphSpec, at: number): TextStyle => (p.runs?.length ? p.runs[runAt(p.runs, at)].style : p.style);

/** Between two letters under one reading. */
const inReading = (p: ParagraphSpec, at: number): boolean => !!p.readings?.some((r) => at > r.start && at < r.end);

export const INF = 10000;

const STOPS = /[.,\u060c\u06d4\u3001\u3002\uff0c\uff0e\uff61\uff64\ufe50-\ufe52]/, OPEN = /[\p{Ps}\p{Pi}\p{Pf}'"]/u, CLOSE = /[\p{Pe}\p{Pi}\p{Pf}'"]/u;
/** What may stand before the edge at the start of a paragraph. */
export const OPENS = /^[\p{Ps}\p{Pi}\p{Pf}'"\u05f4]/u;
/** `--pagehtml-hanging-part: auto`: the lighter a mark is, the more of it. A bracket stays. */
const PARTS: [RegExp, number][] = [[/[\u3001\u3002\uff0c\uff0e\uff61\uff64\ufe50-\ufe52]/, 1], [/[.,\u060c\u06d4'\u05f3]/, 0.7], [/[-\u2010\u05be"\u05f4\p{Pi}\p{Pf}]/u, 0.5], [/[:;\u061b\u05c3]/, 0.4]];
/**
 * Px of the character at `at` that stand past the edge of the line it opens (`first`) or closes. One
 * in words of the other direction is not at the edge.
 */
export function hangsAt(p: ParagraphSpec, shaper: Shaper, at: number, side: 'first' | 'end' | 'last', hyphen = false): number {
  const h = p.hanging, ch = hyphen ? HYPHEN : p.text[at];
  if (!h || at < 0 || !ch) return 0;
  const said = side === 'first' ? h.first && OPENS.test(ch) : (h.end && (STOPS.test(ch) || h.part === 'auto')) || (side === 'last' && h.last && (CLOSE.test(ch) || (h.part === 'auto' && ch === '\u05f4')));
  if (!said || (side === 'first' && h.part !== 'auto' && !OPEN.test(ch))) return 0;
  const part = h.part === 'auto' ? PARTS.find(([of]) => of.test(ch))?.[1] ?? 0 : h.part;
  if (!part) return 0;
  const { levels, offset } = localLevels(p, at, at + 1);
  if (levels[at - offset] !== ((p.dir ?? 'rtl') === 'rtl' ? 1 : 0)) return 0;
  return Math.min(h.room, part * (hyphen ? hyphenWidth(p, shaper, at + 1) : measure(p, shaper, at, at + 1)));
}

/** What stands at the end of a line that parts a word. */
export const HYPHEN = '-';
const SOFT = '\u00ad';
/** The word around a place is all in capitals. */
function inCapitals(text: string, at: number): boolean {
  let a = at, e = at;
  while (a > 0 && !/\s/.test(text[a - 1])) a--;
  while (e < text.length && !/\s/.test(text[e])) e++;
  return /\p{Lu}/u.test(text.slice(a, e)) && !/\p{Ll}/u.test(text.slice(a, e));
}
/** Its width after the text before `at`. */
export const hyphenWidth = (p: ParagraphSpec, shaper: Shaper, at: number): number => shaper.width(HYPHEN, styleAt(p, Math.max(0, at - 1)));

/** Glue with its width kerned; stretch and shrink stay those of the plain space. */
const glueOf = (g: { width: number; stretch: number; shrink: number }, width: number) => ({ ...g, width });

/** Inter-word glue as TeX sets it for a roman font: stretch 1/2, shrink 1/3 of a space, or down to `least` of it. */
export function spaceGlue(shaper: Shaper, style: TextStyle, ch = ' ', least = 2 / 3) {
  const w = shaper.width(ch, style);
  return { width: w, stretch: w / 2, shrink: w * (1 - least) };
}

/**
 * Width of the space (or no-break space) at `k`: measured alone, in its run's style, and
 * never kerned against the letters beside it. WebKit and Firefox shape the space apart;
 * Chromium kerns it against a following Latin "A" in Frank Ruhl Libre, so the drawing
 * stops that (font-kerning: none on the space).
 */
export function spaceWidth(p: ParagraphSpec, shaper: Shaper, k: number, _levels?: Uint8Array): number {
  return shaper.width(p.text[k], styleAt(p, k));
}

/**
 * Break opportunities: UAX #14, from the linebreak package, and two
 * more that it forbids and browsers make:
 * - after every space, before whatever follows it (UAX #14 keeps a space with a following
 *   `/`, `;`, `,`, `)` or `]`, LB13 and LB15d; Chromium, WebKit and Firefox all break there);
 * - between two hyphen-minus signs (LB21; Word, Chromium and WebKit break there, Firefox does
 *   not): a row of hyphens breaks.
 * In Thai, Lao, Khmer and Burmese, which put no space between words, it is between words, by the
 * dictionary of the machine (Intl.Segmenter), as browsers do; UAX #14 leaves this class (SA) open.
 */
export function* breakOpportunities(text: string): Generator<{ position: number; required: boolean }> {
  const breaker = new LineBreaker(text);
  const words = wordBreaks(text);
  let from = 0;
  const extra = (k: number) => words?.has(k) || (text[k - 1] === ' ' && text[k] !== ' ' && text[k] !== '\n') || (text[k - 1] === '\t' && !/[\t \n]/.test(text[k])) || (text[k - 1] === '-' && text[k] === '-');
  for (let bk = breaker.nextBreak(); bk; bk = breaker.nextBreak()) {
    for (let k = from + 1; k < bk.position; k++) if (extra(k)) yield { position: k, required: false };
    yield bk;
    from = bk.position;
  }
}

const UNSPACED = /[\u0e01-\u0e3a\u0e40-\u0e4e]+|[\u0e81-\u0ecd\u0edc-\u0edf]+|[\u1780-\u17d3\u17d7\u17dc\u17dd]+|[\u1000-\u103f\u1050-\u108f\u109a-\u109f]+/g;
const wordSegmenters = new Map<string, Intl.Segmenter>();
/** Offsets between words of scripts that write them with no space, or null when the text has none. */
function wordBreaks(text: string): Set<number> | null {
  let out: Set<number> | null = null;
  for (const m of text.matchAll(UNSPACED)) {
    const c = m[0].charCodeAt(0), lang = c < 0xe80 ? 'th' : c < 0xf00 ? 'lo' : c < 0x1100 ? 'my' : 'km';
    let seg = wordSegmenters.get(lang);
    if (!seg) wordSegmenters.set(lang, (seg = new Intl.Segmenter(lang, { granularity: 'word' })));
    out ??= new Set();
    // Not before a repetition or an abbreviation mark: it belongs to the word it follows.
    for (const w of seg.segment(m[0])) if (w.index && !/[\u0e2f\u0e46\u0eaf\u0ec6\u17d7]/.test(w.segment[0])) out.add(m.index! + w.index);
  }
  return out;
}

/** The next place of a letter from some place on, -1 when there is none. Asked in the order of the text. */
const nextOf = (text: string, ch: string) => { let at = text.indexOf(ch); return (from: number): number => { if (at >= 0 && at < from) at = text.indexOf(ch, from); return at; }; };

/**
 * Boxes, glue and penalties for one paragraph. Break opportunities come from
 * breakOpportunities; a run of spaces is one glue. Text is expected with its
 * whitespace already collapsed to single spaces.
 */
export function itemize(p: ParagraphSpec, shaper: Shaper): Item[] {
  const { text } = p;
  const items: Item[] = [];
  // A hanging indent (below 0) starts the first line before the block's edge, so more fits on it.
  if (p.indent) items.push({ type: 'box', width: p.indent, start: 0, end: 0 });
  let last = 0;
  // A line with tabs is set by them.
  const hangs = p.hanging && !(p.tabs && text.includes('\t')) ? (at: number, side: 'end' | 'last' = 'end', hyphen = false) => (p.hanging!.centered && side === 'last' ? 0 : hangsAt(p, shaper, at, side, hyphen)) : undefined;
  /** The hyphen at the end of a line, and what of it stands past the edge. */
  const hyphenAt = (k: number) => { const sign = hyphenWidth(p, shaper, k), past = hangs?.(k - 1, 'end', true) ?? 0; return past ? { width: sign - past, sign, past } : { width: sign }; };
  /** The box of a word, parted where a hyphen may part it. Shaped as one: the parts add up to it. */
  const word = (a: number, e: number) => {
    const places: number[] = [];
    for (const r of p.hyphens ?? []) if (r.end > a && r.start < e && !p.whole) places.push(...hyphenPlaces(text, Math.max(a, r.start), Math.min(e, r.end)));
    if (places.length && p.hyphenLimit?.caps === false && inCapitals(text, places[0])) places.length = 0;
    if (p.eastern?.anyLetter || p.eastern?.anywhere) { apart(a, e); return; }
    const all = measure(p, shaper, a, e);
    if (!places.length) { if (p.breakWords && all > p.breakWords / 3) byLetter(a, e, all); else items.push({ type: 'box', width: all, start: a, end: e }); return; }
    let from = a, done = 0;
    for (const k of places) {
      const w = measure(p, shaper, a, k);
      items.push({ type: 'box', width: w - done, start: from, end: k });
      items.push({ type: 'penalty', ...hyphenAt(k), penalty: 50, flagged: true, at: k, hyphen: true, after: measure(p, shaper, k, e) - (all - w) });
      from = k; done = w;
    }
    items.push({ type: 'box', width: all - done, start: from, end: e });
  };
  /** A word that breaks beside any letter, or beside any character. */
  const apart = (a: number, e: number) => {
    let from = a, done = 0;
    const all = measure(p, shaper, a, e);
    for (const g of graphemes.segment(text.slice(a, e))) {
      const k = a + g.index;
      if (k === a || inReading(p, k) || (!p.eastern!.anywhere && !(LETTER.test(g.segment) && LETTER.test(text[k - 1])))) continue;
      const w = measure(p, shaper, a, k), gap = gapsOf(p)?.get(k - 1) ?? 0;
      items.push({ type: 'box', width: w - done, start: from, end: k });
      items.push({ type: 'penalty', width: -gap, penalty: 50, flagged: false, at: k, after: measure(p, shaper, k, e) - (all - w) });
      from = k; done = w;
    }
    items.push({ type: 'box', width: all - done, start: from, end: e });
  };
  /** A word that may be wider than its line. Shaped a stretch at a time: there is no end to how long one may be. */
  const byLetter = (a: number, e: number, all: number) => {
    let from = a, done = 0, base = a, before = 0, end = 0, whole = 0;
    for (const g of graphemes.segment(text.slice(a, e))) {
      const k = a + g.index;
      if (k === a) continue;
      if (!end || k > end) { if (end) { before += whole; base = from; } end = Math.min(e, base + 200); while (end < e && /[\p{M}\u200d\udc00-\udfff]/u.test(text[end])) end++; whole = measure(p, shaper, base, end); }
      if (inReading(p, k)) continue;
      const w = before + measure(p, shaper, base, k);
      items.push({ type: 'box', width: w - done, start: from, end: k });
      items.push({ type: 'penalty', width: 0, penalty: INF, flagged: false, at: k, resort: true, after: measure(p, shaper, k, end) - (before + whole - w) });
      from = k; done = w;
    }
    items.push({ type: 'box', width: all - done, start: from, end: e });
  };
  /** What of the word before `k` does not count at the end of a line: the room after its last letter, or a stop that may hang. */
  const loose = (k: number, side: 'end' | 'last' = 'end'): Partial<Extract<Item, { type: 'penalty' }>> => {
    const past = hangs?.(k - 1, side);
    if (past) return { width: -past - (gapsOf(p)?.get(k - 1) ?? 0), past };
    if (!p.eastern) return {};
    if (p.eastern.hang && HANGS.test(text[k - 1] ?? '')) return { width: -measure(p, shaper, k - 1, k), hang: true };
    const gap = gapsOf(p)?.get(k - 1);
    return gap ? { width: -gap } : {};
  };
  // Where each next stands, looked for once: from every word to the end of the text would be the square of a long paragraph.
  const nbsp = nextOf(text, '\u00a0'), image = nextOf(text, '\ufffc'), tabAt = nextOf(text, '\t');
  for (const bk of breakOpportunities(text)) {
    if (p.readings && !bk.required && inReading(p, bk.position)) continue;
    // A soft hyphen is no place to break where the paragraph has none.
    if ((p.whole || (p.hyphenLimit?.caps === false && inCapitals(text, bk.position))) && text[bk.position - 1] === SOFT && !bk.required) continue;
    const seg = text.slice(last, bk.position);
    // The segment is a word followed by its trailing spaces, or a word ending in a maqaf/hyphen,
    // or a line ending in a forced break (<br>, kept in the text as "\n").
    const forced = seg.endsWith('\n');
    const trimmed = seg.replace(/[ \n]+$/, '');
    // A no-break space stretches with the spaces, as browsers do (CSS Text counts U+00A0 as a
    // word separator, and word-spacing applies to it), but is no place to break.
    for (let a = last, z = last + trimmed.length; a < z;) {
      const n = nbsp(a);
      const e0 = n < 0 || n >= z ? z : n;
      // An image (U+FFFC) has a place to break before it and after it, even beside a
      // no-break space (CSS Text 3, §5.1): its own box between two penalties.
      const im = image(a);
      if (im >= 0 && im < e0) {
        if (im > a) {
          items.push({ type: 'box', width: measure(p, shaper, a, im), start: a, end: im });
          items.push({ type: 'penalty', width: 0, penalty: 50, flagged: false, at: im });
        }
        items.push({ type: 'box', width: measure(p, shaper, im, im + 1), start: im, end: im + 1 });
        if (im + 1 < z) items.push({ type: 'penalty', width: 0, penalty: 50, flagged: false, at: im + 1 });
        a = im + 1;
        continue;
      }
      const tab = tabAt(a);
      if (tab >= 0 && tab < e0) {
        if (tab > a) items.push({ type: 'box', width: measure(p, shaper, a, tab), start: a, end: tab });
        items.push({ type: 'box', width: 0, start: tab, end: tab + 1, tab: true });
        if (tab + 1 < z) items.push({ type: 'penalty', width: 0, penalty: 50, flagged: false, at: tab + 1 });
        a = tab + 1;
        continue;
      }
      const e = e0;
      if (e > a) word(a, e);
      if (e < z) {
        items.push({ type: 'penalty', width: 0, penalty: INF, flagged: false, at: e });
        items.push({ type: 'glue', ...glueOf(spaceGlue(shaper, styleAt(p, e), '\u00a0', p.spaceMin), spaceWidth(p, shaper, e)), start: e, end: e + 1 });
        // A box, even empty, so the next glue after it may be a break.
        items.push({ type: 'box', width: 0, start: e + 1, end: e + 1 });
      }
      a = e + 1;
    }
    const atEnd = bk.position >= text.length;
    if (forced && !atEnd) {
      items.push({ type: 'glue', width: 0, stretch: INF, shrink: 0, start: last + trimmed.length, end: last + trimmed.length });
      const past = p.hanging?.centered ? 0 : hangs?.(last + trimmed.length - 1);
      items.push({ type: 'penalty', width: past ? -past : 0, penalty: -INF, flagged: false, at: bk.position - 1, ...(past ? { past } : {}) });
    } else if (trimmed.length < seg.length && !atEnd) {
      // The space takes the style of its own run.
      const past = hangs?.(last + trimmed.length - 1);
      items.push({ type: 'glue', ...glueOf(spaceGlue(shaper, styleAt(p, last + trimmed.length), ' ', p.spaceMin), spaceWidth(p, shaper, last + trimmed.length)), start: last + trimmed.length, end: bk.position, ...(past ? { past } : {}) });
    } else if (!atEnd && !bk.required) {
      const soft = text[bk.position - 1] === SOFT;
      items.push({ type: 'penalty', width: 0, penalty: 50, flagged: soft, at: bk.position, ...(soft ? { hyphen: true as const, ...hyphenAt(bk.position) } : loose(bk.position)) });
    }
    last = bk.position;
  }
  // parfillskip: the last line is set at its natural width.
  items.push({ type: 'penalty', width: 0, penalty: INF, flagged: false, at: text.length });
  items.push({ type: 'glue', width: 0, stretch: INF, shrink: 0, start: text.length, end: text.length });
  items.push({ type: 'penalty', width: 0, penalty: -INF, flagged: true, at: text.length, ...loose(text.length, 'last') });
  return items;
}

/**
 * A paragraph's min-content and max-content widths (CSS Sizing 3): its widest piece between
 * two places to break, and its widest line when only forced breaks break it. A box that
 * `zero` names counts as 0 in the min (an image whose width or max-width is a percentage:
 * a compressible replaced element, CSS Sizing 3 §5.2.2). The first line's indent counts.
 */
export function contentWidths(items: Item[], zero?: (start: number) => boolean): { min: number; max: number } {
  let min = 0, max = 0, line = 0, word = 0, afterBox = false;
  for (const it of items) {
    if (it.type === 'box') {
      line += it.width;
      word += zero && it.end > it.start && zero(it.start) ? 0 : it.width;
      afterBox = true;
      continue;
    }
    if (it.type === 'glue') {
      line += it.width;
      // A glue is a place to break only right after a box (a no-break space follows a penalty).
      if (afterBox) { min = Math.max(min, word - (it.past ?? 0)); word = 0; } else word += it.width;
    } else if (it.penalty < INF) {
      min = Math.max(min, word + it.width); word = it.after ?? 0;
      if (it.penalty <= -INF) { max = Math.max(max, line); line = 0; }
    }
    afterBox = false;
  }
  return { min: Math.max(min, word), max: Math.max(max, line) };
}

/** The stops of Chinese and Japanese, which may hang (CSS Text 3, §8.3, but for the comma and the full stop of Latin). */
const HANGS = /[\u3001\u3002\uff0c\uff0e\uff61\uff64\ufe50-\ufe52]/;
const LETTER = /^[\p{L}\p{N}]/u;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

export interface Line {
  /** Px of its last character that stand past the end of its room (`hanging-punctuation`). */
  hang?: number;
  /** UTF-16 range of the paragraph text on this line, trailing space excluded. */
  start: number;
  end: number;
  /** Natural width of what is on the line, in px. */
  natural: number;
  /** Number of inter-word spaces on the line. */
  spaces: number;
  /** Extra px per space to fill the line (negative: shrink). 0 on the last line. */
  wordSpacing: number;
  /** Adjustment ratio as Knuth and Plass define it. */
  ratio: number;
  last: boolean;
  /** The line ends at a forced break (<br>): set at natural width, like a last line. */
  forced?: boolean;
  /** Beside a float: how far from the block's left edge its room starts, and how wide it is. Missing: all of the block's width. */
  room?: { left: number; width: number };
  /** It starts this far in, px, after the opening word on the first (`--pagehtml-opening-word`). Its `room` says it too. */
  hung?: number;
  /** Its tabs in order. The spaces that `spaces` counts and `wordSpacing` fills are those after the last. */
  tabs?: LineTab[];
  /** It ends inside a word, with a hyphen this wide that is not in the text. */
  hyphen?: number;
  /** Px added after each of its letters (`text-justify: inter-character`, `--pagehtml-word-space-max`). */
  letterSpacing?: number;
  /** Kashidas put into its words: before which character, and how many. */
  kashida?: { at: number; n: number }[];
  /** Which of its letters are drawn by the wide ones of their font, in order. */
  wide?: number[];
}

/** The px added to a space at an offset of a line. */
export const spaceAdded = (line: Line, at: number): number => (line.tabs?.length && at < line.tabs[line.tabs.length - 1].at ? 0 : line.wordSpacing);

export interface BreakOptions {
  width: number;
  /** Of the first lines, each another width: the lines after them are `width` wide. */
  first?: readonly number[];
  /** Spaces keep their width: a line fits at its natural width (a margin box, as CSS sets it). */
  noShrink?: boolean;
  /** A word wider than a line may be broken in it. Not beside a float: it goes under it. */
  resorts?: boolean;
  /** Largest ratio accepted in the first pass (TeX's tolerance ~ 100·r³). */
  tolerance?: number;
  linePenalty?: number;
  /** ParagraphSpec.hyphenLimit; `streak`: how many lines before these end in a parted word. */
  limit?: ParagraphSpec['hyphenLimit']; streak?: number;
  fitnessDemerit?: number;
  flaggedDemerit?: number;
  /** A last line shorter than this costs more, the shorter the more; not where it is the only one, or comes after a forced break. */
  lastMin?: number;
  /** So many lines, no more and no less. */
  count?: number;
}

interface Node {
  position: number;
  line: number;
  fitness: number;
  totalWidth: number;
  totalStretch: number;
  totalShrink: number;
  demerits: number;
  /** Lines one after another that end in a parted word, up to this one. */
  streak: number;
  previous: Node | null;
}

const fitnessClass = (r: number) => (r < -0.5 ? 0 : r <= 0.5 ? 1 : r <= 1 ? 2 : 3);

/** What a last line of no length would cost: as much as eight lines whose spaces are half as wide again. What such a line may be is held by `longerLast`. */
const SHORT_LAST = 100000;

/** Knuth and Plass, "Breaking Paragraphs into Lines" (1981), with one line width but for the first lines. */
export function knuthPlass(items: Item[], opts: BreakOptions): number[] | null {
  const first = opts.first ?? [], n = first.length;
  const tolerance = opts.tolerance ?? 2;
  const linePenalty = opts.linePenalty ?? 10;
  const fitnessDemerit = opts.fitnessDemerit ?? 100;
  const flaggedDemerit = opts.flaggedDemerit ?? 100;

  let active: Node[] = [{ position: 0, line: 0, fitness: 1, totalWidth: 0, totalStretch: 0, totalShrink: 0, demerits: 0, streak: opts.streak ?? 0, previous: null }];
  const maxParts = opts.limit?.lines;
  let sumW = 0;
  let sumY = 0;
  let sumZ = 0;

  const ratioFor = (a: Node, i: number) => {
    const it = items[i], width = a.line < n ? first[a.line] : opts.width;
    let w = sumW - a.totalWidth + (it.type === 'penalty' ? it.width : it.type === 'glue' ? -(it.past ?? 0) : 0);
    if (w < width) {
      const y = sumY - a.totalStretch;
      return y > 0 ? (width - w) / y : INF;
    }
    if (w > width) {
      if (opts.noShrink) return -INF;
      const z = sumZ - a.totalShrink;
      return z > 0 ? (width - w) / z : -INF;
    }
    return 0;
  };

  // Totals after a break at i: skip the glue and non-forced penalties that follow.
  const totalsAfter = (i: number) => {
    let w = sumW, y = sumY, z = sumZ;
    const at = items[i];
    if (at.type === 'penalty' && at.after) w -= at.after;
    for (let k = i; k < items.length; k++) {
      const it = items[k];
      if (it.type === 'glue') { w += it.width; y += it.stretch; z += it.shrink; }
      else if (it.type === 'box' || (it.type === 'penalty' && it.penalty === -INF && k > i)) break;
    }
    return { w, y, z };
  };

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const legal = it.type === 'penalty' ? it.penalty < INF : it.type === 'glue' && i > 0 && items[i - 1].type === 'box';
    if (legal) {
      const parts = it.type === 'penalty' && it.hyphen;
      // Of the ways to end a line here, the best of each fitness; among the first lines, of each line too: what comes after it is not as wide.
      const best: (Node & { ratio: number } | null)[] = Array(4 * (n + 1)).fill(null);
      const keep: Node[] = [];
      for (const a of active) {
        if (opts.count && a.line >= opts.count) continue;
        const r = ratioFor(a, i);
        const forced = it.type === 'penalty' && it.penalty === -INF;
        if (r < -1 || forced) {
          // Deactivate; still a candidate if feasible.
        } else keep.push(a);
        if (r >= -1 && r <= tolerance && !(parts && maxParts && a.streak >= maxParts)) {
          const p = it.type === 'penalty' ? it.penalty : 0;
          const badness = 100 * Math.abs(r) ** 3;
          let d = p >= 0 ? (linePenalty + badness) ** 2 + p * p : p > -INF ? (linePenalty + badness) ** 2 - p * p : (linePenalty + badness) ** 2;
          const prevItem = items[a.position];
          if (it.type === 'penalty' && it.flagged && prevItem?.type === 'penalty' && prevItem.flagged) d += flaggedDemerit;
          const c = fitnessClass(r);
          if (Math.abs(c - a.fitness) > 1) d += fitnessDemerit;
          if (opts.lastMin && i === items.length - 1 && a.line > 0 && !(prevItem?.type === 'penalty' && prevItem.penalty === -INF)) d += SHORT_LAST * Math.max(0, 1 - (sumW - a.totalWidth + (it.type === 'penalty' ? it.width : 0)) / opts.lastMin);
          d += a.demerits;
          const at = Math.min(a.line + 1, n) * 4 + c;
          if (!best[at] || d < best[at]!.demerits) best[at] = { ...a, demerits: d, fitness: c, ratio: r, previous: a };
        }
      }
      active = keep;
      const t = totalsAfter(i);
      for (const b of best) {
        if (!b) continue;
        active.push({ position: i, line: b.previous!.line + 1, fitness: b.fitness, totalWidth: t.w, totalStretch: t.y, totalShrink: t.z, demerits: b.demerits, streak: parts ? b.previous!.streak + 1 : 0, previous: b.previous });
      }
      if (!active.length) return null;
    }
    if (it.type === 'box') sumW += it.width;
    else if (it.type === 'glue') { sumW += it.width; sumY += it.stretch; sumZ += it.shrink; }
  }
  let bestEnd: Node | null = null;
  for (const a of active) if (a.position === items.length - 1 && (!opts.count || a.line === opts.count) && (!bestEnd || a.demerits < bestEnd.demerits)) bestEnd = a;
  if (!bestEnd) return null;
  const breaks: number[] = [];
  for (let n: Node | null = bestEnd; n && n.previous; n = n.previous) breaks.unshift(n.position);
  return breaks;
}

/** First-fit: as many items on each line as fit at natural width or with shrink. */
export function firstFit(items: Item[], opts: BreakOptions): number[] {
  const breaks: number[] = [];
  // Width and shrink from the line start up to (not including) item i.
  let w = 0, z = 0, candidate = -1, resort = -1;
  // Of parted words: how many lines before this one end in one, and the last place that parts none, with what is up to it.
  const { lines: most = Infinity, zone = 0 } = opts.limit ?? {};
  let streak = opts.streak ?? 0, whole = -1, wholeW = 0;
  let i = 0;
  while (i < items.length) {
    const width = opts.first?.[breaks.length] ?? opts.width;
    const it = items[i];
    const forced = it.type === 'penalty' && it.penalty === -INF;
    const legal = forced || (it.type === 'penalty' ? it.penalty < INF : it.type === 'glue' && i > 0 && items[i - 1].type === 'box');
    const may = opts.resorts && it.type === 'penalty' && !!it.resort;
    if ((may || legal) && candidate < 0 && resort >= 0 && w + (it.type === 'penalty' ? it.width : 0) - (opts.noShrink ? 0 : z) > width) {
      // One word is all there is on the line, and it is wider.
      breaks.push(resort);
      i = resort + 1; w = (items[resort] as { after?: number }).after ?? 0; z = 0; resort = -1; streak = 0;
      continue;
    }
    if (may) resort = i;
    if (legal) {
      if (w + (it.type === 'penalty' ? it.width : it.type === 'glue' ? -(it.past ?? 0) : 0) - (opts.noShrink ? 0 : z) > width && candidate >= 0) {
        // What is up to here does not fit: break at the last place that did, start over after it.
        const parts = (n: number) => { const it = items[n]; return it.type === 'penalty' && !!it.hyphen; };
        if (whole >= 0 && parts(candidate) && (streak >= most || width - wholeW <= zone)) candidate = whole;
        streak = parts(candidate) ? streak + 1 : 0;
        breaks.push(candidate);
        const brk = items[candidate];
        i = candidate + 1;
        while (i < items.length && (items[i].type === 'glue' || (items[i].type === 'penalty' && (items[i] as { penalty: number }).penalty !== -INF))) i++;
        w = brk.type === 'penalty' ? brk.after ?? 0 : 0; z = 0; candidate = whole = -1;
        continue;
      }
      if (forced) {
        breaks.push(i);
        if (i === items.length - 1) break;
        i++; streak = 0;
        w = 0; z = 0; candidate = whole = -1;
        continue;
      }
      candidate = i;
      if (!(it.type === 'penalty' && it.hyphen)) { whole = i; wholeW = w; }
    }
    if (it.type === 'box') w += it.width;
    else if (it.type === 'glue' && it.stretch < INF) { w += it.width; z += it.shrink; }
    i++;
  }
  return breaks;
}

/** Lines from break positions: ranges in the text, natural width, and the space to add. */
export function linesFrom(items: Item[], breaks: number[], full: number, text: string, fillLast = false, first?: readonly number[]): Line[] {
  const lines: Line[] = [];
  let from = 0;
  breaks.forEach((b, n) => {
    const width = first?.[n] ?? full;
    // Skip glue and penalties at the start of a line.
    while (from < b && items[from].type !== 'box') from++;
    const before = n ? items[breaks[n - 1]] : undefined;
    let natural = before?.type === 'penalty' ? before.after ?? 0 : 0, stretch = 0, shrink = 0, spaces = 0;
    let start = -1, end = 0;
    for (let k = from; k < b; k++) {
      const it = items[k];
      if (it.type === 'box') {
        natural += it.width;
        if (it.end > it.start) { if (start < 0) start = it.start; end = it.end; }
      } else if (it.type === 'glue') {
        if (it.stretch >= INF) continue;
        natural += it.width; stretch += it.stretch; shrink += it.shrink; spaces++;
      }
    }
    const brk = items[b];
    let hang = 0;
    if (brk.type === 'glue' && brk.past) { natural -= brk.past; hang = brk.past; }
    if (brk.type === 'penalty') {
      natural += brk.width;
      hang = brk.past ?? 0;
      // A stop hangs when the line has no room for it.
      if (brk.hang) { if (natural - brk.width <= width + 1e-6) natural -= brk.width; else hang = -brk.width; }
    }
    // Trailing glue inside the range (before a penalty break) does not count.
    for (let k = b - 1; k >= from && items[k].type === 'glue'; k--) {
      const g = items[k] as Extract<Item, { type: 'glue' }>;
      if (g.stretch >= INF) continue;
      natural -= g.width; stretch -= g.stretch; shrink -= g.shrink; spaces--;
    }
    const last = n === breaks.length - 1;
    const forced = !last && brk.type === 'penalty' && brk.penalty === -INF;
    const natWidth = (last || forced) && !fillLast;
    const gap = width - natural;
    const ratio = gap >= 0 ? (stretch > 0 ? gap / stretch : 0) : shrink > 0 ? gap / shrink : -INF;
    lines.push({
      start: start < 0 ? (lines.length ? lines[lines.length - 1].end : 0) : start,
      end: start < 0 ? (lines.length ? lines[lines.length - 1].end : 0) : end,
      natural,
      spaces,
      wordSpacing: natWidth && gap >= 0 ? 0 : spaces > 0 ? gap / spaces : 0,
      ratio: natWidth && gap >= 0 ? 0 : ratio,
      last,
      ...(hang ? { hang } : {}),
      ...(forced ? { forced } : {}),
      ...(brk.type === 'penalty' && brk.hyphen ? { hyphen: brk.sign ?? brk.width } : {}),
    });
    from = b + 1;
  });
  void text;
  return lines;
}

/** How many of the lines up to the end of these, one after another, end in a parted word. */
const streakOf = (lines: Line[]) => { let n = 0; for (let k = lines.length - 1; k >= 0 && lines[k].hyphen !== undefined; k--) n++; return n; };

/** `natural`: first-fit with spaces that do not shrink. */
export type Breaking = 'optimal' | 'first-fit' | 'natural';

/** Break a paragraph: Knuth and Plass, looser if needed, first-fit as the last resort. */
export function breakParagraph(p: ParagraphSpec, shaper: Shaper, width: number, how: Breaking = 'optimal'): Line[] {
  return breakItems(p, shaper, width, how, itemize(p, shaper));
}

/** The widths of the first lines from the one `at` on, where they start after the opening word. A word that takes more than half of its line holds none back. */
function firstLines(p: ParagraphSpec, width: number, at = 0): number[] | undefined {
  const o = p.opening;
  if (!o || at >= o.lines || o.width > width / 2) return undefined;
  return Array.from({ length: o.lines - at }, (_x, k) => (at + k ? width - o.width : width));
}
/** The room of the lines that start after it. */
function hang(p: ParagraphSpec, width: number, lines: Line[], first: number[] | undefined): Line[] {
  first?.forEach((w, k) => { if (w < width && lines[k]) { lines[k].hung = width - w; lines[k].room = { left: (p.dir ?? 'rtl') === 'rtl' ? 0 : width - w, width: w }; } });
  return lines;
}

/** Whether a line this wide is all the width there is, and not what a float left of it. */
export const resorts = (p: ParagraphSpec, width: number): boolean => !!p.breakWords && width >= p.breakWords - 0.5;

function breakItems(p: ParagraphSpec, shaper: Shaper, width: number, how: Breaking, items: Item[], streak = 0, at = 0, beside = false): Line[] {
  if (p.tabs && p.text.includes('\t')) return breakTabs(p, shaper, width, items);
  let breaks: number[] | null = null;
  const limit = p.hyphenLimit, first = firstLines(p, width, at);
  if (how === 'optimal' && !p.letterFill) {
    breaks = knuthPlass(items, { width, first, tolerance: 2, limit, streak }) ?? knuthPlass(items, { width, first, tolerance: 10, limit, streak });
  }
  if (!breaks) breaks = firstFit(items, { width, first, noShrink: how === 'natural' || p.letterFill, limit, streak, resorts: resorts(p, width) });
  const lines = linesFrom(items, breaks, width, p.text, p.fillLast, first);
  return hang(p, width, p.lastMin ? longerLast(p, width, how, items, lines, { width, first, limit, streak }, beside) : lines, first);
}

/** How loose a line may be made for the sake of the last one: spaces half as wide again (`spaceGlue`). */
const LOOSE = 1;
/** Beside a shape the lines before these have been set as they come: the end of the paragraph alone is broken again. */
const TAIL = 4;
/**
 * `--pagehtml-last-line-min`: lines whose last one is too short are broken again, all of them at once, at a price for
 * a short one. What comes out is taken when the last is longer, there are no more lines, and none is looser
 * for it: neither one that was not loose, nor more than were.
 */
function longerLast(p: ParagraphSpec, width: number, how: Breaking, items: Item[], lines: Line[], opts: BreakOptions, beside: boolean): Line[] {
  const n = lines.length, last = lines[n - 1], lastMin = Math.min(p.lastMin!, width);
  if (n < 2 || last.natural >= lastMin || lines[n - 2].forced) return lines;
  // The words after the last <br> alone: what is before it has nothing to give.
  let from = beside ? Math.max(0, n - TAIL) : 0;
  for (let k = n - 2; k >= from; k--) if (lines[k].forced) from = k + 1;
  const kept = lines.slice(0, from), s = itemAfter(items, kept), rest = from ? restOf(items, s) : items, first = opts.first?.slice(from);
  const old = lines.slice(from), most = Math.max(LOOSE, worst(old, width));
  const breaks = knuthPlass(rest, { ...opts, first, streak: from ? streakOf(kept) : opts.streak, tolerance: Math.min(most, 10), noShrink: how === 'natural' || p.letterFill, lastMin });
  if (!breaks) return lines;
  const out = linesFrom(rest, breaks, width, p.text, p.fillLast, first);
  return out.length <= old.length && out[out.length - 1].natural > last.natural + 0.5 && loose(out) <= loose(old) && worst(out, width) <= most + 1e-6 ? [...kept, ...out] : lines;
}
/** How loose the loosest line is that is filled, and how many are loose. */
const filled = (all: Line[]) => all.filter((l, i) => i < all.length - 1 && !l.forced);
const worst = (all: Line[], width: number) => Math.max(0, ...filled(all).map((l) => (l.spaces ? l.ratio : l.natural < width - 0.5 ? INF : 0)));
const loose = (all: Line[]) => filled(all).filter((l) => l.ratio > LOOSE).length;

/**
 * The paragraph in a line more or a line less than `lines`, for the page it is on (`--pagehtml-facing-pages`): null where that
 * takes a line looser than the loosest there was, or more loose ones, or leaves a short word alone on the last.
 */
export function resized(p: ParagraphSpec, shaper: Shaper, width: number, how: Breaking, lines: Line[], by: 1 | -1): Line[] | null {
  if (p.tabs && p.text.includes('\t')) return null;
  const count = lines.length + by, most = Math.max(LOOSE, worst(lines, width)), last = lines[lines.length - 1].natural, lastMin = Math.min(p.lastMin ?? 3 * p.style.size, width);
  // Most paragraphs have not the room: what their spaces can give at the very most says so without breaking them (a quarter over, for spaces in other letters).
  if (!p.opening) {
    const space = shaper.width(' ', p.style) * 1.25, spaces = lines.reduce((a, l) => a + l.spaces + 1, 0), text = lines.reduce((a, l) => a + l.natural, 0) + lines.length * space;
    if (by > 0 ? text + (spaces * space * Math.min(most, 10)) / 2 < (count - 1) * width + Math.min(last, lastMin) : text - spaces * space * (1 - (p.spaceMin ?? 2 / 3)) - count * space > count * width) return null;
  }
  const items = itemsOf(p, shaper), own = firstLines(p, width), first = Array.from({ length: count }, (_x, k) => own?.[k] ?? width);
  const breaks = knuthPlass(items, { width, first, count, limit: p.hyphenLimit, tolerance: Math.min(most, 10), noShrink: how === 'natural' || p.letterFill, lastMin });
  if (!breaks) return null;
  const out = linesFrom(items, breaks, width, p.text, p.fillLast, first);
  return loose(out) <= loose(lines) && worst(out, width) <= most + 1e-6 && out[out.length - 1].natural >= Math.min(last, lastMin) - 0.01 ? hang(p, width, out, first) : null;
}

/** The items of a paragraph that is broken again and again, line after line beside a shape. */
const itemized = new WeakMap<ParagraphSpec, Item[]>();
const itemsOf = (p: ParagraphSpec, shaper: Shaper): Item[] => { let hit = itemized.get(p); if (!hit) itemized.set(p, (hit = itemize(p, shaper))); return hit; };

/**
 * A paragraph that goes on in a column of another width: the lines `kept`
 * stay, and what comes after them breaks as a paragraph of that width does.
 */
export function breakOn(p: ParagraphSpec, shaper: Shaper, width: number, how: Breaking, kept: Line[], beside = false): Line[] {
  if (!kept.length) return breakItems(p, shaper, width, how, itemsOf(p, shaper), 0, 0, beside);
  const items = itemsOf(p, shaper), end = kept[kept.length - 1].end, s = itemAfter(items, kept);
  const rest = breakItems(p, shaper, width, how, restOf(items, s), streakOf(kept), kept.length, beside);
  // An empty line starts where the one before it ends.
  for (const l of rest) { if (l.end > 0) break; l.start = l.end = end; }
  return [...kept.map((l) => (l.last ? { ...l, last: false } : l)), ...rest];
}

/** The item the line after these starts at. */
function itemAfter(items: Item[], kept: Line[]): number {
  if (!kept.length) return 0;
  const end = kept[kept.length - 1].end;
  let s = 0;
  items.forEach((it, i) => { if (it.type === 'box' && it.end > it.start && it.end <= end) s = i + 1; });
  // Line feeds one after another: a line of its own for each.
  const isForced = (it: Item | undefined) => it?.type === 'penalty' && it.penalty === -INF;
  let feeds = 0;
  for (let k = kept.length - 1; k >= 0 && kept[k].end === end && kept[k].forced; k--) feeds++;
  for (; feeds > 0 && s < items.length - 1; s++) if (isForced(items[s])) feeds--;
  while (s < items.length - 1 && items[s].type !== 'box' && !isForced(items[s])) s++;
  return s;
}

/** Where a paragraph goes on, line by line: the item its next line starts at, which line that is, and how many before it end in a parted word. */
export interface LineStart { item: number; line: number; streak: number }
export const startAfter = (p: ParagraphSpec, shaper: Shaper, kept: Line[]): LineStart => ({ item: itemAfter(itemsOf(p, shaper), kept), line: kept.length, streak: streakOf(kept) });
/** One line of a paragraph, as `breakOn` makes it first-fit, and where the next one starts; null: it was the last. Nothing past the line is looked at. */
export function lineAt(p: ParagraphSpec, shaper: Shaper, width: number, how: Breaking, from: LineStart): { line: Line; next: LineStart | null } {
  const items = itemsOf(p, shaper), isForced = (it: Item | undefined) => it?.type === 'penalty' && it.penalty === -INF;
  let to = from.item, w = 0, breaks: number[] = [], own: Item[] = [];
  const first = firstLines(p, width, from.line);
  // Twice what the line holds, up to a word's end; more, for a word longer than that.
  for (let more = width * 2 + 50; !breaks.length; more *= 4) {
    while (to < items.length && !(w > more && items[to].type === 'glue')) { const it = items[to++]; if (it.type === 'box') w += it.width; if (isForced(it) && to > from.item) break; }
    // The width of the rest of a parted word is told by the item before it.
    const rest = items.slice(Math.max(0, from.item - 1), to);
    own = from.item ? restOf(rest, 1) : rest;
    breaks = firstFit(own, { width, first, noShrink: how === 'natural' || p.letterFill, limit: p.hyphenLimit, streak: from.streak, resorts: true });
    if (to >= items.length) break;
  }
  const [line] = hang(p, width, linesFrom(own, breaks.length > 1 ? breaks.slice(0, 2) : to < items.length ? [breaks[0], breaks[0]] : breaks, width, p.text, p.fillLast, first), first);
  const b = from.item + breaks[0], forced = isForced(items[b]);
  if (b >= items.length - 1) return { line, next: null };
  let next = b + 1;
  while (next < items.length - 1 && items[next].type !== 'box' && !isForced(items[next])) next++;
  return { line: { ...line, last: false, ...(forced ? { forced } : {}) }, next: { item: next, line: from.line + 1, streak: line.hyphen !== undefined ? from.streak + 1 : 0 } };
}

/** The items from one on. The rest of a word a line parted is as wide as it is alone. */
function restOf(items: Item[], s: number): Item[] {
  const rest = items.slice(s), first = rest[0], brk = items[s - 1];
  if (first?.type === 'box' && brk?.type === 'penalty' && brk.after) rest[0] = { ...first, width: first.width + brk.after };
  return rest;
}

/**
 * Typing: the lines before `from` stay as they are, and the rest of the
 * paragraph, from the first box at or after `from`, breaks line by line (first-fit), so a
 * line already set never moves while the user types after it. `from` is where the first
 * line not kept starts.
 */
export function breakRest(p: ParagraphSpec, shaper: Shaper, width: number, how: Breaking, kept: Line[], from: number): Line[] {
  const items = itemize(p, shaper);
  if (!kept.length || from <= 0 || (p.tabs && p.text.includes('\t'))) return breakParagraph(p, shaper, width, how);
  // The first item of the rest: a box that starts at `from` or later (the indent box starts at 0).
  let s = 0;
  while (s < items.length && !(items[s].type === 'box' && (items[s] as { start: number }).start >= from)) s++;
  if (s >= items.length) return breakParagraph(p, shaper, width, how);
  // A word parted here before may not be any more.
  if ((items[s] as { start: number }).start !== from) return breakParagraph(p, shaper, width, how);
  const rest = restOf(items, s);
  const first = firstLines(p, width, kept.length), breaks = firstFit(rest, { width, first, noShrink: how === 'natural' || p.letterFill, limit: p.hyphenLimit, streak: streakOf(kept), resorts: resorts(p, width) });
  return [...kept, ...hang(p, width, linesFrom(rest, breaks, width, p.text, p.fillLast, first), first)];
}

