// What fills a justified line besides its spaces: room between the letters
// (`text-justify: inter-character`), kashidas in Arabic words (`--pagehtml-kashida`), wide Hebrew letters
// (`--pagehtml-wide-letters`), and room between
// the letters of a line whose spaces would be too wide (`--pagehtml-word-space-max`). A line filled
// between letters breaks where its spaces are as they are; the others move no break.
import { gapsOf, measure, pieces, type Line, type ParagraphSpec } from './linebreak';
import type { Shaper, TextStyle } from './shape';
import { contextScript, isJoined } from './shape';

const KASHIDA = '\u0640';
/** The letters Unicode has a wide one of. */
export const WIDE: Readonly<Record<string, string>> = { א: '\ufb21', ד: '\ufb22', ה: '\ufb23', כ: '\ufb24', ל: '\ufb25', ם: '\ufb26', ר: '\ufb27', ת: '\ufb28' };
const variants = new WeakMap<TextStyle, Map<number, TextStyle>>();
/** A style with this much more after each letter. */
function spaced(t: TextStyle, by: number): TextStyle {
  if (t.image) return t;
  let of = variants.get(t);
  if (!of) variants.set(t, (of = new Map()));
  let s = of.get(by);
  if (!s) { if (of.size > 400) of.clear(); of.set(by, (s = { ...t, spacing: (t.spacing ?? 0) + by, key: `${t.key}|+${by}` })); }
  return s;
}

const drawn = new WeakMap<Line, { by: number; of: ParagraphSpec; spec: ParagraphSpec }>();
/** A paragraph as this line of it is measured and drawn. */
export function specOf(p: ParagraphSpec, line: Line): ParagraphSpec {
  const by = line.letterSpacing;
  if (!by) return p;
  const hit = drawn.get(line);
  if (hit && hit.by === by && hit.of.text === p.text && hit.of.style === p.style && hit.of.runs?.length === p.runs?.length && (p.runs ?? []).every((r, i) => r.style === hit.of.runs![i].style)) return hit.spec;
  const spec = spread(p, by);
  drawn.set(line, { by, of: p, spec });
  return spec;
}
const spread = (p: ParagraphSpec, by: number): ParagraphSpec => ({ ...p, style: spaced(p.style, by), runs: p.runs?.map((r) => ({ ...r, style: spaced(r.style, by) })) });

/** text[a, b) with the kashidas and the wide letters of its line, and where each of its characters stands in the text. */
export function withKashidas(text: string, a: number, b: number, line: Line): { text: string; at: (i: number) => number } | null {
  const on = line.kashida?.filter((k) => k.at > a && k.at < b);
  const wide = line.wide?.some((k) => k >= a && k < b) ? new Set(line.wide) : null;
  if (!on?.length && !wide) return null;
  let out = '', from = a;
  const at: number[] = [];
  const put = (z: number) => { for (let i = from; i < z; i++) { out += wide?.has(i) ? WIDE[text[i]] : text[i]; at.push(i - a); } from = z; };
  // A kashida belongs to the letter it goes out of.
  for (const k of on ?? []) { put(k.at); for (let n = 0; n < k.n; n++) { out += KASHIDA; at.push(-1); } }
  put(b);
  return { text: out, at: (i) => { while (at[i] === -1) i--; return at[i] ?? b - a; } };
}

/** Fill the lines of a justified paragraph, once they are broken. `width`: of the lines that say no other. */
export function fill(p: ParagraphSpec, shaper: Shaper, width: number, lines: Line[]) {
  if (!p.letterFill && !p.kashida && !p.wideLetters && !p.spaceMax) return;
  lines.forEach((line, i) => {
    if (line.tabs || line.end <= line.start || line.letterSpacing !== undefined || line.kashida || line.wide || ((line.last || line.forced) && !p.fillLast)) return;
    const W = (line.room?.width ?? width) - (i === 0 ? p.indent : 0) - (line.hyphen ?? 0);
    if (p.letterFill) { letters(p, shaper, W, line); return; }
    if (!(line.wordSpacing > 0)) return;
    const gap = line.wordSpacing * line.spaces;
    if (p.kashida) kashidas(p, shaper, line);
    if (p.wideLetters) widen(p, shaper, line);
    // What its kashidas and its wide letters took is no more its spaces' to fill.
    if (p.spaceMax) eased(p, shaper, line.natural + line.wordSpacing * line.spaces - (i === 0 ? p.indent : 0) - (line.hyphen ?? 0), line, p.spaceMax, gap - line.wordSpacing * line.spaces);
  });
}

/** The space after the letter at the right end of a line stands past its edge: unless it is one that joins, which has none, or a hyphen stands there. */
export function hangs(p: Pick<ParagraphSpec, 'text' | 'dir'>, line: Line): boolean {
  const at = (p.dir ?? 'rtl') === 'rtl' ? line.start : line.end - 1;
  return line.hyphen === undefined && !isJoined(p.text, at, contextScript(p.text, at));
}

/** How wide the text of a line is with next to nothing between its letters, and how many of them take room. */
function spreadable(p: ParagraphSpec, shaper: Shaper, line: Line): { own: number; n: number; gaps: number } {
  // Letters with room between them have no ligatures: measured as they will be, with next to nothing.
  const at = (by: number) => { const s = spread(p, by); let w = -(line.hang ?? 0) - (gapsOf(s)?.get(line.end - 1) ?? 0); for (const [a, b] of parts(p.text, line)) w += measure(s, shaper, a, b); return w; };
  const own = at(1e-6), n = Math.round((at(1.000001) - own));
  // The last letter has none after it that is seen: the line ends with the letter.
  return { own, n, gaps: hangs(p, line) ? n - 1 : n };
}

/**
 * A line whose spaces would be wider than `word` has room put after its letters, no more than
 * `letter` each, until they are that wide or the letters have all they may; what is left stays
 * with the spaces. `W`: of its text; `drawn`: what its kashidas and wide letters took.
 */
function eased(p: ParagraphSpec, shaper: Shaper, W: number, line: Line, { word, letter }: NonNullable<ParagraphSpec['spaceMax']>, drawn: number) {
  if (!line.spaces) return;
  let space = 0;
  for (const [a, b] of parts(p.text, line)) if (b === a + 1 && (p.text[a] === ' ' || p.text[a] === '\u00a0')) space += measure(p, shaper, a, b);
  space /= line.spaces;
  if (space + line.wordSpacing <= word + 1e-6) return;
  const { own, gaps } = spreadable(p, shaper, line), room = W - own - drawn;
  // The room after a space is part of it: only the others make it less wide.
  const wanted = gaps > line.spaces ? (room - (word - space) * line.spaces) / (gaps - line.spaces) : 0;
  const by = Math.floor(Math.min(letter, wanted, room / gaps) * 60) / 60;
  if (!(by > 0)) return;
  line.letterSpacing = by;
  line.wordSpacing = (room - by * gaps) / line.spaces;
}

function letters(p: ParagraphSpec, shaper: Shaper, W: number, line: Line) {
  const { own, n, gaps } = spreadable(p, shaper, line);
  // Firefox keeps a length in sixtieths of a px: what is left over goes to the spaces.
  const exact = (W - own) / gaps, by = line.spaces > 0 ? Math.floor(exact * 60) / 60 : exact;
  if (n < 2 || !(by > 0)) return;
  line.letterSpacing = by;
  line.wordSpacing = line.spaces > 0 ? (W - own - by * gaps) / line.spaces : 0;
}
/** Words and spaces, each measured alone as the line is. */
function* parts(text: string, line: Line): Generator<[number, number]> {
  for (let a = line.start; a < line.end;) {
    let b = a + 1;
    if (text[a] !== ' ' && text[a] !== '\u00a0') while (b < line.end && text[b] !== ' ' && text[b] !== '\u00a0') b++;
    yield [a, b];
    a = b;
  }
}

/** How much wider the wide one of a letter is in its font, px. 0: it has none, or one as wide as the letter. */
export function widerBy(letter: string, style: TextStyle, shaper: Shaper): number {
  const face = style.image ? -1 : style.stack.faceOf(WIDE[letter].charCodeAt(0));
  if (face < 0 || face !== style.stack.faceOf(letter.charCodeAt(0))) return 0;
  const more = shaper.width(WIDE[letter], style, 'Hebr') - shaper.width(letter, style, 'Hebr');
  return more < style.size * 0.05 ? 0 : more;
}
/** How wide a space of a line may be, of its own width, before a letter is drawn wide. */
const WIDE_FROM = 1.5;
/**
 * Hebrew letters drawn by the wide ones of their font, from the end of the line to its start, no
 * more than one in a word, until its spaces are no wider than half as much again as they are. A
 * letter with a point or an accent stays: where they stand on the wide one no font says.
 */
function widen(p: ParagraphSpec, shaper: Shaper, line: Line) {
  const all = [...parts(p.text, line)], spaces = all.filter(([a, b]) => b === a + 1 && (p.text[a] === ' ' || p.text[a] === '\u00a0'));
  if (!spaces.length) return;
  const own = spaces.reduce((n, [a, b]) => n + measure(p, shaper, a, b), 0) / spaces.length, wide: number[] = [];
  let gap = line.wordSpacing * line.spaces;
  for (const [a, b] of all.reverse()) {
    if (gap / line.spaces <= own * (WIDE_FROM - 1) + 1e-6) break;
    for (let k = b - 1; k >= a; k--) {
      const as = WIDE[p.text[k]];
      if (!as || MARK.test(p.text[k + 1] ?? '')) continue;
      const more = widerBy(p.text[k], pieces(p, k, k + 1)[0][2], shaper);
      if (!more || more > gap) continue;
      wide.unshift(k);
      gap -= more;
      break;
    }
  }
  if (wide.length) { line.wide = wide; line.wordSpacing = gap / line.spaces; }
}

const SHARE = { low: 0.3, medium: 0.6, high: 1 };
/** Letters that join the one after them, and those that join only the one before. */
const DUAL = /[\u0626\u0628\u062a-\u062e\u0633-\u063f\u0641-\u0647\u0649\u064a\u066e\u066f\u0678-\u0687\u069a-\u06bf\u06c1\u06c2\u06cc\u06ce\u06d0\u06d1\u06fa-\u06fc\u06ff]/, RIGHT = /[\u0622-\u0625\u0627\u0629\u062f-\u0632\u0648\u0671-\u0673\u0675-\u0677\u0688-\u0699\u06c0\u06c3-\u06cb\u06cd\u06cf\u06d2\u06d3\u06d5\u06ee\u06ef]/;
const MARK = /\p{M}/u;

/**
 * Where a word is drawn out: at one place, the best it has, in the order Windows gives them
 * (after seen and sad, before a last teh marbuta, heh or dal, before a last alef, tah, lam or
 * kaf, before a last reh or yeh whose own letter before it is a middle beh, before a last waw,
 * ain, qaf or feh, before any other last letter). Null: its letters do not join.
 */
export function kashidaPlace(word: string): number | null {
  if (word.includes(KASHIDA)) return null;
  const at: number[] = [];
  for (let i = 0; i < word.length; i++) if (!MARK.test(word[i])) at.push(i);
  let best = 9, place = -1;
  for (let k = 0; k + 1 < at.length; k++) {
    const c = word[at[k]], next = word[at[k + 1]], after = word[at[k + 2]] ?? '', before = word[at[k - 1]] ?? '';
    if (!DUAL.test(c) || !(DUAL.test(next) || RIGHT.test(next))) continue;
    // Lam and alef are one letter.
    if (c === '\u0644' && /[\u0622\u0623\u0625\u0627]/.test(next)) continue;
    const ends = !(DUAL.test(after) || RIGHT.test(after)) || RIGHT.test(next);
    const rank = /[\u0633-\u0636]/.test(c) ? 1
      : ends && /[\u0629\u0647\u062f\u0630]/.test(next) ? 2
        : ends && /[\u0622\u0623\u0625\u0627\u0637\u0638\u0644\u0643\u06a9\u06af]/.test(next) ? 3
          : ends && /[\u0631\u0632\u064a\u0649\u06cc]/.test(next) && /[\u0628\u062a\u062b\u0646\u064a\u0626]/.test(c) && DUAL.test(before) ? 4
            : ends && /[\u0648\u0639\u063a\u0642\u0641]/.test(next) ? 5 : ends ? 6 : 7;
    if (rank <= best) { best = rank; place = at[k + 1]; }
  }
  return place < 0 ? null : place;
}

function kashidas(p: ParagraphSpec, shaper: Shaper, line: Line) {
  const { text } = p, gap = line.wordSpacing * line.spaces, on: { at: number; n: number; one: number; a: number; b: number; style: TextStyle }[] = [];
  for (const [a, b] of parts(text, line)) for (const [s, e, style] of pieces(p, a, b)) {
    const k = kashidaPlace(text.slice(s, e));
    if (k === null || style.image || style.spacing) continue;
    // Of the font of the letters, or not at all.
    const face = style.stack.faceOf(0x640);
    if (face < 0 || face !== style.stack.faceOf(text.charCodeAt(s + k))) continue;
    const one = shaper.width(KASHIDA, style, contextScript(text, s));
    if (one > 0.5) on.push({ at: s + k, n: 0, one, a: s, b: e, style });
  }
  let room = gap * SHARE[p.kashida!];
  for (let more = on.length > 0; more;) { more = false; for (const k of on) if (k.one <= room) { k.n++; room -= k.one; more = true; } }
  const put = on.filter((k) => k.n);
  if (!put.length) return;
  let more = 0;
  // A word may be drawn a little wider than its letters and its kashidas: then one of them goes.
  for (;;) {
    line.kashida = put.filter((k) => k.n).map(({ at, n }) => ({ at, n }));
    if (!line.kashida.length) { delete line.kashida; return; }
    more = 0;
    for (const k of put) if (k.n) more += shaper.width(withKashidas(text, k.a, k.b, line)!.text, k.style) - shaper.width(text.slice(k.a, k.b), k.style);
    if (more <= gap) break;
    put.reduce((a, k) => (k.n >= a.n ? k : a)).n--;
  }
  line.wordSpacing = (gap - more) / line.spaces;
}
