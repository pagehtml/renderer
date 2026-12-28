// Lines and pages. Each block is broken into lines once per text version: a line's width
// depends only on the column, never on the page, so a block's lines do not change when
// it moves to another page. Pagination then only sums line heights and applies the rules
// (orphans, widows, a heading kept with what follows, a page break before a chapter).
// After an edit, pagination restarts a page before the edited block and stops as soon as
// a new page starts where an old one did: the rest of the old pages are kept as they are.
import { FontStack, type FontLibrary } from './fonts';
import { callsOf, lineAt, startAfter, type LineStart, breakOn, breakParagraph, breakRest, resized, contentWidths, hangsAt, itemize, OPENS, measure, paragraphLevels, runAt, type Reading, type Breaking, type Line, type ParagraphSpec, type ParagraphTabs, type StyledRange } from './linebreak';
import { fill } from './justify';
import { breakTabs, nextStop } from './tabs';
import { cleanNumbers } from '../../document/src/serialize';
import { featuresOf } from '../../document/src/letters';
import { treeOf } from '../../document/src/fonts';
import { noteLine, type NoteArea, type NoteAreas } from '../../document/src/page';
import { readingOf, readingsIn } from '../../document/src/ruby';
import { imageBox, shapeIn, isPlain, mathImage, type ImageBox } from '../../document/src/image';
import { type MathEl } from '../../document/src/math';
import { pathSteps, pathWalk, readSvg, svgText, svgUrl, type Step, type SvgShape, type SvgText } from '../../document/src/svg';
import { plainColor } from '../../document/src/theme';
import { sameLook, shareOf, type Sides2, type Hanging, type TablePos, type Block, type BlockBox, type BlockFormat, type BlockType, type Doc, type InlineImage, type InlineStyle, type MultiCol, type Place, type TabStop } from '../../document/src/model';
import { type Steps } from '../../document/src/steps';

/** The stack of an image's style: it draws no glyph. */
/** What the lines beside a float see of it, `width` being its margin box's. */
const seenOf = (f: { shapeTop?: number; shapeSides?: Sides2; both?: true }, width: number): Seen => ({
  ...(f.shapeTop ? { shapeTop: f.shapeTop } : {}), ...(f.shapeSides ? { sides: [shareOf(f.shapeSides.left, width), width - shareOf(f.shapeSides.right, width)] as const } : {}), ...(f.both ? { both: true as const } : {}),
});
const EMPTY_STACK = new FontStack([]);
import { contextScript, type Shaper, type TextStyle } from './shape';
import { Flow, type Placed, type Seen } from './floats';
import { MathSetter } from './math';
import { type Fit, fitted } from './fit';
import { rootTable, Tables, turnedPads, type Turn, type CellPiece, type PageBox, type TableBox } from './table';

export interface BlockStyle {
  text: TextStyle;
  /** Line height in px. */
  lineHeight: number;
  indent: number;
  marginBefore: number;
  /** What of marginBefore stays at the top of a page after a forced break. Missing: all of it. */
  marginBeforeOwn?: number;
  marginAfter: number;
  align: 'justify' | 'start' | 'end' | 'center';
  /** Distance of the text from the column's left and right edges (margins and padding of the block and its ancestors). */
  insetLeft?: number;
  insetRight?: number;
  /** The block's own border, padding and background. */
  box?: BlockBox;
  marker?: string;
  /** After the marker (a space when missing), whether it opens the first line, and its own style. */
  markerTail?: string;
  markerInside?: true;
  markerText?: TextStyle;
  /** No line is lower than this, px: what a line lacks stands above its text. */
  lineMin?: number;
  lineFit?: number;
  /** The rest of what a paragraph says of its lines, as BlockFormat has it. */
  lineStep?: number;
  /** The grid its baselines stand on: from line to line, and from the top of a row to its baseline, px. */
  grid?: { step: number; base: number };
  letterFill?: true; fillLast?: true; centerLast?: true;
  kashida?: 'low' | 'medium' | 'high';
  wideLetters?: boolean;
  spaceMax?: { word: number; letter: number };
  spaceMin?: number;
  lastMin?: number;
  /** How many lines its first word holds, and how far after it the ones under it start, px (a space of its own, when it does not say). */
  opening?: { lines: number; gap?: number };
  hyphenLimit?: ParagraphSpec['hyphenLimit'];
  eastern?: ParagraphSpec['eastern'];
  breakWords?: true;
  /** Marks that stand past the edge (`hanging-punctuation`). */
  hanging?: Hanging;
  uncounted?: true;
  mirror?: true;
  tabStops?: readonly TabStop[];
  tabSize?: number;
  /** Breaking for justified text: the document may ask for greedy. */
  lineBreaking?: 'optimal' | 'greedy';
  hyphens?: 'auto' | 'none';
  breakBefore?: 'page' | 'left' | 'right';
  /** A forced column break before the block: in columns only. */
  columnBreak?: true;
  /** The page name of the block (`page`): a page that starts with it takes that name's @page rules. */
  pageName?: string;
  /** CSS break-after: avoid. */
  keepWithNext?: boolean;
  /** The `break-inside: avoid` element the block is in, by number. */
  breakInsideAvoid?: number;
  orphans: number;
  widows: number;
}

export interface PageGeometry {
  /** Content box of a page (inside the margins), px. */
  width: number;
  height: number;
  /** The content height of a kind of page, when the first page, or left and right pages, differ. */
  heightOf?: (first: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => number;
  /** The width of the pages of a name, where one has another size of page or other margins. All pages of one name have the same. */
  widthOf?: (name?: string) => number;
  /** The first page is a right page (the page progression is left to right). Default: true. */
  firstRight?: boolean;
  /** The document runs from right to left. */
  rtl?: true;
  /** The page around the content of a kind of page, for what is put on it. Missing: the content itself is the page. */
  /** The text of the pages of a name is written on its side: all of the page is turned, and a table on its side stands there as any other. */
  turnedOf?: (name?: string) => boolean;
  paperOf?: (first: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => Paper;
  /** Where the text stands in the height of a kind of page. Missing: at the top. */
  /** What is above the footnotes of a page; missing: NOTE_AREA. */
  notesOf?: (first: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => NoteArea | undefined;
  /** The areas its notes stand in, where they are of several kinds (`--pagehtml-note-areas`). */
  areasOf?: (first: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => NoteAreas | undefined;
  /** What stands on the line above the notes, laid out in a column this wide. */
  noteHead?: (main: Layout, area: NoteArea, width: number) => NoteHead | undefined;
  alignOf?: (first: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => 'center' | 'end' | 'justify' | undefined;
  /** A kind of page that ends at one height with the page open beside it (`--pagehtml-facing-pages`). Missing: none does. */
  balanceOf?: (first: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => boolean;
  /** The number of a line depends on the pages before it. */
  counted?: true;
  /** The numbers of footnotes start again on each page: they are written once the pages are known (refs.ts). */
  noteRestart?: true;
}

export interface Rect { x: number; y: number; width: number; height: number }
/** A page and the part of it inside its margins, px from the corner of the content of a layout. */
export interface Paper { page: Rect; margin: Rect }
/**
 * What is put on a page over its text or behind it: a picture, or a
 * box of paragraphs with its lines and its cell. `box` is its border box before its turn.
 */
export interface Overlay { z: number; box: Rect; turn?: number; image?: PlacedFloat; table?: TablePos; slices: Slice[]; cells: PageBox[]; /** What floats in the box. */ inside?: PlacedFloat[] }

export interface Slice {
  block: number; // block id
  from: number; // first line index
  to: number; // one past the last line index
  /** Top of the first line, from the top of the content box, px. */
  y: number;
  /** The head of a table, again on a page the table goes on to: its lines' own page is the first. */
  repeat?: true;
  /** In columns: how far right of the first column the slice's column stands, px. */
  dx?: number;
  /** How far floats moved its first line down from the top of its paragraph, px. */
  down?: number;
  /** Its lines stand on their side, in a cell. */
  turn?: Turn;
}

const turnOf = (t: Turn | undefined, dx: number) => (t ? { turn: { ...t, x: t.x + dx } } : {});

/** A page that starts inside a row group of a table: `line` is 1 + the cut in 1/64 px (Tables.fragment). */
const TABLE_CUT = 64;

/** A place inside a footnote: a block of the note (id) and a line in it. The rest of the note follows from there. */
export interface NotePos { block: number; line: number }

export interface Page {
  /**
   * Where the page starts: the body's block and line, and the footnotes carried over from
   * the page before (the first may be the rest of a note that was split), in order.
   */
  start: { block: number; line: number; notes?: NotePos[]; /** Tables on their side the text went past, which stand on pages of their own from here on: where each starts, or goes on. */ later?: { block: number; line: number; notes?: NotePos[] }[] };
  slices: Slice[];
  /** Footnotes at the foot of the page, in order; y from the top of the content box. */
  notes?: Slice[];
  /** The top of the line drawn above the footnotes, px from the top of the content box. Of several areas: the top of the first. */
  noteRule?: number;
  /** Where they are of several kinds: the areas on the page, with the top of the line above each and where it is across. */
  noteParts?: { name: string; rule: number; x: number; width: number }[];
  /** It holds a table on its side: everything on it stands as on a straight page `width` by `height`, and is drawn turned about a point of the content box. */
  turn?: { deg: 90 | 270; x: number; y: number; width: number; height: number };
  /** A page left empty so that the next starts on the side its first block asks for (break-before: left, right). */
  blank?: true;
  /** It was built as the first page of its name: with that page's height. */
  opens?: true;
  /** It starts inside a paragraph some line of which stands beside a float: its lines follow from those of the page before. */
  shaped?: true;
  /** The first of two open pages that were to end at one height and do not (`unbalanced`). */
  unequal?: Omit<Unbalanced, 'pages'>;
  /** Commentaries stand around its text (`around()` of `--pagehtml-note-areas`). */
  around?: true;
  /** Where in their texts the lines it starts with do: of a document with such pages, whose lines hang on what is beside them. */
  chars?: string;
  /** Restored from checkpoints and not built yet: only `start` (and `blank`) hold. `layout.pageAt(k)` builds it. */
  lazy?: true;
  /** Table cells with a border or a background on the page: x from the column's left, y from the top of the content box. */
  cells?: CellPiece[];
  /** Lines between columns (`column-rule`), as `cells`. */
  rules?: PageBox[];
}

/**
 * Two pages open together that do not end at one height though the file asks it (`--pagehtml-facing-pages: balance`):
 * which, from 0; the one that is short, by how many lines; and what stood in the way: `notes` at the foot of one of
 * them, where a page may `break`, or the `spacing` of the lines of a paragraph made longer or shorter.
 */
export interface Unbalanced { pages: [number, number]; short: number; lines: number; why: 'notes' | 'breaks' | 'spacing' }

/** Where a page starts, and one that was built from there: how low it reaches, the rules its end breaks (`buildPage`), and what goes on. */
type At = { block: number; line: number; notes: NotePos[]; later?: { block: number; line: number; notes: NotePos[] }[] };
interface Made { at: At; page: Page; bottom: number; level: number; next: At | null }

/** Checkpoints (ז4): "PPCK", a format version, the key of what the layout depends on, then each page's start. */
const CHECKPOINT_MAGIC = [0x50, 0x50, 0x43, 0x4b];
const CHECKPOINT_VERSION = 1;

/**
 * The footnote area: the space above the line that
 * separates it from the text, the line, and the space below it, px. The line is a third of
 * the column wide, at the side where lines start.
 */
export const NOTE_AREA = { above: 8 * 96 / 72, rule: 0.5 * 96 / 72, below: 4 * 96 / 72, ruleWidth: 1 / 3 };
/** What stands on the line above the notes: how high it is, and where it starts in the column and ends. */
export interface NoteHead { height: number; x: number; width: number }
/** How far under the top of the area the foot of the line stands, how much of that is the line, and where the notes start. */
interface NoteRoom { above: number; rule: number; sep: number; columns?: { count: number; gap: number }; /** Areas of several kinds, from the top: each row's cells stand side by side. `sep` is then nothing, and each has its own. */ rows?: NoteCell[][] }
/** An area of notes of one kind, `width` wide at `x` in the content. */
interface NoteCell { name: string; x: number; width: number; room: NoteRoom; line: number }
const NOTE_ROOM: NoteRoom = { above: NOTE_AREA.above, rule: NOTE_AREA.rule, sep: NOTE_AREA.above + NOTE_AREA.below };

/** How much of a row a line on the grid may reach out of its rows, above or below. */
const GRID_OVER = 0.25;

/** A note, or the start of one, that an area has to hold: up to its first good split (`least`), or its first `keep` lines; all of it when neither is said. */
interface NoteShare { pos: NotePos; least?: boolean; keep?: number }
/** A row of the notes: a line, or lines of several notes that share it (`footnote-display`). `gap`: the space above it, when it is not the first of its column. `good`: a column or a page may end after it. */
interface NoteRow { h: number; gap: number; good: boolean; lines: NoteLine[] }

/** A table on its side with its caption: its blocks, from `first` up to `end` (indices). */
interface Sideways { first: number; end: number; table: TablePos }

/** One line of a note, as the area takes them: block index, line, height, and the space above it. */
interface NoteLine { i: number; l: number; h: number; gap: number }

/**
 * A table that was made to fit the width of the text (`--pagehtml-table-fit`): its number and its first block, the page it
 * starts on, from 0, the size of its letters against what is written (1: only the room in its cells is less), and whether it fits now.
 */
export interface Shrunk extends Fit { table: number; block: number; page: number }

export interface BrokenBlock {
  version: number;
  /** The size of its letters, in a table that was made to fit. */
  scale?: number;
  /** The text and width the lines were broken for: typing keeps the lines before an edit. */
  text: string;
  width: number;
  /** Broken while typing: the rest of the paragraph line by line. `settle` breaks it again as a whole. */
  typing?: true;
  lines: Line[];
  /** Each line's height and its baseline from the line's top, px (CSS line box). */
  heights: number[];
  baselines: number[];
  /** How far lines stand under the top of their place, when they went down past a float. */
  gaps?: number[];
  /** Its lines follow its cuts (columns of different widths, floats). */
  cut?: true;
}

/** A paragraph of fewer lines has too few spaces to take a line's worth from. */
const EASY = 5;
/** Commentaries around a text: how many of their lines stand above it, and the share of the page's width each takes beside it. */
const AROUND_BAND = 4, AROUND_SHARE = 0.29;
interface TriedLine { /** Where in the text it ends. */ end: number; next: LineStart | null; h: number }
/** From this line on, a block is in this column and has this much taken of its width by floats; `gap`: how far that line went down. */
interface Cut { line: number; col: number; left: number; right: number; gap: number }
/** Where a float of a block stands: the line it goes with, and its box from the block's left edge and the top of that line's place. */
export interface FloatPlace { run: number; line: number; x: number; y: number }
/** A float on a page: its image, and its box from the content box's corner. */
export interface PlacedFloat { block: number; run: number; x: number; y: number; box: ImageBox; image: InlineImage }

/**
 * Turns a block's computed CSS (BlockFormat, InlineStyle) into what the layout measures
 * with: text styles bound to font stacks from the library. Text styles that differ only
 * in color or decoration share one width cache entry.
 */
export class StyleResolver {
  private text = new Map<string, TextStyle>();
  private blocks = new WeakMap<BlockFormat, BlockStyle>();
  constructor(readonly fonts: FontLibrary, readonly defaultLang = 'he') {}

  textStyle(s: InlineStyle): TextStyle {
    const asked = s.joins || s.figures || s.sets ? featuresOf(s) : [];
    const key = `${s.fontFamily.join(',')}|${s.fontSize.toFixed(4)}|${s.fontWeight}|${s.fontStyle}|${s.fontKerning ?? 'auto'}|${s.letterSpacing ?? 0}|${s.lang || this.defaultLang}${s.caps || s.stretch ? `|${s.caps ?? ''}|${s.stretch ?? 1}` : ''}${asked.length ? `|${asked.join()}` : ''}`;
    let t = this.text.get(key);
    if (!t) {
      t = { key, size: s.fontSize, stack: this.fonts.stack(s.fontFamily, s.fontWeight, s.fontStyle === 'italic'), lang: s.lang || this.defaultLang, kern: s.fontKerning !== 'none', ...(s.letterSpacing ? { spacing: s.letterSpacing } : {}), ...(s.caps ? { caps: s.caps } : {}), ...(s.stretch ? { stretch: s.stretch } : {}), ...(asked.length ? { features: asked } : {}) };
      this.text.set(key, t);
    }
    return t;
  }

  private grids = new WeakMap<object, { step: number; base: number }>();
  private gridOf(g: NonNullable<BlockFormat['grid']>) {
    let r = this.grids.get(g);
    if (!r) { const e = extents(this.textStyle(g.base)); this.grids.set(g, r = { step: g.step, base: e.asc + (g.step - e.asc - e.desc) / 2 }); }
    return r;
  }

  blockStyle(f: BlockFormat): BlockStyle {
    let b = this.blocks.get(f);
    if (!b) {
      b = {
        text: this.textStyle(f.base), lineHeight: f.lineHeight, indent: f.indent, marginBefore: f.marginBefore, marginBeforeOwn: f.marginBeforeOwn, marginAfter: f.marginAfter, breakInsideAvoid: f.breakInsideAvoid,
        align: f.align, breakBefore: f.breakBefore, columnBreak: f.columnBreak, pageName: f.pageName, keepWithNext: f.keepWithNext, orphans: f.opening ? Math.max(f.orphans, f.opening.lines) : f.orphans, widows: f.widows,
        insetLeft: f.insetLeft, insetRight: f.insetRight, box: f.box, marker: f.marker, lineBreaking: f.lineBreaking, hyphens: f.hyphens,
        markerTail: f.markerTail, markerInside: f.markerInside, markerText: f.markerStyle && this.textStyle(f.markerStyle), tabStops: f.tabStops, tabSize: f.tabSize, lineMin: f.lineMin, lineFit: f.lineFit,
        lineStep: f.lineStep, grid: f.grid && this.gridOf(f.grid), letterFill: f.letterFill, fillLast: f.fillLast, centerLast: f.centerLast, kashida: f.kashida, wideLetters: f.wideLetters, spaceMax: f.spaceMax, spaceMin: f.spaceMin, lastMin: f.lastMin, opening: f.opening, hyphenLimit: f.hyphenLimit, eastern: f.eastern, breakWords: f.breakWords, hanging: f.hanging, uncounted: f.uncounted, mirror: f.mirror,
      };
      this.blocks.set(f, b);
    }
    return b;
  }
}


/** Ascent and descent of a style's first font, px (what CSS uses for an inline box): the first that has the space (CSS Fonts 4, "first available font"). A family may have faces of other sizes, and a file only some of them. */
const extentsMemo = new WeakMap<TextStyle, { asc: number; desc: number }>();
/** How far a run's baseline moves up, px. Blink's offsets: super up by a third of the parent's size, sub down by a fifth. */
export function baselineShift(align: 'baseline' | 'super' | 'sub', parentSize: number): number {
  return align === 'super' ? parentSize / 3 + 1 : align === 'sub' ? -(parentSize / 5 + 1) : 0;
}

/** With how far the run itself is raised (`vertical-align: 3pt`). */
export const shiftOf = (s: Pick<InlineStyle, 'verticalAlign' | 'rise'>, parentSize: number) => baselineShift(s.verticalAlign, parentSize) + (s.rise ?? 0);

export function extents(t: TextStyle): { asc: number; desc: number } {
  let e = extentsMemo.get(t);
  if (!e) {
    const face = t.stack.faces[Math.max(0, t.stack.faceOf(0x20))];
    if (!face) e = { asc: t.size * 0.8, desc: t.size * 0.2 };
    else {
      const x = face.font.hExtents();
      const k = t.size / face.upem;
      e = { asc: x.ascender * k, desc: -x.descender * k };
    }
    extentsMemo.set(t, e);
  }
  return e;
}


/** What fills its lines, and what holds back its hyphens. */
const fillsOf = (st: BlockStyle): Partial<ParagraphSpec> => ({ ...(st.eastern ? { eastern: st.eastern } : {}), ...(st.hyphenLimit ? { hyphenLimit: st.hyphenLimit } : {}), ...(st.lastMin ? { lastMin: st.lastMin } : {}), ...(st.align === 'justify' && st.spaceMin !== undefined ? { spaceMin: st.spaceMin } : {}), ...(st.align === 'justify' && (st.letterFill || st.fillLast || st.kashida || st.wideLetters || st.spaceMax) ? { letterFill: st.letterFill, fillLast: st.fillLast, kashida: st.kashida, ...(st.wideLetters ? { wideLetters: true } : {}), ...(st.spaceMax ? { spaceMax: st.spaceMax } : {}) } : {}) });
/** Where a paragraph's words may be parted: in English alone there are patterns. */
function hyphensOf(b: Block, st: { hyphens?: 'auto' | 'none' }): Pick<ParagraphSpec, 'hyphens' | 'whole'> {
  if (st.hyphens === 'none') return { whole: true };
  if (st.hyphens !== 'auto') return {};
  const out: { start: number; end: number }[] = [];
  for (const r of b.runs ?? []) {
    if (!/^en(-|$)/i.test(r.style.lang) || r.image || r.note !== undefined) continue;
    const last = out[out.length - 1];
    if (last?.end === r.start) last.end = r.end; else out.push({ start: r.start, end: r.end });
  }
  return out.length ? { hyphens: out } : {};
}
export class Layout {
  private broken = new Map<number, BrokenBlock>();
  pages: Page[] = [];
  /** It is written in the margin of a page of another document (a running head): what its fields say comes from there. */
  stands?: { number: number; count: number; string(name: string, which: 'first' | 'start' | 'last' | 'first-except'): string };
  stats = { breakMs: 0, blocksBroken: 0, paginateMs: 0, pagesMade: 0, aroundMissed: 0 };

  constructor(
    readonly doc: Doc,
    readonly styleOf: (type: BlockType, prev: Block | undefined) => BlockStyle,
    public page: PageGeometry,
    readonly shaper: Shaper,
    public breaking: Breaking = 'optimal',
    /** For blocks read from HTML (with a BlockFormat and runs). */
    readonly resolver?: StyleResolver,
  ) {
  }

  /** The block's style as its format gives it: for a block in a table cell, its insets are from the cell's edges. */
  private ownStyle(i: number): BlockStyle {
    const b = this.shown(i);
    if (b.format && this.resolver) return this.resolver.blockStyle(b.format);
    return this.styleOf(b.type, this.doc.blocks[i - 1]);
  }

  // Tables on their side: each with its caption, on pages of its own, laid out
  // as if it stood straight on a page as wide as this one is high.
  private sidewaysIndex: { of: Map<number, Sideways>; captions: Map<number, TablePos> } | null = null;
  private sideways() {
    if (this.sidewaysIndex) return this.sidewaysIndex;
    const of = new Map<number, Sideways>(), captions = new Map<number, TablePos>(), bs = this.doc.blocks, runs = new Map<TablePos, Sideways>();
    let over: number[] = [], last: TablePos | undefined;
    for (let i = 0; i < bs.length; i++) {
      const b = bs[i];
      if (b.note !== undefined) continue;
      const t = b.cell && rootTable(b.cell), side = t ? undefined : b.caption?.side;
      if (t && t !== last) for (const k of over) captions.set(k, t);
      if (t?.turn && !this.page.turnedOf?.(this.nameAt(i))) {
        let r = runs.get(t);
        if (!r) { r = { first: over[0] ?? i, end: i + 1, table: t }; runs.set(t, r); for (const k of over) of.set(k, r); }
        r.end = i + 1;
        of.set(i, r);
      } else if (side === 'bottom' && last) { captions.set(i, last); const r = runs.get(last); if (r) { r.end = i + 1; of.set(i, r); } }
      if (t) { last = t; over = []; } else if (side === 'top') { over.push(i); last = undefined; } else if (side !== 'bottom') { over = []; last = undefined; }
    }
    return (this.sidewaysIndex = { of, captions });
  }
  /** The table on its side block i is in, or is the caption of, or is a note of. */
  private sidewaysAt(i: number): Sideways | undefined {
    const { of } = this.sideways();
    return of.size ? of.get(this.doc.blocks[i]?.note === undefined ? i : this.callerOf(i)) : undefined;
  }
  /** Some table stands on its side: a page is then built after the ones before it. */
  get hasSideways(): boolean { return this.sideways().of.size > 0; }

  /** The width of the pages the block stands on: of its page name, and for a note's of its call's. In a table on its side, their height: that of the lower side of the leaf. */
  columnWidth(i: number): number {
    const { widthOf, heightOf, width, height, notesOf } = this.page, name = widthOf && this.nameAt(i);
    const all = this.sidewaysAt(i) ? (heightOf ? Math.min(heightOf(false, true, this.nameAt(i), false), heightOf(false, false, this.nameAt(i), false)) : height) : widthOf ? widthOf(name) : width;
    if (this.doc.blocks[i].note === undefined) return all;
    if (this.page.areasOf) { const aside = this.asideOf(i); if (aside) return aside.width; const cell = this.cellOf(i, all); if (cell) { const c = cell.of.columns; return c ? Math.max(1, (cell.width - c.gap * (c.count - 1)) / c.count) : cell.width; } }
    if (!notesOf) return all;
    const c = notesOf(false, true, this.nameAt(i))?.columns;
    return c ? Math.max(1, (all - c.gap * (c.count - 1)) / c.count) : all;
  }
  /** The areas of the notes of the pages of a name: the widths are of all its pages. */
  private areasAt(name: string | undefined): NoteAreas | undefined { return this.page.areasOf?.(false, true, name); }
  /** The area of a page a note stands in. */
  private areaName(i: number, a: NoteAreas): string { const n = this.doc.blocks[i].format?.noteArea; return n !== undefined && a.rows.some((r) => r.includes(n)) ? n : 'footnote'; }
  /** The place in the margin a note stands in, where its area is there. A note of a table on its side is at the foot of its page. */
  private asideOf(i: number) {
    const n = this.page.areasOf && this.doc.blocks[i].note !== undefined ? this.doc.blocks[i].format?.noteArea : undefined;
    return n === undefined || this.sidewaysAt(i) ? undefined : this.areasAt(this.nameAt(i))?.margin?.[n];
  }
  /** Which of the commentaries around the text a note is of; undefined: of none. */
  private aroundOf(i: number): number | undefined {
    const n = this.page.areasOf && this.doc.blocks[i].note !== undefined ? this.doc.blocks[i].format?.noteArea : undefined, k = n === undefined ? undefined : this.areasAt(this.nameAt(i))?.around?.names.indexOf(n);
    return k === undefined || k < 0 ? undefined : k;
  }
  /** A block of the text on whose pages they may stand around it. */
  private mayAround(i: number): boolean { const { cell, multicol, note } = this.doc.blocks[i]; return !!this.page.areasOf && !cell && !multicol && note === undefined && !!this.areasAt(this.nameAt(i))?.around; }
  /** Some pages have commentaries around their text: a page is then built after the ones before it. */
  get hasAround(): boolean { return !!this.page.areasOf && [undefined, ...new Set(this.doc.blocks.map((b) => b.format?.pageName))].some((n) => !!this.areasAt(n)?.around); }
  /** The notes at the foot of the page, and those in its margin. */
  private parted(notes: NotePos[]): [NotePos[], NotePos[]] {
    if (!notes.length || !this.page.areasOf) return [notes, []];
    const aside = (n: NotePos) => !!this.asideOf(this.doc.indexOf(n.block));
    return [notes.filter((n) => !aside(n)), notes.filter(aside)];
  }
  /** Where across the content the area is that a note stands in; `across`: how wide the content is. */
  private cellOf(i: number, across: number): { x: number; width: number; of: NoteArea } | undefined {
    const a = this.areasAt(this.nameAt(i));
    if (!a) return undefined;
    const name = this.areaName(i, a), row = a.rows.find((r) => r.includes(name))!;
    return { ...this.placeIn(row.indexOf(name), row.length, across, a.gap), of: a.of[name] };
  }
  /** The k-th of n that share a width, the first where lines start. */
  private placeIn(k: number, n: number, across: number, gap: number): { x: number; width: number } {
    const width = Math.max(1, (across - gap * (n - 1)) / n);
    return { width, x: (this.page.rtl ? n - 1 - k : k) * (width + gap) };
  }
  /** The height an image of the block may take. */
  private pageRoom(i: number): number {
    const { widthOf, heightOf, width, height } = this.page, name = widthOf && this.nameAt(i);
    if (this.sidewaysAt(i)) return widthOf ? widthOf(name) : width;
    return name === undefined || !heightOf ? height : heightOf(false, true, name);
  }
  private nameAt(i: number): string | undefined {
    return this.doc.blocks[this.doc.blocks[i].note === undefined ? i : this.callerOf(i)].format?.pageName;
  }

  style(i: number): BlockStyle {
    const b = this.doc.blocks[i];
    const st = this.ownStyle(i);
    if (b.multicol && !b.cell && b.note === undefined) {
      // A block in columns: its insets from the first column's edges; the others are dx away.
      let hit = this.cellStyles.get(b);
      if (!hit) {
        const mc = b.multicol, W = this.columnWidth(i), box = this.columnBox(mc, W);
        hit = { ...st, insetLeft: (st.insetLeft ?? 0) - mc.insetLeft + box.x[0], insetRight: (st.insetRight ?? 0) - mc.insetRight + W - box.x[0] - box.width };
        this.cellStyles.set(b, hit);
      }
      return hit;
    }
    if (b.caption && !b.cell && b.note === undefined) {
      // As wide as its table, which it stands over or under.
      const t = this.sideways().captions.get(i);
      if (!t) return st;
      let hit = this.cellStyles.get(b);
      if (!hit) { const w = this.tables.widths(t); this.cellStyles.set(b, (hit = { ...st, insetLeft: w.x + (st.insetLeft ?? 0), insetRight: this.columnWidth(i) - w.x - w.width + (st.insetRight ?? 0) })); }
      return hit;
    }
    if (!b.cell || b.note !== undefined) return st;
    // A block in a cell: its insets from the column's edges, through its cell.
    let hit = this.cellStyles.get(b);
    if (!hit && b.cell.turn) {
      // On its side: its own insets, on a line as long as the cell is high.
      const p = turnedPads(b.cell), W = p.left + this.tables.lineLength(b.cell) + p.right;
      hit = { ...st, insetLeft: st.insetLeft ?? 0, insetRight: this.columnWidth(i) - W + (st.insetRight ?? 0) };
      this.cellStyles.set(b, hit);
    }
    if (!hit) {
      const box = this.tables.widths(b.cell.table).cellX.get(b.cell)!;
      hit = { ...st, insetLeft: box.x + (st.insetLeft ?? 0), insetRight: this.columnWidth(i) - box.x - box.width + (st.insetRight ?? 0) };
      this.cellStyles.set(b, hit);
    }
    return hit;
  }

  /**
   * The columns of an element with columns: their width, and each one's
   * left edge from the page's column, in the order they fill (from the start side of `dir`).
   * `width` is the first one's; those of an element that sets each (`widths`) differ.
   */
  columnBox(mc: MultiCol, W = this.page.width): { width: number; widths: number[]; x: number[] } {
    const hit = this.boxes.get(mc);
    if (hit?.of === W) return hit;
    const inner = Math.max(1, W - mc.insetLeft - mc.insetRight);
    const even = Math.max(1, (inner - (mc.count - 1) * mc.gap) / mc.count);
    // Widths and the gaps between them, as shares of the element's width.
    const parts = mc.widths ?? Array.from({ length: 2 * mc.count - 1 }, (_, k) => (k % 2 ? mc.gap : even));
    const scale = mc.widths ? inner / parts.reduce((a, b) => a + b, 0) : 1;
    const x: number[] = [], widths: number[] = [];
    let at = 0;
    parts.forEach((p, k) => {
      const w = p * scale;
      if (k % 2 === 0) { widths.push(w); x.push(mc.dir === 'rtl' ? W - mc.insetRight - at - w : mc.insetLeft + at); }
      at += w;
    });
    const box = { of: W, width: widths[0], widths, x };
    this.boxes.set(mc, box);
    return box;
  }
  private boxes = new WeakMap<MultiCol, { of: number; width: number; widths: number[]; x: number[] }>();

  // Columns of different widths: a paragraph that goes on from one into
  // another has lines of both. `cuts` says from which line on it is in which column, as the
  // pages were last filled; `entry` breaks it so. An element's columns are always filled from
  // its first page on, in order, so the lines before a cut are those that stand on the pages.
  // Beside a float a line has less room, by where it stands on the page: the same way.
  private cuts = new Map<number, Cut[]>();
  private cutBlocks = new Map<number, { version: number; scale?: number; by: Map<string, BrokenBlock>; /** The paragraph, by where its column is. */ at: Map<number, ParagraphSpec>; /** As it was last broken, cut by cut: the first ones stay when a line further on is asked about. */ last?: { of: string; cuts: string[]; steps: Line[][]; heights: number[]; baselines: number[]; gaps: number[] } }>();
  /** The columns of block i when they differ. */
  private uneven(i: number): MultiCol | undefined { const b = this.doc.blocks[i]; return b.multicol?.widths && !b.cell && b.note === undefined ? b.multicol : undefined; }
  private cut(i: number, line: number, to: { col?: number; left?: number; right?: number; gap?: number }) {
    const id = this.doc.blocks[i].id, was = (this.cuts.get(id) ?? []).filter((c) => c.line < line), last = was.at(-1);
    const c: Cut = { line: was.length ? line : 0, col: to.col ?? last?.col ?? 0, left: to.left ?? 0, right: to.right ?? 0, gap: to.gap ?? 0 };
    if (!last || c.gap || last.col !== c.col || last.left !== c.left || last.right !== c.right) was.push(c);
    this.cuts.set(id, was);
  }

  // Floats. Those of a block, where they stand as the
  // pages were last filled, and the lines beside them, which `cuts` holds.
  private places = new Map<number, FloatPlace[]>();
  private floatRuns = new WeakMap<object, number[]>();
  /** The runs of block i that float. */
  private floating(i: number): number[] {
    const { runs, note } = this.doc.blocks[i];
    if (!runs || note !== undefined) return [];
    let hit = this.floatRuns.get(runs);
    if (!hit) this.floatRuns.set(runs, (hit = runs.flatMap((r, k) => (r.image?.float ? [k] : []))));
    return hit;
  }
  /** Something in the document floats: a page is then built after the ones before it. */
  get hasFloats(): boolean { return this.doc.blocks.some((b, i) => this.floating(i).length > 0 || (b.cell && rootTable(b.cell).float)); }

  /** A block starts in this flow: whether its lines may have floats beside them. */
  private enter(flow: Flow, i: number, y: number): boolean {
    const id = this.doc.blocks[i].id, on = this.floating(i).length > 0 || flow.under(y);
    this.places.delete(id);
    if (on) this.cuts.set(id, [{ line: 0, col: this.cuts.get(id)?.[0]?.col ?? 0, left: 0, right: 0, gap: 0 }]); else if (!this.uneven(i) && !this.mayAround(i)) this.cuts.delete(id);
    return on;
  }

  /**
   * Line l of block i, whose place starts at `top`: its floats stand at its top, and it takes
   * what they and those above leave of the width, or goes down until something of it fits
   * (CSS 2.1 §9.5). Returns the top of its place, which is lower only for the first line of a
   * block here (another keeps the way down inside its place), and the lowest edge of its floats.
   */
  private shape(flow: Flow, i: number, l: number, top: number, first: boolean, done: Set<string>): { top: number; deep: number } {
    const b = this.doc.blocks[i], L = this.style(i).insetLeft ?? 0, was = (this.cuts.get(b.id) ?? []).filter((c) => c.line <= l).at(-1);
    const col = was?.col ?? 0, mc = this.uneven(i), box = mc && this.columnBox(mc, this.columnWidth(i)), W = this.width(i, box ? box.x[col] - box.x[0] : 0), R = L + W;
    const mine: FloatPlace[] = [], runs = this.floating(i);
    let y = top, left = was?.left ?? 0, right = was?.right ?? 0, fresh = true, deep = -Infinity;
    const gap = () => (first ? 0 : y - top), rtl = b.dir === 'rtl', row = flow.row;
    // More room in the row of the line before this, past a float with text at both its sides: this line goes on there, on one baseline.
    let mate = false;
    flow.row = null;
    if (row && !first && row.block === b.id && row.line === l - 1 && !this.lines(i)[l - 1]?.forced) {
      let high = row.height;
      for (let n = 0, piece = row.piece + 1; n < 6; n++) {
        const at = flow.free(row.y, high, L, R, rtl).pieces[piece];
        if (!at) break;
        y = row.y; left = at.left; right = at.right;
        this.cut(i, l, { col, left, right, gap: gap() });
        const line = this.lines(i)[l];
        if (!line) break;
        if (!(line.spaces > 0 || line.natural <= W - left - right + 0.5)) { piece++; continue; }
        y += Math.max(0, row.base - row.y - (this.baselines(i)[l] - gap()));
        this.cut(i, l, { col, left, right, gap: gap() });
        const deepest = top + this.heights(i)[l] - row.y;
        if (deepest > high + 0.01) { high = deepest; continue; }
        mate = true;
        flow.row = { ...row, line: l, height: high, piece };
        break;
      }
      if (!mate) { y = top; left = was?.left ?? 0; right = was?.right ?? 0; }
    }
    const set = () => this.cut(i, l, { col, left, right, gap: gap() });
    if (!mate) set();
    let high = 0, piece = 0;
    for (let n = 0; n < 60; n++) {
      const line = this.lines(i)[l];
      if (!line) break;
      const end = this.lines(i)[l + 1]?.start ?? Infinity;
      for (const k of runs) {
        const at = b.runs![k].start, key = `${b.id}:${k}`;
        if (at < line.start || at >= end || done.has(key)) continue;
        done.add(key);
        const im = b.runs![k].image!, size = imageBox(im, W, this.pageRoom(i)), p = flow.place(im.float!, size.width, size.height, { ...seenOf(im, size.width), ...(im.shape && { shape: shapeIn(im.shape, size.image) }) }, mate ? top : y, L, R);
        mine.push({ run: k, line: l, x: p.x - L, y: p.y });
        deep = Math.max(deep, p.y + p.height);
      }
      if (mate) break;
      high = Math.max(high, this.heights(i)[l] - gap());
      const free = flow.free(y, high, L, R, rtl), split = free.pieces.length > 1, t = { ...(free.pieces[piece] ?? free.pieces[0]), next: free.next };
      // At one height the room only shrinks: a line that has less may be higher.
      const nl = fresh || split ? t.left : Math.max(left, t.left), nr = fresh || split ? t.right : Math.max(right, t.right);
      const same = Math.abs(nl - left) < 0.01 && Math.abs(nr - right) < 0.01, room = W - nl - nr;
      fresh = false;
      const fits = !(nl || nr) || (room >= 1 && (!same || line.spaces > 0 || line.natural <= room + 0.5));
      if (same && fits) {
        if (split) flow.row = { block: b.id, line: l, y, base: y + this.baselines(i)[l] - gap(), height: high, piece };
        break;
      }
      if (!fits && piece < free.pieces.length - 1) { piece++; left = free.pieces[piece].left; right = free.pieces[piece].right; set(); continue; }
      if (!fits && t.next < Infinity) { y = this.onGrid(i, l, t.next); left = right = 0; fresh = true; high = piece = 0; } else if (same) break; else { left = nl; right = nr; }
      set();
    }
    const at = first ? y : top;
    if (mine.length || this.places.has(b.id)) this.places.set(b.id, [...(this.places.get(b.id) ?? []).filter((p) => p.line < l), ...mine.map((p) => ({ ...p, y: p.y - at }))]);
    return { top: at, deep };
  }

  /** Line l of block i goes on in the row of the line before it, past a float with text at both its sides. */
  inRow(i: number, l: number): boolean { return (this.entry(i).gaps?.[l] ?? 0) < 0; }

  /** The floats on a page: each with the line it goes with. */
  floatsOf(page: Page): PlacedFloat[] {
    const out: PlacedFloat[] = [];
    for (const s of page.slices) {
      const all = this.places.get(s.block);
      if (!all?.length) continue;
      const i = this.doc.indexOf(s.block), b = this.doc.blocks[i], L = this.style(i).insetLeft ?? 0;
      for (const p of all) {
        const image = b.runs?.[p.run]?.image;
        if (!image?.float || p.line < s.from || p.line >= s.to) continue;
        out.push({ block: s.block, run: p.run, x: L + p.x + (s.dx ?? 0), y: s.y + this.span(i, s.from, p.line) + p.y, box: imageBox(image, this.width(i, s.dx), this.pageRoom(i)), image });
      }
    }
    return out;
  }

  // On the page. What is put there takes no room and changes no
  // line or page, so it is no part of a page as it is built: where it stands follows from the
  // block it goes with, a picture's own or the first after a box, and is found when asked for.
  private placedIndex: { by: Map<number, TablePos[]>; anchor: Map<TablePos, number>; first: number; flows: Map<string, TablePos[]> } | null = null;
  private overMemo = new WeakMap<Page, { k: number; list: Overlay[] }>();
  private placeRuns = new WeakMap<object, number[]>();
  /** The box on the page a block is in. */
  private onPage(i: number): TablePos | undefined { const { cell } = this.doc.blocks[i], t = cell && rootTable(cell); return t?.place ? t : undefined; }
  /** The boxes on the page by the block (index) each goes with, and the first block of the text. */
  private boxesOn() {
    if (this.placedIndex) return this.placedIndex;
    const by = new Map<number, TablePos[]>(), anchor = new Map<TablePos, number>(), bs = this.doc.blocks, flows = new Map<string, TablePos[]>();
    let wait: TablePos[] = [], last = -1, first = -1;
    const give = (i: number) => { for (const t of wait) { anchor.set(t, i); (by.get(i) ?? by.set(i, []).get(i)!).push(t); } wait = []; };
    for (let i = 0; i < bs.length; i++) {
      if (bs[i].note !== undefined) continue;
      const t = bs[i].cell && this.onPage(i);
      if (t) { if (wait.at(-1) !== t && !anchor.has(t)) { wait.push(t); if (t.flow) (flows.get(t.flow) ?? flows.set(t.flow, []).get(t.flow)!).push(t); } continue; }
      if (first < 0) first = i;
      last = i;
      if (wait.length) give(i);
    }
    // After the last of the text: with it. With no text at all they stand on the first page.
    give(last);
    return (this.placedIndex = { by, anchor, first: Math.max(0, first), flows });
  }
  /**
   * The lines of boxes that are one run of text (`--pagehtml-flow`), box by box: `y` from the box's top, `dx` as in Slice
   * from a box at the left of its place. Each has what did not fit in those before it, then its own. Null: it stands alone.
   */
  private runOf(t: TablePos): Map<TablePos, Slice[]> | null {
    const all = t.flow === undefined ? undefined : this.boxesOn().flows.get(t.flow), plain = (x: TablePos) => x.cells.length === 1 && x.clip && !this.doc.blocks.some((b, i) => b.cell && b.cell !== x.cells[0] && rootTable(b.cell) === x) && !this.tables.blocksOf(x).some((i) => this.floating(i).length);
    if (!all || all.length < 2 || !all.every(plain)) return null;
    type Lines = { i: number; from: number; to: number; y: number; of: TablePos };
    const out = new Map<TablePos, Slice[]>();
    let over: Lines[] = [];
    all.forEach((box, n) => {
      const c = box.cells[0], room = this.tables.box(box).height - c.paddingBottom, last = n === all.length - 1, take: Slice[] = [], rest: Lines[] = [];
      const own = this.tables.fragment(box, 0, undefined, Infinity, Infinity, true)!.parts.map((p): Lines => ({ i: p.block, from: p.from, to: p.to, y: p.y, of: box }));
      const put = (ls: Lines[], by: number): number => {
        let foot = c.paddingTop;
        for (const p of ls) {
          const hs = this.heights(p.i);
          let y = p.y + by, l = p.from;
          const top = y;
          if (!rest.length) for (; l < p.to && (last || y + hs[l] <= room + 0.01 || (!take.length && l === p.from)); l++) y += hs[l];
          if (l > p.from) { take.push({ block: this.doc.blocks[p.i].id, from: p.from, to: l, y: top, dx: c.paddingLeft - p.of.cells[0].paddingLeft }); foot = y; }
          if (l < p.to) rest.push({ ...p, from: l, y: y - by });
        }
        return foot;
      };
      const end = over.length ? put(over, c.paddingTop - over[0].y) : undefined;
      put(own, end === undefined ? 0 : end - c.paddingTop);
      out.set(box, take);
      over = rest;
    });
    return out;
  }
  /** The box on the page a line is seen in: one further on, when it did not fit in its own. */
  boxOfLine(block: number, line: number): TablePos | undefined {
    const t = this.onPage(this.doc.indexOf(block)), run = t && this.runOf(t);
    for (const [box, slices] of run ?? []) if (slices.some((s) => s.block === block && line >= s.from && line < s.to)) return box;
    return t;
  }
  /** The page a line of a box on the page is on. */
  pageOfBoxed(block: number, line: number): number {
    const box = this.boxOfLine(block, line);
    return box && box !== this.onPage(this.doc.indexOf(block)) ? this.pageOfBlock(this.doc.blocks[Math.max(0, this.boxesOn().anchor.get(box) ?? 0)].id) : this.pageOfBlock(block);
  }
  /** The block (index) what is written in block i goes with: its own, but for a box on the page. */
  flowOf(i: number): number { const t = this.doc.blocks[i]?.note === undefined ? this.onPage(i) : undefined; return t ? Math.max(0, this.boxesOn().anchor.get(t) ?? 0) : i; }

  /** The page around the content of page k. */
  /** The paper of page k and the text of it, from the corner of the text. */
  paperOf(k: number): Paper {
    const { turn } = this.pages[k] ?? {}, margin = { x: 0, y: 0, width: turn?.width ?? this.contentWidth(k), height: turn?.height ?? this.contentHeight(k) };
    if (turn) return { page: margin, margin };
    return this.page.paperOf?.(k === 0, this.isRight(k), this.pageName(k), this.sort(k)) ?? { page: margin, margin };
  }

  /** What is put on page k, the lowest first. */
  overlaysOf(k: number): Overlay[] {
    const page = this.pageAt(k);
    if (!page) return [];
    const hit = this.overMemo.get(page);
    if (hit?.k === k) return hit.list;
    const list: Overlay[] = [], { by } = this.boxesOn();
    let paper: Paper | undefined;
    const spot = (p: Place, w: number, h: number, column: { x: number; width: number }, top: number) => {
      paper ??= this.paperOf(k);
      const X = p.x.from === 'column' ? column : paper[p.x.from], Y = p.y.from === 'paragraph' ? { y: top, height: 0 } : paper[p.y.from], along = (at: number | string, from: number, room: number, size: number) => (typeof at === 'number' ? from + at : from + (at === 'center' ? (room - size) / 2 : at === 'right' || at === 'bottom' ? room - size : 0));
      const x = along(p.x.at, X.x, X.width, w);
      let y = along(p.y.at, Y.y, Y.height, h);
      // Beside its paragraph it stays on the paper.
      if (p.y.from === 'paragraph') y = Math.max(paper.page.y, Math.min(y, paper.page.y + paper.page.height - h));
      return { x, y, width: w, height: h };
    };
    const pictures = (slices: Slice[], end = Infinity) => {
      for (const s of slices) {
        const i = this.doc.indexOf(s.block), b = this.doc.blocks[i], runs = s.repeat || b.note !== undefined || !b.runs ? undefined : b.runs;
        if (!runs) continue;
        let on = this.placeRuns.get(runs);
        if (!on) this.placeRuns.set(runs, (on = runs.flatMap((r, n) => (r.image?.place ? [n] : []))));
        for (const run of on) {
          const at = runs[run].start, l = this.lines(i).findIndex((x, n, all) => at < (all[n + 1]?.start ?? Infinity));
          if (l < s.from || l >= s.to || s.y >= end) continue;
          const image = runs[run].image!, column = this.columnSpan(i, s.dx), box = imageBox(image, column.width, Infinity), im = box.image, edge = (side: 'left' | 'right' | 'top' | 'bottom') => image.border?.[side]?.width ?? 0;
          const at2 = spot(image.place!, im.width + edge('left') + edge('right'), im.height + edge('top') + edge('bottom'), column, s.y - (s.down ?? 0));
          list.push({ z: image.place!.z, box: at2, slices: [], cells: [], image: { block: s.block, run, x: at2.x + edge('left') - im.x, y: at2.y + edge('top') - im.y, box, image } });
        }
      }
    };
    const boxes = (ts: TablePos[] | undefined, column: { x: number; width: number }, top: number) => {
      for (const t of ts ?? []) {
        const b = this.tables.box(t), at = spot(t.place!, b.width, b.height, column, top), dx = at.x - b.x, frag = this.tables.fragment(t, 0, undefined, Infinity, Infinity, true)!, run = this.runOf(t), slices: Slice[] = (run?.get(t) ?? []).map((s) => { const d = dx + (s.dx ?? 0), { dx: _was, ...rest } = s; return { ...rest, y: at.y + s.y, ...(d ? { dx: d } : {}) }; });
        if (!run) for (const part of frag.parts) {
          const last = slices.at(-1), id = this.doc.blocks[part.block].id;
          if (last && last.block === id && last.to === part.from) last.to = part.to; else slices.push({ block: id, from: part.from, to: part.to, y: at.y + part.y, ...(dx ? { dx } : {}), ...turnOf(part.turn, dx) });
        }
        let cells: PageBox[] = this.boxesOf({ slices, cells: frag.boxes.map((c) => ({ ...c, x: c.x + dx, y: at.y + c.y })) } as unknown as Page);
        const end = at.y + at.height - (t.cells[0]?.border?.bottom?.width ?? 0);
        if (t.clip) cells = cells.filter((c, n) => !n || c.y < end).map((c, n) => (!n || c.y + c.height <= end + 0.5 ? c : { ...c, height: end - c.y, openBottom: true }));
        list.push({ z: t.place!.z, box: at, ...(t.rotate ? { turn: t.rotate } : {}), table: t, slices, cells, inside: this.floatsOf({ slices } as unknown as Page) });
        // What a box cuts takes with it what is put on the page from there.
        pictures(slices, t.clip ? end : Infinity);
      }
    };
    for (const s of page.slices) {
      const i = this.doc.indexOf(s.block);
      if (s.from === 0 && !s.repeat && by.size) boxes(by.get(i), this.doc.blocks[i].cell ? { x: 0, width: this.contentWidth(k) } : this.columnSpan(i, s.dx), s.y - (s.down ?? 0));
      pictures([s]);
    }
    if (k === 0) boxes(by.get(-1), { x: 0, width: this.contentWidth(k) }, 0);
    // By z, and one after another in the text where it is the same (CSS 2.1, Appendix E).
    list.sort((a, b) => a.z - b.z);
    this.overMemo.set(page, { k, list });
    return list;
  }
  /** What a block's column takes of the content: the page's, the one of its columns `dx` is in, or its cell's inside. */
  columnSpan(i: number, dx = 0): { x: number; width: number } {
    const b = this.doc.blocks[i], st = this.style(i), own = this.ownStyle(i), left = b.cell ? this.tables.pad(b.cell, 'left') : 0, right = b.cell ? this.tables.pad(b.cell, 'right') : 0;
    const x = (st.insetLeft ?? 0) - (own.insetLeft ?? 0) + (b.cell ? left : 0) + dx;
    return { x, width: this.width(i, dx) + (own.insetLeft ?? 0) + (own.insetRight ?? 0) - (b.cell ? left + right : 0) };
  }

  /** The content of a table cell as a flow of its own; undefined when nothing in it floats. */
  private cellFlow(blocks: number[]): { block(i: number, y: number): number; bottom(): number } | undefined {
    if (!blocks.some((i) => this.floating(i).length)) { for (const i of blocks) { const { id } = this.doc.blocks[i]; if (!this.uneven(i) && this.cuts.delete(id)) this.places.delete(id); } return undefined; }
    const flow = new Flow(), done = new Set<string>();
    return {
      block: (i, y) => {
        let start = y, at = y;
        if (this.enter(flow, i, y)) for (let l = 0; l < this.lines(i).length; l++) {
          const r = this.shape(flow, i, l, at, l === 0, done);
          if (l === 0) at = start = r.top;
          at += this.heights(i)[l];
        }
        return start;
      },
      bottom: () => flow.bottom,
    };
  }
  /** How far from the top of a line the tops of its first letters are, px: of a he, or of a capital H where the first is not Hebrew. */
  private lettersTop(i: number, l: number): number {
    const b = this.shown(i), from = this.lines(i)[l].start, m = /\p{L}/u.exec(b.text.slice(from)), at = from + (m?.index ?? 0);
    const r = b.runs?.find((x) => x.start <= at && at < x.end && !x.image), t = r && this.resolver ? this.resolver.textStyle(r.style) : this.style(i).text;
    const cp = /[\u0590-\u05ff]/.test(b.text[at] ?? '') ? 0x5d4 : 0x48, face = t.stack.faces[t.stack.faceOf(cp)];
    const g = face?.font.nominalGlyph(cp), ink = g ? face.font.glyphExtents(g) : undefined;
    return this.baselines(i)[l] - (ink ? ink.yBearing * t.size / face.upem : extents(t).asc);
  }
  /** How far block i, in columns, stands in column c from where its style puts it, px. A table stands in a column wider than it was made for (Tables' host) at the side it stands at in the page. */
  private columnDx(i: number, mc: MultiCol, c: number): number {
    const { x, widths } = this.columnBox(mc, this.columnWidth(i)), cell = this.doc.blocks[i].cell, dx = x[c] - x[0];
    if (!cell || !mc.widths) return dx;
    const t = rootTable(cell);
    return dx + (widths[c] - Math.min(...widths)) * (t.autoLeft && t.autoRight ? 0.5 : t.autoLeft || (!t.autoRight && t.placeDir === 'rtl') ? 1 : 0);
  }
  /** Which column of its element a line of block i is in, by its `dx`; undefined when it is in none. */
  columnOf(i: number, dx = 0): number | undefined {
    const b = this.doc.blocks[i], mc = b.note === undefined ? b.multicol : undefined;
    if (b.note !== undefined && dx && this.page.areasOf && this.asideOf(i)) return undefined;
    if (b.note !== undefined && dx && this.page.areasOf) { const all = this.page.widthOf ? this.page.widthOf(this.nameAt(i)) : this.page.width, cell = this.cellOf(i, all); if (cell) return cell.of.columns ? Math.round((dx - cell.x) / (this.columnWidth(i) + cell.of.columns.gap)) : undefined; }
    if (b.note !== undefined && dx) { const c = this.page.notesOf?.(false, true, this.nameAt(i))?.columns; if (c) return Math.round(dx / (this.columnWidth(i) + c.gap)); }
    if (!mc) return undefined;
    let c = 0;
    for (let k = 1; k < mc.count; k++) if (Math.abs(this.columnDx(i, mc, k) - dx) < Math.abs(this.columnDx(i, mc, c) - dx)) c = k;
    return c;
  }

  /**
   * The blocks of an element with columns around block `i`: from `first`, up to `end`
   * (indices), the run of its blocks with the same columns, notes between them included. A
   * document where something else cuts that run (a block an edit made without the columns)
   * has two runs, each laid out on its own.
   */
  private regionOf(mc: MultiCol, i: number): { first: number; end: number } {
    let r = this.regions.get(i);
    if (!r) {
      const bs = this.doc.blocks;
      const own = (k: number) => bs[k].multicol === mc && bs[k].note === undefined;
      let first = i;
      for (let k = i - 1; k >= 0; k--) {
        if (own(k)) first = k;
        else if (bs[k].note === undefined) break;
      }
      let end = i + 1;
      for (let k = i + 1; k < bs.length; k++) {
        if (own(k)) end = k + 1;
        else if (bs[k].note === undefined) break;
      }
      // Notes right after it belong to the flow after it; those inside it, to it.
      r = { first, end };
      for (let k = first; k < end; k++) this.regions.set(k, r);
    }
    return r;
  }
  private regions = new Map<number, { first: number; end: number }>();
  /** The `line` of a page that starts after the end of block i, or of the table it is in: only notes are left for it. */
  private endLine(i: number): number {
    const { cell } = this.doc.blocks[i];
    return cell ? 2 + Math.ceil(this.tables.lastHeight(rootTable(cell)) * TABLE_CUT) : this.heights(i).length;
  }
  private ended(i: number, line: number): boolean { return line >= this.endLine(i); }
  /** A page starts at block i, or at the table that starts with it. */
  private breaksBefore(i: number): boolean { return !!this.breakAt(i); }
  private breakAt(i: number): BlockStyle['breakBefore'] {
    const { cell } = this.doc.blocks[i], T = cell && rootTable(cell);
    return T ? (this.tables.blocksOf(T)[0] === i ? T.breakBefore : undefined) : this.style(i).breakBefore;
  }

  /**
   * What of an element with columns goes on a page, from `start`, in
   * `room` px: each column is filled as a page of that height is (breaks, orphans, widows),
   * one after the other. When the element ends among these columns they are balanced: the
   * least height in which its rest fits, found by halving. Null when not even its first line
   * fits and something stands above it. Notes are left to the page; `whole`: it has some, and every line fits whole.
   */
  private columnsFragment(mc: MultiCol, R: { first: number; end: number }, start: [number, number], room: number, pageTop: boolean, whole: boolean):
    { slices: Slice[]; cells: CellPiece[]; rules: PageBox[]; height: number; next: [number, number] | null; last: number } | null {
    const box = this.columnBox(mc, this.columnWidth(R.first));
    const regionStart = start[0] === R.first && start[1] === 0, lastOf = R.end - 1;
    const fill = (h: number) => {
      const cols: { slices: Slice[]; cells: CellPiece[]; bottom: number; floats: readonly Placed[]; cut?: true }[] = [];
      let at: [number, number] | null = start;
      let forced = false;
      for (let c = 0; c < mc.count && at; c++) {
        const { page, next, bottom: end, floats } = this.buildPage(at[0], at[1], [], R.end, h, { column: c, keepTop: regionStart && c === 0, whole });
        // Where a table ends: its cells reach under their text.
        let bottom = end + (!next && this.doc.blocks[lastOf].cell ? rootTable(this.doc.blocks[lastOf].cell!).marginAfter : 0);
        for (const s of page.slices) {
          const bi = this.doc.indexOf(s.block);
          let b = s.y + this.span(bi, s.from, s.to);
          // The last block's margin-bottom stays in the element.
          if (bi === lastOf && !this.doc.blocks[bi].cell && s.to === this.heights(bi).length) b += this.style(bi).marginAfter;
          bottom = Math.max(bottom, b);
        }
        at = next ? [next.block, next.line] : null;
        cols.push({ slices: page.slices, cells: page.cells ?? [], bottom, floats, ...(at && at[1] === 0 && this.style(at[0]).columnBreak ? { cut: true } : {}) });
        // A page break inside the element ends the page here.
        if (at && at[1] === 0 && this.breaksBefore(at[0])) { forced = true; break; }
      }
      return { cols, next: at, forced };
    };
    let r = fill(room);
    if (!r.cols.length || !r.cols[0].slices.length) return null;
    // What its last line may have past the foot is no reason to leave the page.
    const low = r.cols[0].slices.at(-1)!, past = whole || this.doc.get(low.block).cell ? 0 : this.footSpare(this.style(this.doc.indexOf(low.block)));
    if (!pageTop && r.cols[0].bottom > room + past + 1e-6) return null;
    if (r.next === null) {
      // Balance: the least height in which the rest fits in the columns.
      let lo = 0, hi = room;
      for (let k = 0; k < 24 && hi - lo > 1 / 128; k++) {
        const mid = (lo + hi) / 2;
        if (fill(mid).next === null) hi = mid; else lo = mid;
      }
      r = fill(Math.ceil(hi * 64) / 64);
      if (r.next !== null) r = fill(room);
    }
    if (mc.stretch !== undefined && r.next && !r.forced) this.stretch(r.cols, mc.stretch, room);
    const slices: Slice[] = [], cells: CellPiece[] = [];
    let height = 0, last = start[0];
    r.cols.forEach((col, c) => {
      let from = 0;
      for (const s of col.slices) {
        const i = this.doc.indexOf(s.block), dx = this.columnDx(i, mc, c);
        slices.push(dx ? { ...s, dx } : { ...s });
        last = Math.max(last, i);
        // The cells of its table that stand in this column.
        const cell = this.doc.blocks[i].cell, id = cell && rootTable(cell).id;
        for (; id !== undefined && from < col.cells.length && (col.cells[from].root ?? col.cells[from].table) === id; from++) cells.push({ ...col.cells[from], x: col.cells[from].x + dx });
      }
      height = Math.max(height, col.bottom);
    });
    // A line in the middle of the space between two columns that both have something in them, as high as the highest column.
    const rules: PageBox[] = [], { rule } = mc;
    if (rule) for (let c = 1; c < r.cols.length; c++) {
      if (!r.cols[c].slices.length) continue;
      const [l, z] = box.x[c] < box.x[c - 1] ? [c, c - 1] : [c - 1, c];
      rules.push({ x: (box.x[l] + box.widths[l] + box.x[z] - rule.width) / 2, y: 0, width: rule.width, height, ...(rule.style ? { border: { left: rule } } : { background: rule.color }) });
    }
    return { slices, cells, rules, height, next: r.next, last };
  }

  /**
   * A column that ends before the longest one of its page is stretched to end with it
   *: what is missing is shared by the spaces before its
   * paragraphs, headings and tables. One that would need more than `most` in each stays as it is.
   */
  private stretch(cols: { slices: Slice[]; cells: CellPiece[]; bottom: number; floats: readonly Placed[]; cut?: true }[], most: number, room: number) {
    const tableOf = (s: Slice) => { const { cell } = this.doc.get(s.block); return cell && rootTable(cell); };
    // Where a column ends: the last baseline of its text, or the foot of a table or a picture.
    const ends = cols.map(({ slices, bottom }) => {
      const s = slices.at(-1);
      if (!s) return 0;
      const i = this.doc.indexOf(s.block);
      if (tableOf(s) || this.doc.blocks[i].text === '\ufffc') return bottom;
      return s.y + this.span(i, s.from, s.to - 1) + this.baselines(i)[s.to - 1];
    });
    const goal = Math.max(...ends);
    cols.forEach((col, c) => {
      const need = goal - ends[c];
      if (need < 0.01 || col.cut || col.bottom + need > room + 1e-6) return;
      // Not beside a float: the lines there are as long as it leaves them.
      const opens = col.slices.map((s, k) => k > 0 && s.from === 0 && !s.repeat && !(tableOf(s) && tableOf(s) === tableOf(col.slices[k - 1])) && !col.floats.some((f) => f.y < s.y - (s.down ?? 0) - 0.01 && f.y + f.height > s.y - (s.down ?? 0) + 0.01));
      const n = opens.filter(Boolean).length;
      if (!n || need / n > most + 1e-6) return;
      let by = 0;
      const tables = new Map<number, number>();
      col.slices = col.slices.map((s, k) => {
        if (opens[k]) by += need / n;
        const t = tableOf(s);
        if (t && !tables.has(t.id)) tables.set(t.id, by);
        return { ...s, y: s.y + by };
      });
      col.cells = col.cells.map((b) => ({ ...b, y: b.y + (tables.get(b.root ?? b.table) ?? 0) }));
      col.bottom += need;
    });
  }

  /** Tables: column widths, rows, and where each cell's blocks stand. */
  readonly tables = new Tables({
    doc: () => this.doc,
    column: (i) => {
      const mc = this.doc.blocks[i]?.multicol;
      const W = i >= 0 && i < this.doc.blocks.length ? this.columnWidth(i) : this.page.width;
      if (!mc) return { left: 0, width: W };
      // In columns the table's insets hold the element's. In columns of different widths it is made for the narrowest.
      const box = this.columnBox(mc, W);
      return { left: box.x[0] - mc.insetLeft, width: Math.min(...box.widths) + mc.insetLeft + mc.insetRight };
    },
    ownInsets: (i) => { const st = this.ownStyle(i); return { left: st.insetLeft ?? 0, right: st.insetRight ?? 0, marginBefore: st.marginBefore, marginAfter: st.marginAfter }; },
    contentWidths: (i) => this.contentWidths(i),
    heights: (i) => this.heights(i),
    baselines: (i) => this.baselines(i),
    refit: () => { this.cellStyles = new WeakMap(); },
    flow: (blocks) => this.cellFlow(blocks),
  });
  private cellStyles = new WeakMap<Block, BlockStyle>();
  private shownMemo = new WeakMap<Block, { version: number; text: string; runs: Block['runs']; format: Block['format']; cell: Block['cell']; scale: number; to: Block }>();

  /**
   * The block as it is measured and drawn: the document's own, or in a table that was made to fit
   * (`--pagehtml-table-fit`) the same words in smaller letters. Never a block to change or to save.
   */
  shown(i: number): Block {
    const b = this.doc.blocks[i], fit = b.cell && b.note === undefined ? this.tables.fit(b.cell.table) : null;
    if (!fit) return b;
    const m = this.shownMemo.get(b);
    if (m && m.version === b.version && m.text === b.text && m.runs === b.runs && m.format === b.format && m.cell === b.cell && m.scale === fit.scale) return m.to;
    const to = fitted(b, fit);
    this.shownMemo.set(b, { version: b.version, text: b.text, runs: b.runs, format: b.format, cell: b.cell, scale: fit.scale, to });
    return to;
  }
  /** The size of a block's letters in a table that was made to fit; undefined in any other place. */
  private scaleOf(i: number): number | undefined {
    const { cell, note } = this.doc.blocks[i];
    return cell && note === undefined ? this.tables.fit(cell.table)?.scale : undefined;
  }
  private scaled(i: number): { scale?: number } { const scale = this.scaleOf(i); return scale === undefined ? {} : { scale }; }

  /** The tables that were made to fit, in the order of the document. */
  shrunk(): Shrunk[] {
    const out: Shrunk[] = [], seen = new Set<TablePos>();
    for (const b of this.doc.blocks) {
      if (!b.cell || b.note !== undefined) continue;
      const t = rootTable(b.cell);
      if (seen.has(t)) continue;
      seen.add(t);
      const fit = this.tables.fit(t);
      if (fit) out.push({ table: t.id, block: b.id, page: this.pageOfBlock(b.id), ...fit });
    }
    return out;
  }

  /**
   * The tables that keep to the page by what no other program knows: made to fit, or on their side. The share of its
   * size each would fit the width of the text in, straight; one on its side is not made smaller than half.
   */
  printedElsewhere(): { block: number; share: number }[] {
    const out: { block: number; share: number }[] = [], seen = new Set<TablePos>();
    this.doc.blocks.forEach((b) => {
      if (!b.cell || b.note !== undefined) return;
      const t = rootTable(b.cell);
      if (seen.has(t)) return;
      seen.add(t);
      const scale = this.tables.fit(t)?.scale;
      if (t.turn) out.push({ block: b.id, share: Math.floor(100 * Math.max(0.5, Math.min(1, (scale ?? 1) * this.contentWidth(Math.max(0, this.pageOfBlock(b.id))) / this.tables.intrinsic(t).min))) / 100 });
      else if (scale !== undefined) out.push({ block: b.id, share: Math.round(scale * 100) / 100 });
    });
    return out;
  }

  /** After the document changed: tables are measured again, and their blocks' widths with them. */
  private tablesChanged() {
    this.tables.clear();
    this.placedIndex = null;
    this.sidewaysIndex = null;
    this.overMemo = new WeakMap();
    this.regions.clear();
    this.cellStyles = new WeakMap();
  }

  /**
   * A block's min-content and max-content widths (for a table cell): its pieces between
   * places to break, and its lines broken only where it must break. An image whose width
   * or max-width is a percentage takes no room in the min (CSS Sizing 3, §5.2.2).
   */
  contentWidths(i: number): { min: number; max: number } {
    const b = this.shown(i);
    const st = this.ownStyle(i);
    const runs: StyledRange[] | undefined = b.runs && this.resolver ? b.runs.map((r, k, all) => ({ start: r.start, end: r.end, joined: k > 0 && sameLook(all[k - 1], r), style: r.image ? this.imageStyle(r.image, r.style, Infinity, this.pageRoom(i), b.note !== undefined) : this.resolver!.textStyle(r.style) })) : undefined;
    const p: ParagraphSpec = { text: b.text, style: st.text, runs, indent: this.indent(i), dir: b.dir === 'ltr' ? 'ltr' : 'rtl', calls: callsOf(b.runs), tabs: this.tabs(i), ...hyphensOf(b, st), ...fillsOf(st), ...((r) => (r ? { readings: r } : {}))(this.readings(i)) };
    const pct = (v: unknown) => typeof v === 'object' && v !== null;
    const zero = b.runs?.some((r) => r.image && (pct(r.image.width) || pct(r.image.maxWidth)))
      ? (start: number) => { const r = b.runs!.find((x) => x.start === start); return !!r?.image && (pct(r.image.width) || pct(r.image.maxWidth)); }
      : undefined;
    const w = contentWidths(itemize(p, this.shaper), zero);
    // A float asks for its own width, and to have the text beside it.
    for (const k of this.floating(i)) { const f = imageBox(b.runs![k].image!, Infinity, this.pageRoom(i)).width; if (Number.isFinite(f)) { if (!pct(b.runs![k].image!.width)) w.min = Math.max(w.min, f); w.max += f; } }
    if (b.text.includes('\t')) w.max = Math.max(...breakTabs(p, this.shaper, Infinity).map((l) => l.natural));
    return w;
  }

  /** The block's tab stops, and where its edges are among them: from its column's, or its cell's content. */
  private tabs(i: number): ParagraphTabs {
    const b = this.shown(i), st = this.ownStyle(i), cell = b.note === undefined ? b.cell : undefined, mc = b.note === undefined && !cell ? b.multicol : undefined;
    const left = (st.insetLeft ?? 0) - ((cell && this.tables.pad(cell, 'left')) ?? mc?.insetLeft ?? 0), right = (st.insetRight ?? 0) - ((cell && this.tables.pad(cell, 'right')) ?? mc?.insetRight ?? 0);
    return { stops: st.tabStops ?? [], size: st.tabSize ?? 48, origin: b.dir === 'rtl' ? right : left, room: Math.max(0, b.dir === 'rtl' ? left : right), hanging: st.indent < 0 };
  }

  /** Where the text of the first line starts: the indent, and past it a marker that opens the line. */
  indent(i: number): number {
    const st = this.ownStyle(i);
    if (!st.markerInside || !st.marker) return st.indent - (st.hanging?.first && (st.align === 'justify' || st.align === 'start') ? this.openingHangs(i, st) : 0);
    const text = st.marker + (st.markerTail ?? ' '), style = st.markerText ?? st.text, tab = text.indexOf('\t');
    if (tab < 0) return st.indent + this.shaper.width(text, style);
    const x = st.indent + this.shaper.width(text.slice(0, tab), style), stop = nextStop(this.tabs(i), x);
    return Number.isFinite(stop.at) ? Math.max(x, stop.at) : x;
  }

  /** Px of a mark that opens a paragraph which stand before its edge (`hanging-punctuation: first`). */
  private openingHangs(i: number, st: BlockStyle): number {
    const b = this.shown(i);
    if (!OPENS.test(b.text)) return 0;
    const p: ParagraphSpec = { text: b.text, style: st.text, runs: b.runs && this.resolver ? b.runs.slice(0, 1).map((r) => ({ start: 0, end: b.text.length, style: this.resolver!.textStyle(r.style) })) : undefined, indent: 0, dir: b.dir === 'ltr' ? 'ltr' : 'rtl', calls: callsOf(b.runs), hanging: { ...st.hanging!, room: this.hangRoom(i, 'start') } };
    return hangsAt(p, this.shaper, 0, 'first');
  }
  /** How far a mark may go past an edge of the block: in a cell, over its padding, to its border. From what the block itself says: the width of a table is measured by the indents in it. */
  private hangRoom(i: number, side: 'start' | 'end'): number {
    const b = this.doc.blocks[i], cell = b.note === undefined ? b.cell : undefined;
    if (!cell) return Infinity;
    const st = this.ownStyle(i), right = (b.dir === 'rtl') === (side === 'start');
    return Math.max(0, ((right ? st.insetRight : st.insetLeft) ?? 0) - (cell.border?.[right ? 'right' : 'left']?.width ?? 0));
  }

  /** Width of the block's lines: the column, less the block's insets. In columns of different widths, of the one `dx` px from the first. */
  width(i: number, dx = 0): number {
    const st = this.style(i), mc = dx ? this.uneven(i) : undefined;
    const w = this.columnWidth(i) - (st.insetLeft ?? 0) - (st.insetRight ?? 0);
    if (mc) { const box = this.columnBox(mc, this.columnWidth(i)); return w + box.widths[this.columnOf(i, dx)!] - box.width; }
    // In a table cell, a micro-pixel of slack: a line exactly as wide as its cell's content at
    // max-content width fits, whatever the order its widths were added in.
    return this.doc.blocks[i].cell && this.doc.blocks[i].note === undefined ? w + 1e-6 : w;
  }

  /** The block as the line breaker sees it: text, styles of its runs, indent. */
  /** How far from the block's edge the lines under its first word start: without the sign of a note, which stands over them. */
  private openingOf(b: Block, p: ParagraphSpec, o: NonNullable<BlockStyle['opening']>): ParagraphSpec['opening'] {
    const end = b.text.search(/[ \u00a0\t\n]/);
    if (end < 1 || b.text.includes('\t')) return undefined;
    let width = Math.max(0, p.indent), at = 0;
    for (const r of [...(b.runs ?? []).filter((x) => x.note !== undefined && x.start < end), { start: end, end }]) { if (r.start > at) width += measure(p, this.shaper, at, r.start); at = r.end; }
    return { lines: o.lines, width: width + (o.gap ?? this.shaper.width(' ', p.style)) };
  }

  paragraph(i: number, dx = 0): ParagraphSpec {
    const b = this.shown(i);
    const st = this.style(i);
    // An image's line must fit the page: the image, and below the baseline the block's strut.
    const strutBelow = () => { const e = extents(st.text); return e.desc + (st.lineHeight - e.asc - e.desc) / 2; };
    const runs: StyledRange[] | undefined = b.runs && this.resolver ? b.runs.map((r, k, all) => ({ start: r.start, end: r.end, joined: k > 0 && sameLook(all[k - 1], r), style: r.image ? this.imageStyle(r.image, r.style, this.width(i, dx), this.pageRoom(i) - strutBelow(), b.note !== undefined) : this.resolver!.textStyle(r.style) })) : undefined;
    const p: ParagraphSpec = { text: b.text, style: st.text, runs, indent: this.indent(i), dir: b.dir === 'ltr' ? 'ltr' : 'rtl', calls: callsOf(b.runs), tabs: this.tabs(i), ...hyphensOf(b, st), ...fillsOf(st), ...((r) => (r ? { readings: r } : {}))(this.readings(i)) };
    if (st.hanging && st.align !== 'center') p.hanging = { ...st.hanging, room: this.hangRoom(i, 'end'), ...(st.centerLast ? { centered: true } : {}) };
    if (st.opening) p.opening = this.openingOf(b, p, st.opening);
    if (st.breakWords) p.breakWords = this.width(i, dx);
    // Beside commentaries a line is tried before the page is made, and what comes after it is not known.
    if (p.lastMin && (this.mayAround(i) || this.aroundOf(i) !== undefined)) p.lastMin = undefined;
    return p;
  }

  private readingMemo = new Map<number, { version: number; scale?: number; all: Reading[] }>();
  /** What is read above stretches of a block, in half the size of the first letter under it. */
  readings(i: number): readonly Reading[] | undefined {
    const b = this.shown(i);
    if (!this.resolver || !b.runs?.some((r) => r.style.wrap && readingOf(r.style))) return undefined;
    const has = this.readingMemo.get(b.id);
    if (has?.version === b.version && has.scale === this.scaleOf(i)) return has.all;
    const st = this.ownStyle(i), resolver = this.resolver, bare: ParagraphSpec = { text: b.text, style: st.text, indent: 0, dir: b.dir === 'ltr' ? 'ltr' : 'rtl', runs: b.runs.map((r) => ({ start: r.start, end: r.end, style: resolver.textStyle(r.style) })) };
    const all = readingsIn(b).map((r) => {
      const look = { ...r.style, key: `${r.style.key}\u0002rt`, fontSize: r.style.fontSize / 2, letterSpacing: 0 }, style = resolver.textStyle(look), width = this.shaper.width(r.text, style), e = extents(style);
      const up = Math.max(...b.runs!.filter((x) => x.start < r.end && x.end > r.start).map((x) => extents(resolver.textStyle(x.style)).asc)) + e.desc;
      return { start: r.start, end: r.end, text: r.text, style, look: { ...look, verticalAlign: r.style.verticalAlign }, width, up, top: up + e.asc, more: width - measure(bare, this.shaper, r.start, r.end) };
    });
    this.readingMemo.set(b.id, { version: b.version, scale: this.scaleOf(i), all });
    return all;
  }

  /** An image that floats, in a note: there it stands in the line. */
  private inNote = new WeakMap<InlineImage, InlineImage>();
  private images = new WeakMap<InlineImage, Map<string, TextStyle>>();
  /** An image's style on a line of this width, under this height: its size, as imageSize computes it. */
  private imageStyle(img: InlineImage, look: InlineStyle, width: number, height: number, note = false): TextStyle {
    if (img.math) return this.mathStyle(img, look, width, height);
    if (note && (img.float || img.place)) { const { float: _, place: __, ...rest } = img; img = this.inNote.get(img) ?? (this.inNote.set(img, rest), rest); }
    let m = this.images.get(img);
    if (!m) this.images.set(img, (m = new Map()));
    const key = `${width}|${height}`;
    let t = m.get(key);
    if (!t) {
      const box = imageBox(img, width, height), away = !!(img.float || img.place), size = away ? { width: 0, height: 0 } : { width: box.width, height: box.height };
      t = { key: `\u0000img:${size.width}x${size.height}`, size: 0, stack: EMPTY_STACK, image: { ...size, ...(isPlain(img) && !away ? {} : { box }), ...(away ? { float: true as const } : {}) } };
      m.set(key, t);
    }
    return t;
  }

  private drawnOnce = new Map<string, string>();
  /** The source to draw an image from: a drawing with words in it has them as outlines of the document's fonts, as an image sees no font of the page. */
  drawnSrc(src: string): string {
    // A picture is in the file. One that is somewhere else is not asked for.
    if (!src.startsWith('data:')) return '';
    if (!this.resolver || !src.startsWith('data:image/svg+xml') || !/%3Ctext|<text|base64/i.test(src)) return src;
    let out = this.drawnOnce.get(src);
    if (out === undefined) {
      const s = readSvg(src);
      out = s?.items.some((i) => i.kind === 'text') ? svgUrl(svgText({ ...s, items: s.items.flatMap((i) => (i.kind === 'text' ? this.outlined(i) : [i])) })) : src;
      if (this.drawnOnce.size > 200) this.drawnOnce.clear();
      this.drawnOnce.set(src, out);
    }
    return out;
  }
  private outlined(t: SvgText): SvgShape[] {
    const st = this.resolver!.textStyle({ fontFamily: t.family ? t.family.split(',').map((f) => f.trim().replace(/^['"]|['"]$/g, '')) : [...(this.doc.blocks.find((b) => b.format)?.format?.base?.fontFamily ?? []), 'serif'], fontSize: t.size, fontWeight: t.bold ? 700 : 400, fontStyle: t.italic ? 'italic' : 'normal', lang: '' } as InlineStyle), levels = paragraphLevels({ text: t.text, dir: t.rtl ? 'rtl' : 'ltr' } as ParagraphSpec);
    let runs: { a: number; z: number; level: number }[] = [];
    for (let i = 0; i < t.text.length; i++) { const last = runs[runs.length - 1]; if (last && last.level === levels[i]) last.z = i + 1; else runs.push({ a: i, z: i + 1, level: levels[i] }); }
    // Runs of a level and over it are turned round, from the highest down (UAX #9, L2).
    for (let l = Math.max(0, ...runs.map((r) => r.level)); l > 0; l--) for (let i = 0; i < runs.length; i++) { let j = i; while (j < runs.length && runs[j].level >= l) j++; if (j > i + 1) runs = [...runs.slice(0, i), ...runs.slice(i, j).reverse(), ...runs.slice(j)]; if (j > i) i = j; }
    const glyphs: { path: string; k: number; x: number; y: number; wide: number }[] = [];
    let pen = 0;
    for (const r of runs) {
      const text = t.text.slice(r.a, r.z), rtl = r.level % 2 === 1;
      let to = pen;
      for (const g of this.shaper.glyphs(text, st, contextScript(t.text, r.a), rtl ? 'rtl' : 'ltr')) { const f = st.stack.faces[g.face]; to = Math.max(to, pen + g.x + g.advance); glyphs.push({ path: f.font.glyphToPath(g.glyph), k: (t.size) / f.upem, x: pen + g.x, y: -g.y, wide: g.advance }); }
      pen = to;
    }
    const from = t.anchor === 'middle' ? -pen / 2 : (t.anchor === 'end') !== t.rtl ? -pen : 0, [a, b, c, d, e, f] = t.m, steps: Step[] = [];
    // On a path (SVG 2, §11.8.3) each letter stands at its middle, turned as the path goes there; its marks go with it.
    const way = t.on && pathWalk(pathSteps(t.on.d)), wide = glyphs.filter((g) => g.wide > 0);
    for (const g of glyphs) {
      let put = (x: number, y: number): [number, number] => [from + x, y];
      if (way) {
        const of = g.wide > 0 || !wide.length ? g : wide.reduce((m, w) => (Math.abs(w.x + w.wide / 2 - g.x) < Math.abs(m.x + m.wide / 2 - g.x) ? w : m)), mid = of.x + of.wide / 2, s = way.length * t.on!.at + from + mid;
        if (s < 0 || s > way.length) continue;
        const at = way.at(s), cos = Math.cos(at.turn), sin = Math.sin(at.turn);
        put = (x, y) => [at.x + (x - mid) * cos - y * sin, at.y + (x - mid) * sin + y * cos];
      }
      for (const p of pathSteps(g.path)) {
        const q = [p[0]] as unknown as Step;
        for (let i = 1; i < p.length; i += 2) { const [x, y] = put(g.x + (p[i] as number) * g.k, g.y - (p[i + 1] as number) * g.k); (q as unknown[]).push(a * x + c * y + e, b * x + d * y + f); }
        steps.push(q);
      }
    }
    return steps.length ? [{ kind: 'path', steps, fill: t.fill, stroke: null, fillOpacity: t.opacity, strokeOpacity: 1, width: 0, cap: 'butt', join: 'miter' }] : [];
  }

  private mathWords?: InlineStyle;
  private maths = new WeakMap<InlineImage, Map<string, TextStyle>>();
  private setter?: MathSetter | null;
  /** How long a line of these words is in a drawing, px. */
  drawnLength(text: string, size: number, bold = false, family = ''): number {
    const [i] = this.resolver ? this.outlined({ kind: 'text', text, m: [1, 0, 0, 1, 0, 0], size, family, bold, italic: false, anchor: 'start', rtl: false, fill: '#000', opacity: 1 }) : [], xs = i?.steps.flatMap((p) => p.slice(1).filter((_x, k) => !(k % 2)) as number[]) ?? [];
    return xs.length ? xs.reduce((m, x) => Math.max(m, x), 0) - Math.min(0, xs.reduce((m, x) => Math.min(m, x), 0)) : text.length * size * 0.5;
  }
  /** An equation by itself, black, as it will be drawn: with the room its drawing has round it. */
  equation(math: MathEl, size: number): { src: string; width: number; height: number } | null {
    const base = this.doc.blocks.find((b) => b.format)?.format?.base;
    if (!base) return null;
    const e = this.mathStyle(mathImage(math), { ...base, fontSize: size, color: '#000000' }, Infinity, Infinity).image!, p = 2 * (e.pad ?? 0);
    return e.src ? { src: e.src, width: e.width + p, height: e.height + p } : null;
  }
  /** An equation, in the size and the color of the letters around it. One wider than the line, or higher than the page, is drawn smaller. */
  private mathStyle(img: InlineImage, look: InlineStyle, width: number, height: number): TextStyle {
    let m = this.maths.get(img);
    if (!m) this.maths.set(img, (m = new Map()));
    const color = plainColor(look.color), key = `${look.fontSize}|${color}|${width}|${height}|${look.fontFamily}|${look.lang}`;
    let t = m.get(key);
    if (t) return t;
    // Words in it that its font has no letters for are in the font of the text round it, never bold: its own are not.
    this.mathWords = { ...look, letterSpacing: 0, fontWeight: 400, fontStyle: 'normal' };
    if (this.setter === undefined) {
      const font = this.resolver?.fonts.math();
      this.setter = font ? new MathSetter(font, { glyphs: (text, size) => {
        const st = this.resolver!.textStyle({ ...this.mathWords!, fontSize: size }), e = extents(st);
        return { glyphs: this.shaper.glyphs(text, st), faces: st.stack.faces, width: this.shaper.width(text, st), ...e };
      } }) : null;
    }
    // With no font for equations its place is kept, empty.
    const e = this.setter?.set(img.math!, look.fontSize, color) ?? { width: look.fontSize, asc: look.fontSize * 0.7, desc: 0, svg: '' }, k = Math.min(1, width / e.width || 1, height / (e.asc + e.desc) || 1);
    const w = e.width * k, h = (e.asc + e.desc) * k;
    t = { key: `\u0000math:${w}x${h}`, size: 0, stack: EMPTY_STACK, image: { width: w, height: h, depth: e.desc * k, pad: MathSetter.pad(look.fontSize) * k, src: e.svg } };
    m.set(key, t);
    return t;
  }

  /** The lines of a block in columns of different widths or beside floats, by its cuts. */
  private cutEntry(i: number, mc: MultiCol | undefined): BrokenBlock {
    const b = this.shown(i), cuts: Cut[] = this.cuts.get(b.id) ?? [{ line: 0, col: 0, left: 0, right: 0, gap: 0 }], box = mc && this.columnBox(mc, this.columnWidth(i));
    // A line beside a float is filled as it comes: the lines above it stood on the page before the float was met.
    const beside = this.cuts.has(b.id) && (!mc || cuts.some((c) => c.left || c.right || c.gap) || this.floating(i).length > 0);
    const key = `${box?.widths ?? this.width(i)}|${beside}|${cuts.map((c) => `${c.line},${c.col},${c.left},${c.right},${c.gap}`).join(' ')}`;
    let all = this.cutBlocks.get(b.id);
    if (!all || all.version !== b.version || all.scale !== this.scaleOf(i)) this.cutBlocks.set(b.id, (all = { version: b.version, scale: this.scaleOf(i), by: new Map(), at: new Map() }));
    let e = all.by.get(key);
    if (!e) {
      const st = this.style(i), t0 = performance.now(), said = cuts.map((c) => `${c.line},${c.col},${c.left},${c.right},${c.gap}`), of = `${box?.widths ?? this.width(i)}|${beside}`, last = all.last?.of === of ? all.last : undefined;
      let same = 0;
      while (last && same < said.length && last.cuts[same] === said[same]) same++;
      // The last of those that are the same goes on further now: its lines are as they were broken.
      const from = Math.max(0, same - 1), upTo = same ? cuts[from].line : 0, heights = last?.heights.slice(0, upTo) ?? [], baselines = last?.baselines.slice(0, upTo) ?? [], steps = last?.steps.slice(0, same) ?? [];
      const how: Breaking = this.howOf(st, beside), gaps: number[] = last?.gaps.slice(0, upTo) ?? [];
      let lines: Line[] = [];
      const { at } = all, paragraph = (dx: number) => { let p = at.get(dx); if (!p) at.set(dx, (p = this.paragraph(i, dx))); return p; };
      cuts.forEach(({ line, col, left, right, gap }, k) => {
        if (k < from) return;
        const dx = box ? box.x[col] - box.x[0] : 0, p = paragraph(dx), next = cuts[k + 1]?.line ?? Infinity, width = Math.max(1, this.width(i, dx) - left - right);
        // All of it stood before this cut: there is no more to break.
        lines = steps[k] ??= k && lines.length && lines.length <= line ? lines : breakOn(p, this.shaper, width, how, lines.slice(0, line), beside);
        if (st.align !== 'justify') for (const l of lines) { l.wordSpacing = 0; l.ratio = 0; }
        for (let l = line; l < Math.min(next, lines.length); l++) {
          [heights[l], baselines[l]] = this.lineBox(b, p, st, lines[l]);
          const hung = lines[l].hung ?? 0;
          if (left || right || hung) lines[l].room = { left: left + (b.dir === 'ltr' ? hung : 0), width: width - hung };
        }
        if (st.align === 'justify') fill(p, this.shaper, width, lines.slice(0, Math.min(next, lines.length)));
        // One in the row of the line before it adds only what it goes lower.
        if (gap && line < lines.length) { gaps[line] = gap; heights[line] = Math.max(0, heights[line] + gap); baselines[line] += gap; }
      });
      all.last = { of, cuts: said, steps, heights: [...heights], baselines: [...baselines], gaps: [...gaps] };
      if (st.box && heights.length) { heights[0] += st.box.top; baselines[0] += st.box.top; heights[heights.length - 1] += st.box.bottom; }
      this.stats.breakMs += performance.now() - t0;
      this.stats.blocksBroken++;
      e = { version: b.version, ...this.scaled(i), text: b.text, width: this.width(i), lines, heights, baselines, cut: true, ...(gaps.length ? { gaps } : {}) };
      if (all.by.size > 64) all.by.clear();
      all.by.set(key, e);
    }
    this.broken.set(b.id, e);
    return e;
  }

  private entry(i: number, typing?: BrokenBlock): BrokenBlock {
    const b = this.shown(i);
    const mc = this.uneven(i);
    if (mc || this.cuts.has(b.id)) return this.cutEntry(i, mc);
    const hit = this.broken.get(b.id);
    // A block in a table: another cell may have changed its width. With pages of other widths too. A note is as wide as its area or its column on the page of its call.
    if (hit && !hit.cut && hit.version === b.version && hit.scale === this.scaleOf(i) && ((!b.cell && !b.caption && !this.page.widthOf && b.note === undefined) || hit.width === this.width(i))) return hit;
    const st = this.style(i);
    const t0 = performance.now();
    const p = this.paragraph(i);
    const width = this.width(i);
    // Only a justified line may shrink its spaces (CSS Text 3, §7.1): any other line, and a
    // justified one broken line by line (--pagehtml-line-breaking: greedy) that says no `--pagehtml-word-space-min`, fills as a browser does.
    const how = this.howOf(st);
    // Typing: the lines before the one the edit starts in stay as they were.
    let kept: Line[] = [], from = 0;
    // The same words in another look are broken as a whole: the look may be of any line.
    if (typing && !typing.cut && typing.width === width && typing.scale === this.scaleOf(i) && typing.text !== b.text) {
      let same = 0;
      const n = Math.min(typing.text.length, b.text.length);
      while (same < n && typing.text.charCodeAt(same) === b.text.charCodeAt(same)) same++;
      let c = 0;
      while (c + 1 < typing.lines.length && typing.lines[c + 1].start <= same) c++;
      kept = typing.lines.slice(0, c);
      from = typing.lines[c]?.start ?? 0;
    }
    const lines = kept.length ? breakRest(p, this.shaper, width, how, kept, from) : breakParagraph(p, this.shaper, width, how);
    this.stats.breakMs += performance.now() - t0;
    this.stats.blocksBroken++;
    const e = this.filled(i, p, st, width, lines);
    if (kept.length || typing?.typing) e.typing = true;
    this.broken.set(b.id, e);
    return e;
  }

  /** A block broken into these lines: each filled, with its height. */
  private filled(i: number, p: ParagraphSpec, st: BlockStyle, width: number, lines: Line[]): BrokenBlock {
    const b = this.shown(i);
    // Only a justified line is filled: in any other the spaces keep their own width.
    if (st.align !== 'justify') for (const line of lines) { line.wordSpacing = 0; line.ratio = 0; } else fill(p, this.shaper, width, lines);
    const heights: number[] = [];
    const baselines: number[] = [];
    for (const line of lines) {
      const [h, base] = this.lineBox(b, p, st, line);
      heights.push(h);
      baselines.push(base);
    }
    // The block's own border and padding are part of its first line and its last
    // for the page, so a page break leaves them where box-decoration-break: slice does.
    if (st.box && heights.length) { heights[0] += st.box.top; baselines[0] += st.box.top; heights[heights.length - 1] += st.box.bottom; }
    return { version: b.version, ...this.scaled(i), text: b.text, width, lines, heights, baselines };
  }

  // A paragraph a line longer or shorter, so that two open pages end at one height (`even`). It is whole on the two, and
  // so what is before them and after them does not hang on it: a page that is built over again starts from the lines it
  // has of its own, and pages that stay (`update`) bring theirs back.

  /** Paragraphs that stand in other lines than their own: those, and what they have now. */
  private eased = new Map<number, { own: BrokenBlock; now: BrokenBlock }>();
  /** What was eased for a page and the next. */
  private easedFor = new WeakMap<Page, { id: number; own: BrokenBlock; now: BrokenBlock }>();
  /** By a paragraph's own lines: a line less, and one more. */
  private others = new WeakMap<BrokenBlock, Map<number, BrokenBlock | null>>();
  private ease(e: { id: number; own: BrokenBlock; now: BrokenBlock }, page: Page) {
    this.broken.set(e.id, e.now);
    this.eased.set(e.id, { own: e.own, now: e.now });
    this.easedFor.set(page, e);
  }
  /** A page is built with block `id` on it: the lines are its own again. */
  private uneased(id: number) {
    const e = this.eased.get(id);
    if (!e) return;
    if (this.broken.get(id) === e.now) this.broken.set(id, e.own);
    this.eased.delete(id);
  }
  /** Block i in a line more or less than its own, where that can be. */
  private resized(i: number, by: 1 | -1): BrokenBlock | null {
    const own = this.entry(i), all = this.others.get(own) ?? this.others.set(own, new Map()).get(own)!;
    let hit = all.get(by);
    if (hit === undefined) {
      const st = this.style(i), p = this.paragraph(i), lines = resized(p, this.shaper, own.width, this.howOf(st), own.lines, by);
      all.set(by, (hit = lines && this.filled(i, p, st, own.width, lines)));
    }
    return hit;
  }
  /** The paragraphs that are whole on these two pages and may be a line longer or shorter. */
  private easy(l: Page, r: Page): number[] {
    const out: number[] = [], begun = new Set<number>();
    for (const s of [...l.slices, ...r.slices]) {
      if (s.repeat || s.turn) continue;
      if (!s.from) begun.add(s.block);
      const i = this.doc.indexOf(s.block), b = this.doc.blocks[i];
      if (!begun.has(s.block) || b.cell || b.caption || b.multicol || b.note !== undefined || this.cuts.has(s.block) || this.style(i).align !== 'justify') continue;
      const e = this.entry(i);
      if (s.to === e.lines.length && s.to >= EASY && !e.typing) out.push(i);
    }
    return out;
  }

  /**
   * Height of a line and its baseline (CSS 2.1 §10.8): every inline box on the line, and
   * the block's strut, is its line-height tall with the half-leading split above and
   * below its glyphs; super- and subscript move a box up or down.
   */
  private lineBox(b: Block, p: ParagraphSpec, st: BlockStyle, line: Line): [number, number] {
    const strut = extents(st.text);
    const half = (st.lineHeight - strut.asc - strut.desc) / 2;
    let above = strut.asc + half, below = strut.desc + half;
    if (b.runs && p.runs) {
      for (let r = runAt(p.runs, line.start); r < b.runs.length && b.runs[r].start < Math.max(line.end, line.start + 1); r++) {
        const run = b.runs[r];
        // An image sits on the baseline: its box is the image, with no strut or leading of its own (CSS 2.1 §10.8).
        const img = p.runs[r].style.image;
        if (img) { const up = shiftOf(run.style, st.text.size); above = Math.max(above, img.height - (img.depth ?? 0) + up); if (img.depth) below = Math.max(below, img.depth - up); continue; }
        const e = extents(p.runs[r].style);
        const h = (run.style.lineHeight - e.asc - e.desc) / 2;
        const shift = shiftOf(run.style, st.text.size);
        above = Math.max(above, e.asc + h + shift);
        below = Math.max(below, e.desc + h - shift);
      }
    }
    for (const r of (b.runs && this.readings(this.doc.indexOf(b.id))) || []) if (r.start < line.end && r.end > line.start) above = Math.max(above, r.top + shiftOf(r.look, st.text.size));
    if (st.lineMin && above + below < st.lineMin) above = st.lineMin - below;
    // On a grid: up to a whole number of its rows, the text in the middle of them (CSS Rhythmic Sizing).
    if (st.lineStep) { const more = (Math.ceil((above + below) / st.lineStep - 1e-4) * st.lineStep - above - below) / 2; above += more; below += more; }
    const grid = this.gridAt(this.doc.indexOf(b.id));
    if (grid) {
      // Whole rows of the grid, with the baseline where a row has it. What reaches out by less than a quarter of a row (a raised letter, another font) takes none.
      const { step, base } = grid, rows = Math.max(1, Math.ceil((above + below) / step - GRID_OVER)), down = Math.min(rows - 1, Math.max(0, Math.ceil((above - base) / step - GRID_OVER)));
      return [rows * step, base + down * step];
    }
    return [above + below, above];
  }

  /** The grid the lines of a block stand on (`line-snap`): not those of a note or a cell, nor a picture alone. */
  private gridAt(i: number): BlockStyle['grid'] {
    const b = this.doc.blocks[i];
    return b.format?.grid && !b.cell && b.note === undefined && b.text !== '\ufffc' ? this.style(i).grid : undefined;
  }
  /** Where line l of block i starts when it can start at y, px from the top of the page's content or of the columns, which start on the grid: at the next row. */
  private onGrid(i: number, l: number, y: number): number {
    const g = this.gridAt(i), box = l ? 0 : this.style(i).box?.top ?? 0;
    return g ? Math.ceil((y + box) / g.step - 1e-3) * g.step - box : y;
  }

  lines(i: number): Line[] {
    return this.entry(i).lines;
  }

  /** What the block's border and padding add above and below a line: only its first and last have any. */
  private boxAround(i: number, l: number): { top: number; bottom: number } {
    const box = this.style(i).box, gap = this.entry(i).gaps?.[l] ?? 0;
    return { top: gap + (box && l === 0 ? box.top : 0), bottom: box && l === this.heights(i).length - 1 ? box.bottom : 0 };
  }

  /** The line's own box: how far under the top of its place it starts, its height and its baseline, px. */
  lineBoxOf(i: number, l: number): { top: number; height: number; baseline: number } {
    const e = this.entry(i), around = this.boxAround(i, l);
    return { top: around.top, height: e.heights[l] - around.top - around.bottom, baseline: e.baselines[l] - around.top };
  }

  /**
   * The boxes on a page, under its text: table cells, then paragraphs with a border or a
   * background, each where its lines are. An edge the page cuts is open.
   */
  boxesOf(page: Page): PageBox[] {
    const out: PageBox[] = [...(page.cells ?? []), ...(page.rules ?? [])];
    for (const s of [...page.slices, ...(page.notes ?? [])]) {
      const i = this.doc.indexOf(s.block), st = this.style(i), box = st.box;
      if (!box || !(box.border || box.background) || s.to <= s.from || s.turn) continue;
      const x = (st.insetLeft ?? 0) - box.left + (s.dx ?? 0);
      const piece: PageBox = { x, y: s.y, width: this.width(i, s.dx) + box.left + box.right, height: this.span(i, s.from, s.to) };
      if (s.from > 0) piece.openTop = true;
      if (s.to < this.heights(i).length) piece.openBottom = true;
      if (box.border) piece.border = box.border;
      if (box.background) piece.background = box.background;
      out.push(piece);
    }
    return out;
  }

  /** Heights of a block's lines in the flow, px: with its border and padding on the first and the last. */
  heights(i: number): number[] {
    return this.entry(i).heights;
  }

  baselines(i: number): number[] {
    return this.entry(i).baselines;
  }

  /** Height of lines [from, to) of block i. */
  span(i: number, from: number, to: number): number {
    const h = this.entry(i).heights;
    let s = 0;
    for (let k = from; k < to; k++) s += h[k];
    return s;
  }

  breakAll() {
    for (let i = 0; i < this.doc.blocks.length; i++) this.lines(i);
  }

  /** The same in steps (document's steps.ts), one to a block. */
  *breakAllSteps(): Steps<void> {
    for (let i = 0; i < this.doc.blocks.length; i++) { this.lines(i); yield; }
  }

  /** Footnotes: each note's blocks, and the block and offset of its first call. Rebuilt for every layout of pages. */
  private notes = new Map<string, number[]>();
  private firstCall = new Map<string, number>();
  /** Body block index → first calls in it: offset and note. */
  private callsIn = new Map<number, { offset: number; note: string }[]>();

  /** Some block asks for a side (break-before: left, right): a page's side then decides where pages break. */
  private sideBreaks = false;
  /** Some block's margins change places on the other side of the leaf. */
  private mirrors = false;
  /** The first page is a right page: by the page progression, or by the side the first block asks for. */
  private firstRight = true;

  /** Notes of the document share lines: those of one line, or some of any length. */
  private noteRuns: 'compact' | 'inline' | undefined;
  /** How many blocks the document had when the notes were indexed. */
  private indexedLength = -1;

  private indexNotes() {
    this.indexedLength = this.doc.blocks.length;
    this.notes.clear(); this.firstCall.clear(); this.callsIn.clear();
    const blocks = this.doc.blocks;
    this.sideBreaks = false;
    this.mirrors = false;
    this.numbered = [];
    const ran = this.noteRuns;
    this.noteRuns = undefined;
    let firstSide: string | undefined | null = null;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.format?.mirror) this.mirrors = true;
      if (b.note !== undefined) { (this.notes.get(b.note) ?? this.notes.set(b.note, []).get(b.note)!).push(i); if (b.format?.noteRun && this.noteRuns !== 'inline') this.noteRuns = b.format.noteRun; continue; }
      const side = b.cell ? (b.cell.table !== blocks[i - 1]?.cell?.table ? rootTable(b.cell).breakBefore : undefined) : b.format?.breakBefore;
      if (b.format?.pageName !== undefined) this.sideBreaks = true;
      if (b.format?.pageNumber !== undefined) this.numbered.push({ id: b.id, n: b.format.pageNumber });
      if (firstSide === null) firstSide = side;
      if (side === 'left' || side === 'right') this.sideBreaks = true;
      for (const run of b.runs ?? []) {
        if (run.note === undefined || this.firstCall.has(run.note)) continue;
        this.firstCall.set(run.note, i);
        (this.callsIn.get(i) ?? this.callsIn.set(i, []).get(i)!).push({ offset: run.start, note: run.note });
      }
    }
    if (ran && !this.noteRuns) for (const b of blocks) if (b.note !== undefined) this.cuts.delete(b.id);
    // CSS Paged Media 3, §3.4: a side asked for at the start of the document is the first page's side.
    this.firstRight = firstSide === 'right' ? true : firstSide === 'left' ? false : this.page.firstRight ?? true;
  }

  /** Page k is a right page. */
  /** The page that is open together with page k; -1: none is, for the first stands alone. */
  facing(k: number): number { const f = this.opensPair(k) ? k + 1 : k - 1; return f < 0 || f >= this.pages.length ? -1 : f; }
  /** Of two pages open together, the first is a right one: a book that opens from the right. */
  get fromRight(): boolean { return !(this.page.firstRight ?? true); }
  /** Page k is the first of two that are open together. The first page of a book is not, but for one that is made to be (`break-before: verso`). */
  opensPair(k: number): boolean { return this.isRight(k) === this.fromRight; }

  isRight(k: number): boolean {
    return (k % 2 === 0) === this.firstRight;
  }

  /** The page name of page k: that of the block it starts with (CSS Paged Media 3, §5.2), or of `block` while it is being built. */
  pageName(k: number, block?: number): string | undefined {
    const s = this.pages[k]?.start, i = block ?? (s ? this.doc.indexOf((s.later?.[0] ?? s).block) : -1);
    return i >= 0 && i < this.doc.blocks.length ? this.style(i).pageName : undefined;
  }

  /** A page that starts at this line is the first of the pages of its name (`:nth(1 of name)`): the text before it has another. */
  private opensName(i: number, line: number): boolean {
    if (line > 0 || i >= this.doc.blocks.length || this.style(i).pageName === undefined) return false;
    let p = i - 1;
    while (p >= 0 && this.doc.blocks[p].note !== undefined) p--;
    return p < 0 || this.style(p).pageName !== this.style(i).pageName;
  }
  /** The same of page k. A blank page before it is not one. */
  opens(k: number): boolean {
    const p = this.pages[k];
    const at = p && (p.start.later?.[0] ?? p.start);
    return !!p && !p.blank && this.opensName(this.doc.indexOf(at.block), at.line);
  }

  /** What page k is among those of its name: with nothing of the text on it, the first, or neither. `at`: what it starts with, while it is being built. */
  sort(k: number, at?: { block: number; line: number; blank?: boolean }): boolean | 'blank' {
    return (at ? at.blank : this.pages[k]?.blank) ? 'blank' : at ? this.opensName(at.block, at.line) : this.opens(k);
  }

  /** Blocks that give their page a number (`counter-set: page N`), in order. */
  private numbered: { id: number; n: number }[] = [];
  /** A page may have another number than its place: an edit before it can change it. */
  get renumbers(): boolean { return this.numbered.length > 0 || !!this.page.counted; }
  /** The number of page k. */
  pageNumber(k: number): number {
    if (this.stands) return this.stands.number;
    for (let j = this.numbered.length - 1; j >= 0; j--) {
      const { id, n } = this.numbered[j], p = this.pageOfBlock(id);
      if (p <= k) return n + k - p;
    }
    return k + 1;
  }

  /** The content width of page k, px. */
  contentWidth(k: number): number { return this.page.widthOf ? this.page.widthOf(this.pageName(k)) : this.page.width; }

  /** The content height of page k, px. `at`: the block and line it starts with, while it is being built. */
  contentHeight(k: number, at?: { block: number; line: number; blank?: boolean }): number {
    return this.page.heightOf ? this.page.heightOf(k === 0, this.isRight(k), this.pageName(k, at?.block), this.sort(k, at)) : this.page.height;
  }

  private noteAreaOf(k: number, at?: { block: number; line: number; blank?: boolean }): NoteArea | undefined {
    return this.page.notesOf?.(k === 0, this.isRight(k), this.pageName(k, at?.block), this.sort(k, at));
  }
  private noteHeads = new WeakMap<NoteArea, Map<number, NoteHead | undefined>>();
  /** What stands on the line above the notes of page k, where in its column. */
  private noteHead(a: NoteArea, k: number, at?: { block: number }): NoteHead | undefined {
    // On the page of a table on its side there is the line alone.
    if (!a.content || !this.page.noteHead || (at ? this.sidewaysAt(at.block) : this.pages[k]?.turn)) return undefined;
    return this.headIn(a, this.page.widthOf ? this.page.widthOf(this.pageName(k, at?.block)) : this.page.width);
  }
  private headIn(a: NoteArea, width: number): NoteHead | undefined {
    if (!a.content || !this.page.noteHead) return undefined;
    const all = this.noteHeads.get(a) ?? this.noteHeads.set(a, new Map()).get(a)!;
    if (!all.has(width)) all.set(width, this.page.noteHead(this, a, width));
    return all.get(width);
  }
  private noteRoom(k: number, at?: { block: number; line: number; blank?: boolean }): NoteRoom {
    const name = this.pageName(k, at?.block), areas = this.page.areasOf?.(k === 0, this.isRight(k), name, this.sort(k, at));
    if (areas) {
      const side = at ? this.sidewaysAt(at.block) : undefined, across = side ? this.columnWidth(side.first) : this.page.widthOf ? this.page.widthOf(name) : this.page.width;
      return { above: 0, rule: 0, sep: 0, rows: areas.rows.map((r) => r.map((n, j): NoteCell => {
        const own = areas.of[n], cell = this.placeIn(j, r.length, across, areas.gap), high = Math.max(own.line.width, (side ? undefined : this.headIn(own, cell.width))?.height ?? 0);
        return { name: n, ...cell, line: high, room: { above: own.above, rule: 0, sep: own.above + high + own.below, ...(own.columns ? { columns: own.columns } : {}) } };
      })) };
    }
    const a = this.noteAreaOf(k, at);
    return a ? { above: a.above, rule: 0, sep: a.above + Math.max(a.line.width, this.noteHead(a, k, at)?.height ?? 0) + a.below, ...(a.columns ? { columns: a.columns } : {}) } : NOTE_ROOM;
  }
  /** The line above the notes of page k, where `@footnote` says how it looks: its pieces, as boxes with a border. Null: it is as NOTE_AREA has it. */
  noteRules(k: number): PageBox[] | null {
    const a = this.noteAreaOf(k), pg = this.pageAt(k);
    if (this.page.areasOf) {
      const areas = this.page.areasOf(k === 0, this.isRight(k), this.pageName(k), this.sort(k));
      if (areas) return (pg.noteParts ?? []).flatMap((p) => { const of = areas.of[p.name]; return this.ruleOf(of, pg.turn ? undefined : this.headIn(of, p.width), p.rule, p.width, this.page.rtl ?? false).map((b) => ({ ...b, x: b.x + p.x })); });
    }
    if (!a) return null;
    if (pg.noteRule === undefined || !pg.notes?.length || !(a.line.width > 0)) return [];
    return this.ruleOf(a, this.noteHead(a, k), pg.noteRule, pg.turn?.width ?? this.contentWidth(k), this.doc.get(pg.notes[0].block).dir !== 'ltr');
  }
  private ruleOf(a: NoteArea, head: NoteHead | undefined, top: number, width: number, rtl: boolean): PageBox[] {
    if (!(a.line.width > 0)) return [];
    const y = top + Math.max(0, (head?.height ?? 0) - a.line.width) / 2;
    let parts = noteLine(a, width, rtl);
    // Cut around what stands on it.
    if (head) { const from = head.x - a.content!.gap.left, to = head.x + head.width + a.content!.gap.right; parts = parts.flatMap((p) => [{ x: p.x, width: Math.min(p.width, from - p.x) }, { x: Math.max(p.x, to), width: p.x + p.width - Math.max(p.x, to) }]).filter((p) => p.width > 0.01); }
    return parts.map((p) => ({ x: p.x, y, width: p.width, height: a.line.width, border: { top: a.line } }));
  }

  /** Whether a page's side changes how pages break: then a page is the same as an old one only on the same side. */
  /** Side breaks, or named pages (whose left and right pages may differ): then a page is the same as an old one only on the same side. */
  private sidesMatter(): boolean {
    return this.sideBreaks || this.mirrors || !!this.page.balanceOf || (!!this.page.heightOf && this.page.heightOf(false, true) !== this.page.heightOf(false, false)) || (!!this.page.notesOf && JSON.stringify(this.page.notesOf(false, true)) !== JSON.stringify(this.page.notesOf(false, false))) || (!!this.page.areasOf && (this.hasAround || Object.values(this.page.areasOf(false, true)?.margin ?? {}).some((m) => m.side === 'outer' || m.side === 'inner') || JSON.stringify(this.page.areasOf(false, true)) !== JSON.stringify(this.page.areasOf(false, false))));
  }

  /** The body block of a note's first call, for a block of a note; the block itself otherwise. */
  callerOf(i: number): number {
    const note = this.doc.blocks[i]?.note;
    if (note === undefined) return i;
    if (!this.firstCall.size) this.indexNotes();
    return this.firstCall.get(note) ?? i;
  }

  /** The lines of a note from `pos` to its end. */
  private noteLines(pos: NotePos): NoteLine[] {
    const i0 = this.doc.indexOf(pos.block);
    const blocks = this.notes.get(this.doc.blocks[i0].note!) ?? [i0];
    const out: NoteLine[] = [];
    let prevAfter: number | null = null;
    for (const i of blocks) {
      if (i < i0) continue;
      const st = this.style(i);
      const hs = this.heights(i);
      const from = i === i0 ? pos.line : 0;
      for (let l = from; l < hs.length; l++) {
        const gap = l > from || prevAfter === null ? 0 : Math.max(prevAfter, st.marginBefore);
        out.push({ i, l, h: hs[l], gap });
      }
      prevAfter = st.marginAfter;
    }
    return out;
  }

  /** Height of the first k lines of a note (the space above the first left out). */
  private static noteHeight(lines: NoteLine[], k: number): number {
    let h = 0;
    for (let j = 0; j < k; j++) h += lines[j].h + (j ? lines[j].gap : 0);
    return h;
  }

  /**
   * Where a note may be split, as lines kept before the break: at the end of one of its
   * blocks, or inside a block with orphans lines before and widows after (as in the body).
   */
  private goodSplit(lines: NoteLine[], k: number, e?: BrokenBlock): boolean {
    if (k <= 0 || k >= lines.length) return false;
    const a = lines[k - 1], b = lines[k];
    if (a.i !== b.i) return true;
    const st = this.style(a.i);
    const n = (e ?? this.entry(a.i)).heights.length;
    let before = 0;
    for (let j = k - 1; j >= 0 && lines[j].i === a.i; j--) before++;
    return before >= st.orphans && n - b.l >= st.widows;
  }

  /** The start of a note, px: up to its first good split, or all of it. */
  noteStart(note: string): number {
    if (!this.notes.size) this.indexNotes();
    const ni = this.notes.get(note);
    return ni ? this.noteMin(this.noteLines({ block: this.doc.blocks[ni[0]].id, line: 0 })) : 0;
  }

  private noteLeast(lines: NoteLine[], e?: BrokenBlock): number {
    for (let k = 1; k < lines.length; k++) if (this.goodSplit(lines, k, e)) return k;
    return lines.length;
  }
  /** The least of a note that must be on a page when it starts there: up to its first good split, or all of it. */
  private noteMin(lines: NoteLine[]): number {
    for (let k = 1; k < lines.length; k++) if (this.goodSplit(lines, k)) return Layout.noteHeight(lines, k);
    return Layout.noteHeight(lines, lines.length);
  }

  // Notes in columns, and notes that share a line (`@footnote { columns }`, `footnote-display`).
  // The lines of a note then depend on what is before it on its page: the first of them has
  // less room, as beside a float (`cuts`). While a page is tried nothing is written; the cuts
  // of the notes that start on it are set when it is done (placeNotes).

  private alone = new Map<number, { version: number; width: number; one: boolean; natural: number; indent: number }>();
  /** A note's first paragraph by itself: whether it is one line, how long, and how far in it starts. Null: it shares no line. */
  private sharing(i: number) {
    const b = this.doc.blocks[i], st = this.style(i);
    if (this.aroundOf(i) !== undefined || !b.format?.noteRun || b.cell || b.format.marker || this.notes.get(b.note!)!.length > 1 || !/^(justify|start)$/.test(st.align) || st.box || b.runs?.some((r) => r.image?.place)) return null;
    let hit = this.alone.get(b.id);
    const width = this.columnWidth(i);
    if (!hit || hit.version !== b.version || hit.width !== width) {
      const e = this.cutLines(i, 0);
      this.alone.set(b.id, (hit = { version: b.version, width, one: e.lines.length === 1, natural: (e.lines[0]?.natural ?? 0) + (e.lines[0]?.hang ?? 0), indent: this.indent(i) }));
    }
    return hit;
  }
  private cutsFor(i: number, taken: number): Cut[] {
    const rtl = this.doc.blocks[i].dir === 'rtl', none = { col: 0, left: 0, right: 0, gap: 0 };
    return [{ ...none, line: 0, left: rtl ? 0 : taken, right: rtl ? taken : 0 }, { ...none, line: 1 }];
  }
  /** The lines of a block whose first one has this much taken off its start, with nothing written. */
  private cutLines(i: number, taken: number): BrokenBlock {
    const { id } = this.doc.blocks[i], cuts = this.cuts.get(id), was = this.broken.get(id);
    if (taken) this.cuts.set(id, this.cutsFor(i, taken)); else this.cuts.delete(id);
    const e = this.entry(i);
    if (cuts) this.cuts.set(id, cuts); else this.cuts.delete(id);
    if (was) this.broken.set(id, was);
    return e;
  }

  /** The rows these notes make in a column. `write`: they stand so on the page from now on. */
  private noteRows(shares: NoteShare[], write = false): NoteRow[] {
    const rows: NoteRow[] = [];
    // Where the last row ends, when another note may go on in it.
    let used = Infinity, dir = '';
    for (const { pos, least, keep } of shares) {
      const i = this.doc.indexOf(pos.block), b = this.doc.blocks[i], own = this.noteRuns ? this.sharing(i) : null, width = this.columnWidth(i), inset = this.style(i).insetLeft ?? 0, end = this.style(i).insetRight ?? 0, start = b.dir === 'rtl' ? end : inset;
      let taken = 0, lines: NoteLine[], e: BrokenBlock | undefined;
      if (own) {
        const em = b.format!.base.fontSize, at = Math.max(0, used + em - start - own.indent), inline = b.format!.noteRun === 'inline';
        if (pos.line === 0 && rows.length && dir === b.dir && at > 0) {
          const room = width - inset - end - at, last = rows[rows.length - 1], first = last.lines[0], fits = own.one && own.natural <= room + 1e-6;
          if (fits || (inline && room >= 4 * em)) {
            e = this.cutLines(i, at);
            const base = this.entryOf(first.i, first.l);
            // One with other letters has a line of its own.
            if ((fits ? e.lines.length === 1 : e.lines.length > 1 && e.lines[0].natural <= room + 0.5) && Math.abs(e.heights[0] - last.h) < 0.01 && Math.abs(e.baselines[0] - base) < 0.01) taken = at; else e = undefined;
          }
        }
        if (pos.line === 0) { e ??= this.cutLines(i, 0); if (write) { if (taken) this.cuts.set(b.id, this.cutsFor(i, taken)); else this.cuts.delete(b.id); } }
        else e = this.entry(i);
        lines = [];
        for (let l = pos.line; l < e.heights.length; l++) lines.push({ i, l, h: e.heights[l], gap: 0 });
        this.shared.set(b.id, e);
      } else {
        // One that shared a line and does not any more: its lines have all their room.
        if (this.noteRuns) for (const j of this.notes.get(b.note!) ?? []) if ((j > i || (j === i && !pos.line)) && !this.uneven(j) && this.aroundOf(j) === undefined && !this.floating(j).length) this.cuts.delete(this.doc.blocks[j].id);
        lines = this.noteLines(pos);
      }
      const n = keep ?? (least ? this.noteLeast(lines, e) : lines.length);
      for (let j = 0; j < n; j++) {
        const x = lines[j], good = j === n - 1 || this.goodSplit(lines, j + 1, e);
        if (!j && taken) { const last = rows[rows.length - 1]; last.lines.push(x); last.good = good; } else rows.push({ h: x.h, gap: x.gap, good, lines: [x] });
      }
      // Only what goes on in lines leaves the last one open: a long note that is by itself does not.
      const last = e && n === lines.length ? e.lines[e.lines.length - 1] : undefined;
      used = own && last && (own.one || b.format!.noteRun === 'inline') ? start + last.natural + (last.hang ?? 0) + (e!.lines.length === 1 ? taken : 0) : Infinity;
      dir = b.dir;
    }
    return rows;
  }
  /** The notes that share lines, as they were last tried: for the baseline of the row another joins. */
  private shared = new Map<number, BrokenBlock>();
  private entryOf(i: number, l: number): number { return (this.shared.get(this.doc.blocks[i].id) ?? this.entry(i)).baselines[l]; }

  /** Rows in columns at most `h` high: how many in each. Null: more columns are needed; then `next` is the least height that would change that. */
  private static columnsOf(rows: NoteRow[], count: number, h: number): { ends: number[] } | { next: number } {
    const ends: number[] = [];
    let at = 0, next = Infinity;
    while (at < rows.length) {
      if (ends.length === count) return { next };
      let y = 0, good = at, k = at;
      for (; k < rows.length; k++) {
        y += rows[k].h + (k > at ? rows[k].gap : 0);
        if (y > h + 0.01) { if (good > at) { while (!rows[k].good) { k++; y += rows[k].h + rows[k].gap; } next = Math.min(next, y); break; } if (rows[k].good) { next = Math.min(next, y); return { next }; } continue; }
        if (rows[k].good) good = k + 1;
      }
      at = k === rows.length ? k : good;
      if (k === rows.length && y > h + 0.01) return { next: Math.min(next, y) };
      ends.push(at);
    }
    return { ends };
  }
  /** The least height that holds the rows in this many columns, and where each column ends. */
  private static balance(rows: NoteRow[], count: number): { h: number; ends: number[] } {
    const all = rows.reduce((t, r, k) => t + r.h + (k ? r.gap : 0), 0);
    if (count < 2 || !rows.length) return { h: all, ends: [rows.length] };
    let h = 0, top = 0;
    // No column is lower than the highest piece that is kept together.
    for (const x of rows) { top += x.h + (top ? x.gap : 0); h = Math.max(h, top); if (x.good) top = 0; }
    h = Math.max(h, (all - rows.reduce((t, x) => t + x.gap, 0)) / count);
    for (let n = 0; n < 500; n++) {
      const got = Layout.columnsOf(rows, count, h);
      if ('ends' in got) return { h: Layout.tallest(rows, got.ends), ends: got.ends };
      if (!(got.next > h)) break;
      h = got.next;
    }
    return { h: all, ends: [rows.length] };
  }
  private static tallest(rows: NoteRow[], ends: number[]): number {
    let from = 0, h = 0;
    for (const to of ends) { let y = 0; for (let k = from; k < to; k++) y += rows[k].h + (k > from ? rows[k].gap : 0); h = Math.max(h, y); from = to; }
    return h;
  }
  private sharesHeight(shares: NoteShare[], area: NoteRoom): number {
    if (!area.rows) return Layout.balance(this.noteRows(shares), area.columns?.count ?? 1).h;
    return area.rows.reduce((t, r) => t + Math.max(...r.map((c) => { const own = shares.filter((s) => this.inCell(s.pos, area).name === c.name); return own.length ? c.room.sep + Layout.balance(this.noteRows(own), c.room.columns?.count ?? 1).h : 0; })), 0);
  }
  /** Which of the page's areas a note stands in. */
  private inCell(pos: NotePos, area: NoteRoom): NoteCell {
    const cells = area.rows!.flat(), name = this.doc.get(pos.block).format?.noteArea;
    return cells.find((c) => c.name === name) ?? cells.find((c) => c.name === 'footnote')!;
  }
  /** What must be on the page of these notes, called on it: all of each but the last (of each area), of which only its start. */
  private leastOf(fresh: NotePos[], area: NoteRoom): NoteShare[] {
    if (!area.rows) return fresh.map((pos, k): NoteShare => (k === fresh.length - 1 ? { pos, least: true } : { pos }));
    const last = new Map(fresh.map((pos) => [this.inCell(pos, area).name, pos]));
    return fresh.map((pos): NoteShare => (last.get(this.inCell(pos, area).name) === pos ? { pos, least: true } : { pos }));
  }

  /** placeNotes for areas of several kinds: each has its own notes, those carried in before those called here, and they share the height. */
  private placeAreas(page: Page, items: NotePos[], carriedCount: number, bottom: number, H: number, area: NoteRoom): NotePos[] {
    const room = H - bottom, cells = area.rows!.flat(), by = new Map(cells.map((c) => [c.name, items.filter((pos) => this.inCell(pos, area).name === c.name)]));
    const got = new Map<NotePos, NoteShare>(), carried = new Set(items.slice(0, carriedCount));
    const fits = () => this.sharesHeight(items.flatMap((pos) => got.get(pos) ?? []), area) <= room;
    /** As much as fits of each of these, in order, over what stands there already; the first that is cut is the last. */
    const grow = (list: NotePos[]) => {
      for (const pos of list) {
        const was = got.get(pos);
        if (was && !was.least) continue;
        got.set(pos, { pos });
        if (fits()) continue;
        const ls = this.noteLines(pos), from = was ? this.noteLeast(ls) : 0;
        let lo = from, hi = ls.length - 1;
        while (lo < hi) { const m = (lo + hi + 1) >> 1; got.set(pos, { pos, keep: m }); if (fits()) lo = m; else hi = m - 1; }
        let keep = lo;
        while (keep > from && !this.goodSplit(ls, keep)) keep--;
        if (keep || lo) got.set(pos, { pos, keep: keep || lo }); else got.delete(pos);
        return;
      }
    };
    // More than the page has room for may be called together: then as many as can start here.
    for (let n = items.length; n > carriedCount; n--) { got.clear(); for (const s of this.leastOf(items.slice(carriedCount, n), area)) got.set(s.pos, s); if (fits()) break; got.clear(); }
    for (const c of cells) grow(by.get(c.name)!.filter((pos) => carried.has(pos)));
    for (const c of cells) grow(by.get(c.name)!.filter((pos) => !carried.has(pos)));
    if (!got.size && !page.slices.length) got.set(items[0], { pos: items[0], keep: 1 });
    if (!got.size) return items;
    const tall = this.sharesHeight(items.flatMap((pos) => got.get(pos) ?? []), area), notes: Slice[] = [];
    let top = H - 0.01 - tall;
    page.noteRule = top;
    page.noteParts = [];
    for (const r of area.rows!) {
      const own = r.map((c) => { const s = by.get(c.name)!.flatMap((pos) => got.get(pos) ?? []), rows = this.noteRows(s, true); return { c, rows, ...Layout.balance(rows, c.room.columns?.count ?? 1) }; }).filter((x) => x.rows.length);
      if (!own.length) continue;
      const sep = Math.max(...own.map((x) => x.c.room.sep));
      for (const { c, rows, ends } of own) {
        // Those side by side start in one height.
        const start = top + sep;
        page.noteParts.push({ name: c.name, rule: start - c.room.sep + c.room.above, x: c.x, width: c.width });
        this.putRows(notes, rows, ends, start, c.x, c.room.columns);
      }
      top += Math.max(...own.map((x) => sep + x.h));
    }
    page.notes = notes;
    // What goes on to the next page, the notes carried in before the others.
    const rest: NotePos[] = [];
    for (const pos of items) {
      const s = got.get(pos);
      if (!s) { rest.push(pos); continue; }
      const all = this.noteLines(pos), next = all[s.keep ?? (s.least ? this.noteLeast(all) : all.length)];
      if (next) rest.push({ block: this.doc.blocks[next.i].id, line: next.l });
    }
    if (items.slice(0, carriedCount).some((n) => n.line > 0 && this.cuts.has(n.block))) page.shaped = true;
    return rest;
  }
  /**
   * The notes in the margin of a page whose text stands: the first line of each on the baseline of the line that calls
   * it, under the one before it; all of them higher where they would run past the end of the text's place. Those carried
   * in are first, at its top. They take nothing from the text. Gives what there was no room for.
   */
  private placeAside(page: Page, k: number, carried: NotePos[], at: { block: number; line: number; blank?: boolean }): NotePos[] {
    interface One { pos: NotePos; lines: NoteLine[]; want: number; x: number; gap: number; after: number }
    const sides = new Map<boolean, One[]>(), W = this.page.widthOf ? this.page.widthOf(this.pageName(k, at.block)) : this.page.width, H = this.contentHeight(k, at);
    const add = (pos: NotePos, want: number) => {
      const i = this.doc.indexOf(pos.block), m = this.asideOf(i)!, right = m.side === 'right' || (m.side !== 'left' && (m.side === 'outer') === this.isRight(k));
      const lines = this.noteLines(pos);
      (sides.get(right) ?? sides.set(right, []).get(right)!).push({ pos, lines, want: Math.max(0, want - (this.entry(i).baselines[pos.line] ?? 0)), x: right ? W + m.gap : -m.gap - m.width, gap: this.style(i).marginBefore, after: this.style(lines[lines.length - 1].i).marginAfter });
    };
    for (const n of carried) add(n, -Infinity);
    for (const s of page.slices) {
      if (s.repeat) continue;
      const i = this.doc.indexOf(s.block), calls = this.callsIn.get(i);
      if (!calls) continue;
      const lines = this.lines(i), hs = this.heights(i);
      let y = s.y;
      for (let l = s.from; l < s.to; l++) {
        for (const c of calls) {
          const n0 = c.offset >= lines[l].start && c.offset < (lines[l + 1]?.start ?? Infinity) ? this.notes.get(c.note)?.[0] : undefined;
          if (n0 !== undefined && this.asideOf(n0)) add({ block: this.doc.blocks[n0].id, line: 0 }, s.turn ? s.y : y + this.entry(i).baselines[l]);
        }
        y += hs[l];
      }
    }
    const rest: NotePos[] = [];
    for (const all of sides.values()) {
      const n0 = carried.length ? all.filter((o) => o.want === 0 && carried.includes(o.pos)).length : 0;
      const list = [...all.slice(0, n0), ...all.slice(n0).sort((a, b) => a.want - b.want)], keep: { o: One; n: number; h: number; lead: number; top: number }[] = [];
      let used = 0, full = false;
      list.forEach((o) => {
        if (full) { rest.push(o.pos); return; }
        const last = keep[keep.length - 1], lead = last ? Math.max(last.o.after, o.gap) : 0;
        let n = o.lines.length;
        if (used + lead + Layout.noteHeight(o.lines, n) > H + 0.01) {
          n = 0;
          for (let l = 1; l < o.lines.length && used + lead + Layout.noteHeight(o.lines, l) <= H + 0.01; l++) if (this.goodSplit(o.lines, l)) n = l;
          if (!n && !keep.length && !page.slices.length) n = 1;
        }
        if (n < o.lines.length) { full = true; const next = o.lines[n]; rest.push(n ? { block: this.doc.blocks[next.i].id, line: next.l } : o.pos); }
        if (!n) return;
        const h = Layout.noteHeight(o.lines, n);
        keep.push({ o, n, h, lead, top: Math.max(o.want, last ? last.top + last.h + lead : 0) });
        used += lead + h;
      });
      // From the last up: none lower than the end of the text's place, nor over the one after it.
      let low = H;
      for (const p of [...keep].reverse()) { p.top = Math.max(0, Math.min(p.top, low - p.h)); low = p.top - p.lead; }
      const notes: Slice[] = [];
      for (const p of keep) {
        let y = p.top;
        for (let l = 0; l < p.n; l++) {
          const x = p.o.lines[l], id = this.doc.blocks[x.i].id, last = notes[notes.length - 1];
          if (l) y += x.gap;
          if (last?.block === id && last.to === x.l) last.to++; else notes.push({ block: id, from: x.l, to: x.l + 1, y, dx: p.o.x });
          y += x.h;
        }
      }
      if (notes.length) page.notes = [...(page.notes ?? []), ...notes];
    }
    return rest;
  }
  /** Rows of notes where they stand: in columns that end at `ends`, from `start` down, at `x`. */
  private putRows(notes: Slice[], rows: NoteRow[], ends: number[], start: number, x0: number, columns: NoteRoom['columns']) {
    const rtl = this.doc.blocks[rows[0].lines[0].i].dir === 'rtl', count = columns?.count ?? 1;
    let from = 0;
    ends.forEach((to, c) => {
      const wide = columns ? this.columnWidth(rows[from].lines[0].i) + columns.gap : 0, dx = x0 + wide * (rtl ? count - 1 - c : c);
      let y = start;
      for (let k = from; k < to; k++) {
        if (k > from) y += rows[k].gap;
        for (const x of rows[k].lines) {
          const id = this.doc.blocks[x.i].id, last = notes.filter((n) => n.block === id).at(-1);
          if (last && last.to === x.l && (last.dx ?? 0) === dx) last.to = x.l + 1; else notes.push({ block: id, from: x.l, to: x.l + 1, y, ...(dx ? { dx } : {}) });
        }
        y += rows[k].h;
      }
      from = to;
    });
  }

  /** placeNotes for such an area: the same rules, over the height the notes take together. */
  private placeShares(page: Page, items: NotePos[], carriedCount: number, bottom: number, H: number, area: NoteRoom): NotePos[] {
    const room = H - bottom - area.sep, fits = (s: NoteShare[]) => this.sharesHeight(s, area) <= room, carried = items.slice(0, carriedCount), fresh = items.slice(carriedCount);
    const least = fresh.map((pos, k): NoteShare => (k === fresh.length - 1 ? { pos, least: true } : { pos }));
    /** The longest start of these notes that fits between `before` and `after`: whole ones, then the lines of the next. */
    const most = (list: NotePos[], before: NoteShare[], after: NoteShare[]): NoteShare[] => {
      if (!list.length) return [];
      const all = list.map((pos): NoteShare => ({ pos }));
      if (fits([...before, ...all, ...after])) return all;
      let n = 0;
      while (n < list.length - 1 && fits([...before, ...all.slice(0, n + 1), ...after])) n++;
      const whole = all.slice(0, n), pos = list[n], count = this.noteRows([...before, ...whole, { pos }]).reduce((t, x) => t + x.lines.filter((l) => this.doc.blocks[l.i].note === this.doc.get(pos.block).note).length, 0);
      const good = (keep: number) => { const r = this.noteRows([...before, ...whole, { pos, keep: keep + 1 }]); return r.length > 1 && r[r.length - 2].good; };
      let lo = 0, hi = count - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fits([...before, ...whole, { pos, keep: m }, ...after])) lo = m; else hi = m - 1; }
      let keep = lo;
      while (keep > 0 && !good(keep)) keep--;
      return lo ? [...whole, { pos, keep: keep || lo }] : whole;
    };
    let shares: NoteShare[];
    if (fits(items.map((pos) => ({ pos })))) shares = items.map((pos) => ({ pos }));
    else {
      const first = most(carried, [], least);
      shares = [...first, ...most(fresh, first, [])];
    }
    if (!shares.length && !page.slices.length) shares = [{ pos: items[0], keep: 1 }];
    if (!shares.length) return items;
    const rows = this.noteRows(shares, true), { h, ends } = Layout.balance(rows, area.columns?.count ?? 1);
    // What goes on to the next page: of the notes carried in, then of those called here.
    const rest: NotePos[] = [];
    const left = (list: NotePos[]) => list.forEach((pos) => {
      const s = shares.find((x) => x.pos === pos);
      if (!s) { rest.push(pos); return; }
      if (s.keep === undefined) return;
      const next = this.noteLines(pos)[s.keep];
      if (next) rest.push({ block: this.doc.blocks[next.i].id, line: next.l });
    });
    left(carried); left(fresh);
    const top = H - 0.01 - h - area.sep, notes: Slice[] = [];
    page.noteRule = top + area.above - area.rule;
    this.putRows(notes, rows, ends, top + area.sep, 0, area.columns);
    page.notes = notes;
    if (carried.some((n) => n.line > 0 && this.cuts.has(n.block))) page.shaped = true;
    return rest;
  }

  /**
   * Lay out pages from block index `fromBlock`, line `fromLine` (with the footnotes `notes`
   * carried into the first page), until `stop` says so or the document ends. Each page is
   * built on its own from where it starts (TeX's page builder), so a partial update can
   * start from any page.
   */
  private paginateFrom(fromBlock: number, fromLine: number, stop?: (start: Page['start'], index: number) => boolean, endBlock = this.doc.blocks.length, notes: NotePos[] = [], fromPage = 0, later: { block: number; line: number; notes: NotePos[] }[] = []): Page[] {
    const pages: Page[] = [];
    const around = this.hasAround, made: (Made | undefined)[] = [];
    /** Page k as it is built from `at`: as high as its text may be, or with `room` px for it. */
    const make = (at: At, k: number, room = Infinity): Omit<Made, 'at'> => {
      const on: { block: number; line: number } = { block: Math.min(at.block, this.doc.blocks.length - 1), line: at.line }, H = Math.min(this.contentHeight(k, on), room) + 0.01;
      const [foot, beside] = this.parted(at.notes), chars = around ? this.charsAt(this.startOf(at)) : undefined;
      const built: Omit<ReturnType<Layout['buildPage']>, 'level'> & { level?: number } = (around && this.buildAround(k, on, foot, endBlock, H)) || this.buildPage(at.block, at.line, around ? this.straight(at.block, at.line, foot, endBlock) : foot, endBlock, H, { area: this.noteRoom(k, on), ...(room < Infinity ? { whole: true } : {}) }), { page, next, bottom, later: past, level = 0 } = built;
      if (chars !== undefined) page.chars = chars;
      const ends = !next || !!this.breakAt(next.block) || this.opensName(next.block, next.line);
      this.stand(page, k, on, bottom, ends);
      const goes: NotePos[] = this.page.areasOf ? this.placeAside(page, k, beside, on) : [];
      if (beside.length) page.start = this.startOf(at);
      const wait = past.map((block) => ({ block, line: 0, notes: [] })), more = wait.length ? { later: wait } : {};
      if (goes.length) {
        // What the margin had no room for goes on beside the next page, and has one of its own after the last.
        let end = endBlock - 1;
        while (end > 0 && this.doc.blocks[end].note !== undefined) end--;
        return { page, bottom, level, next: { ...(next ?? { block: end, line: this.endLine(end), notes: [] }), notes: [...(next?.notes ?? []), ...goes], ...more } };
      }
      return { page, bottom, level, next: wait.length ? { ...(next ?? { block: endBlock, line: 0, notes: [] }), ...more } : next };
    };
    let at: At | null = { block: fromBlock, line: fromLine, notes, ...(later.length ? { later } : {}) };
    /** The text came to its end: what waited for a page of its own had one. */
    const over = (a: At) => a.block >= endBlock || (this.hasSideways && a.line > 0 && this.ended(a.block, a.line) && this.doc.blocks.slice(a.block + 1, endBlock).every((b) => b.note !== undefined));
    while (at && (!over(at) || at.notes.length || at.later?.length)) {
      const k = fromPage + pages.length;
      if (pages.length && stop?.(this.startOf(at), k)) break;
      if (at.later?.length) {
        // A table on its side the text went past: on this page, and on as many as it takes.
        const [one, ...rest]: NonNullable<At['later']> = at.later;
        const { page, next } = this.sidewaysPage(k, one);
        page.start = this.startOf(at);
        pages.push(page);
        at = { ...at, later: next ? [next, ...rest] : rest };
        continue;
      }
      const on: { block: number; line: number } = { block: Math.min(at.block, this.doc.blocks.length - 1), line: at.line };
      // A block that asks for a side, at the top of a page on the other side: a blank page
      // first (CSS Fragmentation 3, §3.1). Notes carried in go on it.
      const side = k > 0 && at.line === 0 && at.block < endBlock ? this.breakAt(at.block) : undefined;
      if ((side === 'left' || side === 'right') && (side === 'right') !== this.isRight(k)) {
        const page: Page = { start: this.startOf(at), slices: [], blank: true };
        if (around) page.chars = this.charsAt(page.start);
        const [parts, beside] = this.parted(at.notes), foot = this.plain(parts), queue = this.placeNotes(page, foot, foot.length, 0, this.contentHeight(k, { ...on, blank: true }) + 0.01, this.noteRoom(k, { ...on, blank: true }));
        queue.push(...this.placeAside(page, k, beside, { ...on, blank: true }));
        pages.push(page);
        at = { block: at.block, line: 0, notes: queue };
        continue;
      }
      if (this.hasSideways && at.line === 0 && at.block < endBlock) {
        // One the page starts with stands right here.
        let i: number = at.block;
        while (i < endBlock && (this.doc.blocks[i].note !== undefined || this.onPage(i))) i++;
        const r: Sideways | undefined = i < endBlock ? this.sidewaysAt(i) : undefined;
        if (r) { at = { block: r.end, line: 0, notes: at.notes, later: [{ block: i, line: 0, notes: [] }] }; continue; }
      }
      const built = make(at, k);
      pages.push(built.page);
      if (this.page.balanceOf) {
        made[k] = { at, ...built };
        // Two pages that are open together are settled once both are there; what goes on, goes on from the second.
        if (made[k - 1] && this.opensPair(k - 1)) {
          const even = this.even(made[k - 1]!, made[k]!, k - 1, make);
          if (even) { pages.splice(-2, 2, even[0].page, even[1].page); at = even[1].next; continue; }
        }
      }
      at = built.next;
    }
    return pages;
  }

  /** Page k is to end at one height with the one that is open beside it (`--pagehtml-facing-pages: balance`). */
  private balanced(k: number, at: { block: number; line: number }): boolean {
    return !!this.page.balanceOf?.(k === 0, this.isRight(k), this.pageName(k, at.block), this.sort(k, at));
  }

  /**
   * Two pages open together, k and the next, that are to end at one height.
   * The foot of a page with notes is that of its notes, which stand at the end of its room; of any other, that of its
   * last line. A page where the text stops, or that the text of is moved or stands on its side, is left as it is.
   */
  private even(l: Made, r: Made, k: number, make: (at: At, k: number, room?: number) => Omit<Made, 'at'>): [Made, Made] | undefined {
    delete l.page.unequal;
    const ends = (m: Made) => { const n = m.next; return !n || !!n.later || (n.line === 0 && !!this.breakAt(n.block)) || this.opensName(n.block, n.line); };
    const other = (m: Made, j: number) => !this.balanced(j, m.at) || m.page.around || !m.page.slices.length || !!this.page.alignOf?.(j === 0, this.isRight(j), this.pageName(j, m.at.block), this.opensName(m.at.block, m.at.line));
    if (other(l, k) || other(r, k + 1) || ends(l) || ends(r)) return;
    const H = this.contentHeight(k, l.at), noted = (m: Made) => m.page.noteRule !== undefined || !!m.page.noteParts;
    if (Math.abs(H - this.contentHeight(k + 1, r.at)) > 0.5) return;
    const foot = (m: Made) => (noted(m) ? H : m.bottom), a = foot(l), b = foot(r), line = this.style(this.doc.indexOf((a > b ? l : r).page.slices.at(-1)!.block)).lineHeight;
    if (Math.abs(a - b) < line / 2) return;
    // What stands beside floats is broken as a page is filled: after a trial it is as it was.
    const cuts = this.cuts.size ? this.cuts : null, places = this.places.size ? this.places : null, most = Math.max(a, b);
    const go = (room: number): [Made, Made] | undefined => {
      if (cuts) this.cuts = new Map(cuts);
      if (places) this.places = new Map(places);
      const one: Made = { at: l.at, ...make(l.at, k, room) }, at = one.next;
      if (at && !ends(one) && !this.liesAt(at)) {
        const two: Made = { at, ...make(at, k + 1, room) }, x = foot(one), y = foot(two);
        if (!ends(two) && (room === Infinity || (!noted(one) && !noted(two))) && one.level <= l.level && two.level <= r.level && Math.abs(x - y) < line / 2 && Math.min(x, y) > most - 2.25 * line) return [one, two];
      }
      if (cuts) this.cuts = cuts; else this.cuts.clear();
      if (places) this.places = places; else this.places.clear();
      return undefined;
    };
    // The long page gives its last lines to the next, down to the foot of the short one; or both do, one line more.
    if (!noted(l) && !noted(r)) for (const room of [Math.min(a, b), Math.min(a, b) - line]) { const hit = go(room); if (hit) return hit; }
    // Or one paragraph takes a line more, or a line less: the one whose spaces it changes least.
    const easy = this.easy(l.page, r.page), wide = (e: BrokenBlock) => Math.max(...e.lines.slice(0, -1).map((x) => Math.abs(x.ratio)));
    const others = easy.flatMap((i) => ([1, -1] as const).flatMap((by) => { const now = this.resized(i, by); return now ? [{ id: this.doc.blocks[i].id, own: this.entry(i), now }] : []; })).map((e) => ({ e, by: wide(e.now) })).sort((x, y) => x.by - y.by);
    for (const { e } of others) {
      this.broken.set(e.id, e.now);
      for (const room of noted(l) || noted(r) ? [Infinity] : [Infinity, Math.min(a, b)]) {
        const hit = go(room);
        // What it is a line longer for has to be on these pages.
        if (hit && hit.some((m) => m.page.slices.some((s) => s.block === e.id && s.to === e.now.lines.length))) { this.ease(e, hit[0].page); return hit; }
      }
      this.broken.set(e.id, e.own);
    }
    l.page.unequal = { short: a < b ? 0 : 1, lines: Math.max(1, Math.round(Math.abs(a - b) / line)), why: noted(l) || noted(r) ? 'notes' : easy.length && !others.length ? 'spacing' : 'breaks' };
  }

  /** The text goes on with a table on its side, which has a page of its own. */
  private liesAt(at: At): boolean {
    if (!this.hasSideways || at.line) return false;
    let i = at.block;
    while (i < this.doc.blocks.length && (this.doc.blocks[i].note !== undefined || this.onPage(i))) i++;
    return i < this.doc.blocks.length && !!this.sidewaysAt(i);
  }

  /** The pages open together that were to end at one height and do not, in order. */
  unbalanced(): Unbalanced[] {
    if (!this.page.balanceOf) return [];
    this.buildAll();
    return this.pages.flatMap((p, k) => (p.unequal ? [{ pages: [k, k + 1] as [number, number], ...p.unequal, short: k + p.unequal.short }] : []));
  }

  /** Where in their texts the lines a page starts with do. */
  private charsAt(s: Page['start']): string {
    return [s, ...(s.notes ?? [])].map((x) => (x.line ? this.lines(this.doc.indexOf(x.block))[x.line]?.start ?? -1 : 0)).join();
  }
  /**
   * A page whose text no commentary stands beside: from where it starts its lines are as wide as the page again. They are
   * filled one after another all the same: a paragraph may go on from here to a page where one does stand beside it.
   */
  private straight(block: number, line: number, notes: NotePos[], endBlock: number): NotePos[] {
    for (let i = block; i < endBlock; i++) {
      const { id, note } = this.doc.blocks[i], from = i === block && line ? this.lines(i)[line]?.start ?? Infinity : 0;
      // Notes called from here on; those called before stand where they are.
      for (const c of this.callsIn.get(i) ?? []) if (c.offset >= from) for (const n of this.notes.get(c.note) ?? []) if (this.aroundOf(n) !== undefined) this.cut(n, 0, {});
      if (note !== undefined || this.uneven(i)) continue;
      if (i === block && line) { if (this.cuts.has(id)) this.cut(i, line, {}); } else if (this.mayAround(i)) this.cut(i, 0, {}); else this.cuts.delete(id);
    }
    return this.plain(notes);
  }
  /** Notes that go on from a page where they stood around the text: from here on their lines are as wide as their place at the foot of a page. */
  private plain(notes: NotePos[]): NotePos[] {
    for (const n of notes) {
      const i = this.doc.indexOf(n.block);
      if (this.aroundOf(i) === undefined) continue;
      for (const j of this.notes.get(this.doc.blocks[i].note!) ?? []) if (j > i || (j === i && !n.line)) this.cut(j, 0, {}); else if (j === i && this.cuts.has(n.block)) this.cut(i, n.line, {});
    }
    return notes;
  }

  // Commentaries around the text (`--pagehtml-note-areas: around(rashi tosafot)`). Three texts go down the page
  // together, and how wide a line is hangs on what stands beside it. So a page is first tried, line by line, with
  // nothing written; what was found is then written as the cuts of its paragraphs (`cuts`), and their lines are those.

  /** Lines tried: of a paragraph, from an item of it, at a width. */
  /** How far a line of the text may stand past the foot of a page with no notes: what it has over the height that must fit (`--pagehtml-line-height-fit`). */
  footSpare(st: BlockStyle): number {
    return st.lineFit !== undefined && !st.lineStep && !st.grid ? Math.max(0, st.lineHeight - st.lineFit) : 0;
  }

  /** How a block is broken; `line`: line after line, beside a shape. */
  private howOf(st: BlockStyle, line = false): Breaking {
    if (st.align !== 'justify') return 'natural';
    if (st.lineBreaking === 'greedy') return st.spaceMin !== undefined && st.spaceMin < 1 ? 'first-fit' : 'natural';
    return line && this.breaking === 'optimal' ? 'first-fit' : this.breaking;
  }

  private tried = new Map<number, { version: number; scale?: number; p: ParagraphSpec; how: Breaking; by: Map<string, TriedLine> }>();
  private triedOf(i: number) {
    const b = this.doc.blocks[i], st = this.style(i);
    let all = this.tried.get(b.id);
    if (!all || all.version !== b.version || all.scale !== this.scaleOf(i)) this.tried.set(b.id, (all = { version: b.version, ...this.scaled(i), p: this.paragraph(i), how: this.howOf(st, true), by: new Map() }));
    return all;
  }
  private tryLine(i: number, from: LineStart, width: number): TriedLine {
    const b = this.doc.blocks[i], st = this.style(i), all = this.triedOf(i);
    const key = `${from.item}|${from.line < 4 ? from.line : 4}|${from.streak}|${Math.round(width * 100)}`;
    let hit = all.by.get(key);
    if (!hit) {
      const { line, next } = lineAt(all.p, this.shaper, Math.max(1, width), all.how, from);
      let [h] = this.lineBox(b, all.p, st, line);
      if (st.box) h += (from.line ? 0 : st.box.top) + (next ? 0 : st.box.bottom);
      if (all.by.size > 4000) all.by.clear();
      all.by.set(key, (hit = { end: line.end, next, h }));
    }
    return from.line < 4 || !hit.next || hit.next.line === from.line + 1 ? hit : { ...hit, next: { ...hit.next, line: from.line + 1 } };
  }

  /** A page with commentaries around its text; null where this one can not be so: it holds a table, a picture beside the text, columns or tabs. Then they stand at its foot. */
  private buildAround(k: number, at: { block: number; line: number }, carried: NotePos[], endBlock: number, H: number): ReturnType<Layout['buildPage']> | null {
    const { doc } = this, name = this.pageName(k, at.block), areas = this.page.areasOf!(k === 0, this.isRight(k), name, this.sort(k, at)), A = areas?.around;
    if (!A) return null;
    const W = this.page.widthOf ? this.page.widthOf(name) : this.page.width, { gap } = areas, share = (W - 2 * gap) * AROUND_SHARE;
    /** At the left of the page: the first of them on a right page, where the inner side of the leaf is. */
    const left = this.isRight(k) ? 0 : 1, wide = [0, 1].map((c) => Math.min(A.widths[c] ?? share, (W - 2 * gap) * 0.45));
    const room = this.noteRoom(k, at), others: NoteRoom = { ...room, rows: room.rows!.slice(1) }, half = A.names.length > 1 ? (W - gap) / 2 : W;
    const held = carried.filter((n) => this.aroundOf(doc.indexOf(n.block)) === undefined), kept = [0, 1].map((c) => carried.filter((n) => this.aroundOf(doc.indexOf(n.block)) === c));
    const POS = 1e7;
    const plainText = (i: number) => {
      const b = doc.blocks[i];
      return !b.cell && !b.multicol && !this.floating(i).length && !this.sidewaysAt(i) && !this.onPage(i) && !(b.text.includes('\t') || b.runs?.some((r) => r.image?.place));
    };
    /** The body block after this one. */
    const after = (i: number) => { let j = i + 1; while (j < endBlock && doc.blocks[j].note !== undefined) j++; return j; };
    const start = at.line && this.ended(at.block, at.line) ? { i: after(at.block), l: 0 } : { i: doc.blocks[at.block]?.note === undefined ? at.block : after(at.block), l: at.line };
    if (start.i < endBlock && !plainText(start.i)) return null;
    const lineStart = (i: number, l: number): LineStart => (l ? startAfter(this.triedOf(i).p, this.shaper, this.lines(i).slice(0, l)) : { item: 0, line: 0, streak: 0 });
    const from = start.i < endBlock ? start.i * POS + (start.l ? this.lines(start.i)[start.l - 1].end : 0) : endBlock * POS, first = start.i < endBlock ? lineStart(start.i, start.l) : null;
    const carriedAt = kept.map((ns) => ns.map((n) => { const i = doc.indexOf(n.block); return { i, at: lineStart(i, n.line) }; }));
    /** The notes called in the text between two places, by where they stand. */
    const calledIn = (z: number) => {
      const out: [number[], number[], NotePos[]] = [[], [], []];
      for (let i = Math.floor(from / POS); i <= Math.min(endBlock - 1, Math.floor(z / POS)); i++) for (const c of this.callsIn.get(i) ?? []) {
        const g = i * POS + c.offset, ni = this.notes.get(c.note);
        if (!ni || g < from || g >= z || this.asideOf(ni[0])) continue;
        const which = this.aroundOf(ni[0]);
        if (which === undefined) out[2].push({ block: doc.blocks[ni[0]].id, line: 0 }); else out[which === 0 ? 0 : 1].push(ni[0]);
      }
      return out;
    };
    interface Row { who: 0 | 1 | 2; i: number; l: number; y: number; x: number; width: number; end: number; g: number }
    interface Try { rows: Row[]; main: number; next: { i: number; l: number } | null; fits: boolean; late: number; bottom: number; rest: [NotePos[], NotePos[]]; foot: NotePos[]; level: number; blocked: boolean; stop: boolean }
    /** The page with its text up to the line that holds the place `goal`, and the notes called before `known`. */
    const set = (goal: number, known: number): Try => {
      const rows: Row[] = [], [a, b, foot] = calledIn(known), all = [...held, ...foot];
      let need = all.length ? this.sharesHeight([...held.map((pos): NoteShare => ({ pos })), ...this.leastOf(foot, others)], others) : 0;
      if (held.length && need > H * 0.6) need = this.sharesHeight([{ pos: held[0], least: true }, ...this.leastOf(foot, others)], others);
      const low = H - need;
      // Each commentary: the notes left of it, the paragraph it is in, and how low it came.
      const streams = [a, b].map((called, c) => ({ list: [...carriedAt[c], ...called.map((i) => ({ i, at: null as LineStart | null }))], n: 0, cur: null as { i: number; blocks: number[]; at: LineStart } | null, y: 0, bottom: 0, open: false, gap: 0, prev: null as number | null, late: false }));
      const enter = (s: (typeof streams)[number]) => {
        const next = s.list[s.n];
        if (!next) { s.cur = null; s.open = false; return; }
        const blocks = this.notes.get(doc.blocks[next.i].note!) ?? [next.i], st = this.style(next.i);
        s.gap = s.prev === null ? 0 : Math.max(this.style(s.prev).marginAfter, st.marginBefore);
        s.cur = { i: next.i, blocks: blocks.slice(blocks.indexOf(next.i) + 1), at: next.at ?? { item: 0, line: 0, streak: 0 } };
        s.open = true;
      };
      streams.forEach(enter);
      const has = streams.some((s) => s.open);
      // The text: where it is, and the headings it starts with, over all the width.
      let i = start.i, lineOf: LineStart | null = first, my = 0, main = from, open = i < endBlock && goal > from, fits = true, prev = -1, top = true, bottom = 0, next: Try['next'] = { i, l: start.l }, blocked = false, stop = false, onPage = 0, zero = 0, banded = 0;
      const begin = (heads: boolean) => {
        const st = this.style(i);
        if (lineOf!.line === 0 || i !== start.i || prev >= 0) {
          if (prev < 0) my += i <= this.boxesOn().first ? st.marginBefore : st.breakBefore ? st.marginBeforeOwn ?? st.marginBefore : 0;
          else my += Math.max(this.style(prev).marginAfter, st.marginBefore) * (heads || !top ? 1 : 0);
        }
        onPage = 0;
      };
      /** One line of the text in this much of the width. */
      const line = (x: number, width: number) => {
        const st = this.style(i), w = width - (st.insetLeft ?? 0) - (st.insetRight ?? 0), got = this.tryLine(i, lineOf!, w);
        if (my + got.h > low) { fits = false; open = false; return; }
        rows.push({ who: 0, i, l: lineOf!.line, y: my, x, width, end: got.end, g: i * POS + got.end });
        my += got.h; bottom = my; main = i * POS + got.end; onPage++;
        if (got.next) { lineOf = got.next; next = { i, l: got.next.line }; if (main >= goal) open = false; return; }
        const j = after(i);
        main = Math.max(main, i * POS + doc.blocks[i].text.length + 1);
        next = j < endBlock ? { i: j, l: 0 } : null;
        prev = i; i = j; lineOf = { item: 0, line: 0, streak: 0 };
        if (j >= endBlock) { open = false; stop = true; return; }
        if (this.style(j).breakBefore || this.breakAt(j)) { open = false; stop = true; return; }
        if (!plainText(j)) { open = false; blocked = true; return; }
        if (main >= goal) open = false; else begin(false);
      };
      if (open) {
        begin(true);
        while (open && start.l === 0 && /^h[1-6]$/.test(doc.blocks[i].type)) {
          const was: number = i;
          while (open && i === was) line(0, W);
          if (open || i !== was) zero = my;
        }
        if (prev >= 0 && has) { zero = my = bottom + Math.max(this.style(prev).marginAfter, open ? this.style(i).marginBefore : 0); }
        top = false;
      }
      for (const s of streams) s.y = zero;
      const text = open;
      if (open && has) {
        const c = streams.findIndex((s) => s.open), s = streams[c], one = this.tryLine(s.cur!.i, s.cur!.at, half).h;
        // As low as the four lines, or as those there are when both end before that.
        const full = zero + AROUND_BAND * one, all = streams.map((t) => ({ ...t, cur: t.cur && { ...t.cur, blocks: [...t.cur.blocks] } }));
        banded = full;
        while (all.some((t) => t.open)) {
          const c = all[0].open && (!all[1].open || all[0].y + all[0].gap <= all[1].y + all[1].gap) ? 0 : 1, t = all[c], o = all[1 - c], y = t.y + t.gap, cur = t.cur!, st = this.style(cur.i);
          const got = this.tryLine(cur.i, cur.at, (o.open || o.bottom > y + 0.01 ? half : W) - (st.insetLeft ?? 0) - (st.insetRight ?? 0));
          if (y + got.h > Math.min(full, low) + 0.01) break;
          t.y = t.bottom = y + got.h; t.gap = 0;
          if (got.next) { cur.at = got.next; continue; }
          t.prev = cur.i;
          if (cur.blocks.length) { const j = cur.blocks.shift()!; t.gap = Math.max(this.style(cur.i).marginAfter, this.style(j).marginBefore); cur.i = j; cur.at = { item: 0, line: 0, streak: 0 }; } else { t.n++; enter(t); }
          if (!all.some((x) => x.open)) banded = Math.max(...all.map((x) => x.bottom));
        }
        my = banded + gap / 2;
      }
      let under = open ? Infinity : bottom;
      const reach = () => { if (!open && under === Infinity) under = bottom + gap / 2; };
      while (open || streams[0].open || streams[1].open) {
        reach();
        const c = streams[0].open && (!streams[1].open || streams[0].y + streams[0].gap <= streams[1].y + streams[1].gap) ? 0 : 1, s = streams[c];
        if (open && !(s.open && s.y + s.gap <= my)) {
          // Beside a commentary that goes on, or whose last line reaches here.
          const beside = streams.map((t) => t.open || t.bottom > my + 0.01), l = beside[left === 0 ? 0 : 1] ? wide[left === 0 ? 0 : 1] + gap : 0, r = beside[left === 0 ? 1 : 0] ? wide[left === 0 ? 1 : 0] + gap : 0;
          line(l, W - l - r);
          continue;
        }
        const o = streams[1 - c], y = s.y + s.gap, cur = s.cur!, st = this.style(cur.i);
        const other = o.open || o.bottom > y + 0.01;
        let width = other ? half : W, got = this.tryLine(cur.i, cur.at, width - (st.insetLeft ?? 0) - (st.insetRight ?? 0));
        const beside = text && y < under - 0.01 && y + got.h > banded + 0.01;
        if (beside) { width = wide[c]; got = this.tryLine(cur.i, cur.at, width - (st.insetLeft ?? 0) - (st.insetRight ?? 0)); }
        if (y + got.h > low) { s.open = false; s.late = true; s.bottom = Math.max(s.bottom, s.y); continue; }
        rows.push({ who: (c + 1) as 1 | 2, i: cur.i, l: cur.at.line, y, x: c === left ? 0 : W - width, width, end: got.end, g: 0 });
        s.y = s.bottom = y + got.h; s.gap = 0;
        if (got.next) { cur.at = got.next; continue; }
        s.prev = cur.i;
        if (cur.blocks.length) { const j = cur.blocks.shift()!; s.gap = Math.max(this.style(cur.i).marginAfter, this.style(j).marginBefore); cur.i = j; cur.at = { item: 0, line: 0, streak: 0 }; } else { s.n++; enter(s); }
      }
      // Notes called here that did not start.
      let late = 0;
      const rest = streams.map((s, c) => {
        if (!s.cur) return [];
        const begun = rows.some((r) => r.who === c + 1 && doc.blocks[r.i].note === doc.blocks[s.cur!.i].note), n = Math.max(s.n + (begun ? 1 : 0), carriedAt[c].length);
        late += s.list.length - n;
        return [{ block: doc.blocks[s.cur.i].id, line: s.cur.at.line }, ...s.list.slice(s.n + 1).map((x) => ({ block: doc.blocks[x.i].id, line: x.at?.line ?? 0 }))];
      }) as [NotePos[], NotePos[]];
      // How good a place this is for the page to end.
      let level = 0;
      const last = rows.filter((r) => r.who === 0).pop();
      if (last && next && !stop) {
        if (next.l === 0) level = this.style(last.i).keepWithNext ? 2 : 0;
        else {
          const ls = this.style(last.i);
          let more = 0;
          for (let t: LineStart | null = lineOf; t && more < ls.widows; more++) t = this.tryLine(last.i, t, last.width - (ls.insetLeft ?? 0) - (ls.insetRight ?? 0)).next;
          level = ls.breakInsideAvoid !== undefined ? 2 : onPage < ls.orphans || more < ls.widows ? 1 : 0;
        }
      }
      return { rows, main, next, fits, late, bottom: Math.max(bottom, streams[0].bottom, streams[1].bottom), rest, foot, level, blocked, stop };
    };
    /** The notes of the line the text ends in are known when the line is: again, until they agree. Each time it only goes further. */
    const settled = (goal: number): Try => {
      let known = goal, t = set(goal, known);
      for (let n = 0; t.fits && t.main !== known && n < 60; n++) { known = t.main; t = set(known, known); }
      return t;
    };
    const good = (t: Try) => t.fits && !t.late;
    const empty = set(from, from);
    let best: Try | null = carried.length || start.i >= endBlock ? empty : null, last: Try | null = null;
    if (start.i < endBlock) {
      // Further and further while all of it is well; then between the last that was and the first that was not.
      let ok: Try | null = null, bad: Try | null = null;
      const chars = (t: Try) => t.main;
      const ahead = (g: number, n: number) => { let i = Math.floor(g / POS), o = g % POS + n; while (i < endBlock && o > doc.blocks[i].text.length) { const j = after(i); if (j >= endBlock) break; o -= doc.blocks[i].text.length + 1; i = j; } return i * POS + Math.max(0, o); };
      for (let step = 1, g = from + 1; ; step = Math.min(step * 2, 16)) {
        const t = settled(g);
        if (!good(t)) { bad = t; break; }
        ok = t;
        if (t.stop || t.blocked) break;
        g = ahead(chars(t), step === 1 ? 1 : (step - 1) * 40);
      }
      while (ok && bad) {
        // A step back over half of the way; at the end, one line.
        const lines = bad.rows.filter((r) => r.who === 0 && r.g > ok!.main);
        const g = lines.length > 1 ? lines[(lines.length >> 1) - 1].g : 0;
        if (!(g > ok.main)) break;
        const t = settled(g);
        if (t.main >= bad.main) break;
        if (good(t)) ok = t; else bad = t;
      }
      // A line more can only add notes, but a wider one may help: a few more are tried.
      if (ok && !ok.stop && !ok.blocked) for (let t: Try = ok, n = 0; n < 3; n++) { t = settled(t.main + 1); if (!t.fits) break; if (good(t)) { ok = t; n = -1; if (t.stop || t.blocked) break; } }
      if (ok?.blocked) return null;
      if (ok && ok.level) {
        // Back to a better place, as far as four lines up.
        let t: Try = ok;
        for (let n = 0; n < 5 && t.level; n++) {
          const lines = t.rows.filter((r) => r.who === 0);
          if (lines.length < 2) break;
          const p: Try = settled(lines[lines.length - 2].g);
          if (!good(p) || p.main >= t.main) break;
          t = p;
          if (t.level < ok.level && t.rows.some((r) => r.who === 0)) { ok = t; if (!t.level) break; }
        }
      }
      last = ok ?? bad;
      // Not even one line with all of its notes: with those that can start, on a page that has nothing else.
      if (ok) best = ok; else if (!best || !(best.rest[0].length || best.rest[1].length || best.rows.length)) best = last!.fits ? last : best;
    }
    if (!best || (!best.rows.length && !held.length)) return null;
    // Written: the lines of its paragraphs are as wide as they were tried.
    const page: Page = { start: this.startOf({ ...at, notes: carried }), slices: [], around: true }, notes: Slice[] = [];
    if (this.opensName(at.block, at.line)) page.opens = true;
    const was = new Map<number, Cut[] | undefined>();
    for (const r of best.rows) {
      const id = doc.blocks[r.i].id, all = this.columnWidth(r.i);
      if (!was.has(id)) { was.set(id, this.cuts.get(id)); if (!r.l) this.cuts.delete(id); else if (!this.cuts.has(id)) this.cut(r.i, 0, {}); }
      this.cut(r.i, r.l, { left: r.x, right: all - r.x - r.width });
    }
    for (const r of best.rows) if (this.lines(r.i)[r.l]?.end !== r.end) {
      this.stats.aroundMissed++;
      for (const [id, c] of was) if (c) this.cuts.set(id, c); else this.cuts.delete(id);
      return null;
    }
    for (const r of best.rows) {
      const id = doc.blocks[r.i].id, into = r.who ? notes : page.slices, prev = into.filter((s) => s.block === id).pop();
      if (prev && prev.to === r.l) prev.to++; else into.push({ block: id, from: r.l, to: r.l + 1, y: r.y });
    }
    const queue = held.length || best.foot.length ? this.placeAreas(page, [...held, ...best.foot], held.length, best.bottom, H, others) : [];
    if (notes.length) page.notes = [...notes, ...(page.notes ?? [])];
    const rest = [...best.rest[0], ...best.rest[1], ...queue];
    let end = start.i < endBlock ? Math.floor(Math.max(from, best.main) / POS) : at.block;
    while (end > 0 && doc.blocks[end]?.note !== undefined) end--;
    const next = best.next && best.next.i < endBlock ? { block: best.next.i, line: best.next.l, notes: rest } : rest.length ? { block: end, line: this.endLine(end), notes: rest } : null;
    return { page, floats: [], bottom: best.bottom, later: [], next };
  }

  /** A page of a table on its side (its caption and its notes with it), from `at`: built as a straight page is, and turned about the middle of this one. */
  private sidewaysPage(k: number, at: { block: number; line: number; notes: NotePos[] }): { page: Page; next: { block: number; line: number; notes: NotePos[] } | null } {
    const r = this.sidewaysAt(at.block)!, name = this.nameAt(at.block), width = this.columnWidth(r.first), height = this.page.widthOf ? this.page.widthOf(name) : this.page.width;
    const { page, next } = this.buildPage(at.block, at.line, at.notes, r.end, height + 0.01, { area: this.noteRoom(k, at), turned: true });
    // Turned by a quarter about (x, y), the middle of the straight page comes to the middle of the content.
    const deg = r.table.turn!, u = height / 2, v = this.contentHeight(k, at) / 2, a = width / 2, b = height / 2;
    page.turn = { deg, width, height, ...(deg === 90 ? { x: (u + b + a - v) / 2, y: (u + b + v - a) / 2 } : { x: (u - b + v + a) / 2, y: (v + a - u + b) / 2 }) };
    return { page, next };
  }

  /** A page once it is full: where its text stands in its height, and margins that change places on the other side of the leaf. `ends`: no text goes on from it. */
  private stand(page: Page, k: number, at: { block: number; line: number }, bottom: number, ends: boolean) {
    if (this.mirrors && this.isRight(k) !== (this.page.firstRight ?? true)) for (const s of page.slices) {
      const i = this.doc.indexOf(s.block), st = this.style(i);
      if (!st.mirror || this.doc.blocks[i].cell || this.doc.blocks[i].multicol) continue;
      const dx = (st.insetRight ?? 0) - (st.insetLeft ?? 0);
      if (dx) s.dx = (s.dx ?? 0) + dx;
    }
    const align = this.page.alignOf?.(k === 0, this.isRight(k), this.pageName(k, at.block), this.opensName(at.block, at.line));
    if (!align || !page.slices.length || page.blank || page.around) return;
    const room = (page.noteRule !== undefined ? page.noteRule - this.noteRoom(k, at).above + this.noteRoom(k, at).rule : this.contentHeight(k, at)) - bottom;
    if (!(room > 0.01)) return;
    const down = (y: number) => (align === 'center' ? room / 2 : align === 'end' ? room : y);
    // Between paragraphs, a table as one of them; not where the text stops, nor in columns.
    if (align === 'justify') {
      const of = (s: Slice) => { const b = this.doc.get(s.block); return b.cell ? rootTable(b.cell) : b; };
      if (ends || page.slices.some((s) => this.doc.get(s.block).multicol)) return;
      const tops: number[] = [];
      let last: unknown;
      for (const s of page.slices) { const o = of(s); if (o !== last) tops.push(s.y); last = o; }
      if (tops.length < 2) return;
      const each = room / (tops.length - 1), nth = (y: number) => { let n = 0; while (n + 1 < tops.length && tops[n + 1] <= y + 0.01) n++; return n * each; };
      // A cell's box starts above its text.
      const boxes = (page.cells ?? []).map((c) => nth(Math.max(c.y, ...page.slices.filter((s) => { const b = this.doc.get(s.block); return b.cell && s.y >= c.y - 0.01 && s.y < c.y + c.height; }).slice(0, 1).map((s) => s.y))));
      for (const s of page.slices) s.y += nth(s.y);
      page.cells = page.cells?.map((c, i) => ({ ...c, y: c.y + boxes[i] }));
      if (!page.cells) delete page.cells;
      return;
    }
    for (const s of page.slices) s.y += down(0);
    if (page.cells) page.cells = page.cells.map((c) => ({ ...c, y: c.y + down(0) }));
    if (page.rules) page.rules = page.rules.map((c) => ({ ...c, y: c.y + down(0) }));
  }

  private startOf(at: { block: number; line: number; notes: NotePos[]; later?: { block: number; line: number; notes: NotePos[] }[] }): Page['start'] {
    const n = this.doc.blocks.length, block = this.doc.blocks[Math.min(at.block, n - 1)].id, line = at.block < n ? at.line : this.endLine(n - 1);
    const later = at.later?.map((x) => ({ block: this.doc.blocks[x.block].id, line: x.line, ...(x.notes.length ? { notes: x.notes } : {}) }));
    return { block, line, ...(at.notes.length ? { notes: at.notes } : {}), ...(later?.length ? { later } : {}) };
  }

  /**
   * One page, by CSS Fragmentation. The page's content is a
   * vertical list: lines (boxes), the collapsed margins between blocks (glue that does not
   * stretch), and the places a break may go, between blocks (class A) and between the lines
   * of a block (class B). Each place gets the rules it breaks:
   *   0: none;
   *   1: orphans or widows only (Rule 3), relaxed first;
   *   2: break-after: avoid, or break-inside: avoid (Rules 1, 2 and 4).
   * The page takes everything that fits and breaks at the last place with the fewest broken
   * rules. A forced break (break-before: page) ends the page where it stands. A page never
   * breaks before its first line: a line taller than the page is placed alone.
   * Margins at a break are truncated, except after a forced break (and at the start of the
   * document), where the block keeps its own margin-top.
   *
   * Footnotes: a line fits only if the notes it calls fit
   * too, with the notes of the lines before it and those carried in: all of them whole,
   * except the last, of which only up to its first good split is needed. The notes are
   * placed at the foot of the page in order, and the one that does not fit whole is split;
   * the rest goes on to the next page.
   */
  private buildPage(fromBlock: number, fromLine: number, carried: NotePos[], endBlock: number, H: number, opts: { column?: number; keepTop?: boolean; /** Every line fits whole, also one that need not (`--pagehtml-line-height-fit`). */ whole?: boolean; area?: NoteRoom; /** The page of a table on its side. */ turned?: true } = {}): { page: Page; floats: readonly Placed[]; bottom: number; next: { block: number; line: number; notes: NotePos[] } | null; /** The tables on their side it went past, by their first block. */ later: number[] } {
    // opts.column: which column of an element with columns: no notes (the page places them),
    // and a column break ends it too. keepTop: the element's first block keeps its margin-top.
    const inColumn = opts.column !== undefined, area = opts.area ?? NOTE_ROOM, { sep } = area;
    const slices: Slice[] = [];
    const page: Page = { start: this.startOf({ block: fromBlock, line: fromLine, notes: carried }), slices };
    if (fromLine > 0 && fromBlock < this.doc.blocks.length && !this.doc.blocks[fromBlock].cell && this.cuts.get(this.doc.blocks[fromBlock].id)?.some((c) => c.left || c.right || c.gap || (c.line && !this.uneven(fromBlock)))) page.shaped = true;
    const flow = new Flow(), done = new Set<string>(), passed: number[] = [];
    /** The floats, each with the slice and the line it goes with, and how low it reaches. */
    const deeps: { n: number; l: number; bottom: number }[] = [];
    /** How blocks were cut before this page met them: a page kept from before may start at one the break left out. */
    const kept = new Map<number, [Cut[] | undefined, FloatPlace[] | undefined]>();
    const keep = (id: number) => { if (!kept.has(id)) kept.set(id, [this.cuts.get(id), this.places.get(id)]); };
    /** Nothing but floats stands on the page. */
    let bare = true;
    if (!inColumn && this.opensName(fromBlock, fromLine)) page.opens = true;
    /** For each of page.cells, how many slices the page had once it was placed. */
    const cellAt: number[] = [];
    const ruleAt: number[] = [];
    // The notes of this page so far: carried, then called. need = what they take at least.
    const items: NotePos[] = [...carried];
    // Notes carried in take all the room they need (TeX gives a held-over insertion the same),
    // up to all the page but one line of text. They give way to notes called on this page,
    // which must start here: at least the first of them, up to its first good split, stays.
    let carriedUse = 0, carriedMin = 0;
    for (let k = 0; k < carried.length; k++) {
      const lines = this.noteLines(carried[k]);
      const full = Layout.noteHeight(lines, lines.length);
      carriedUse += full;
      if (k === 0) carriedMin = this.noteMin(lines);
    }
    // The notes called on this page: the ones before the last whole, and the least of the last.
    let whole = 0, lastMin = 0;
    // A line whose notes fill the page took it: no later line's notes start here.
    let crowded = false;
    // Where notes stand beside one another, what they need is the height of all of them together.
    const together = !inColumn && (area.columns !== undefined || area.rows !== undefined || this.noteRuns !== undefined);
    let mode: 'full' | 'limit' | 'least' = 'full', limit = 0, counted = Infinity, asked = '', answer = 0;
    const needAll = (as = mode) => {
      if (whole === Infinity) return Infinity;
      const n = Math.min(items.length, Math.max(counted, carried.length)), key = `${n}|${as}|${items[n - 1].block}`;
      if (key === asked) return answer;
      const own = as === 'full' ? carried.map((pos): NoteShare => ({ pos })) : carried.slice(0, 1).map((pos): NoteShare => ({ pos, least: true }));
      const h = sep + this.sharesHeight([...own, ...this.leastOf(items.slice(carried.length, n), area)], area);
      asked = key;
      return (answer = as === 'limit' ? Math.max(limit, h) : h);
    };
    const need = () => (!items.length ? 0 : together ? needAll() : sep + carriedUse + whole + lastMin);
    /** The notes the lines from..to of block bi call, after those of the page so far (tables and columns, placed whole). */
    const callNotes = (bi: number, from: number, to: number) => {
      const ls = this.lines(bi);
      const a = ls[from].start, z = ls[to]?.start ?? Infinity;
      for (const c of this.callsIn.get(bi) ?? []) {
        if (c.offset < a || c.offset >= z) continue;
        const ni = this.notes.get(c.note);
        if (!ni || this.asideOf(ni[0])) continue;
        if (items.length > carried.length) { const prevLines = this.noteLines(items[items.length - 1]); whole += Layout.noteHeight(prevLines, prevLines.length); }
        const pos = { block: this.doc.blocks[ni[0]].id, line: 0 };
        items.push(pos);
        lastMin = this.noteMin(this.noteLines(pos));
      }
    };
    interface Place { level: number; next: [number, number]; count: number; to: number; notes: number; y: number }
    const places: Place[] = [];
    let y = 0; // the bottom of the last line placed
    const snap = (level: number, next: [number, number]) =>
      places.push({ level, next, count: slices.length, to: slices.length ? slices[slices.length - 1].to : 0, notes: items.length, y: bodyBottom });
    let bodyBottom = 0;
    let prev: BlockStyle | null = null;
    /** A break between the block before and one of this `break-inside: avoid` breaks an `avoid`. */
    const held = (group: number | undefined) => !!prev?.keepWithNext || (group !== undefined && group === prev?.breakInsideAvoid);
    let lastBody = -1;
    const finish = (next: [number, number] | null, notesTo: number, bottom: number, level = 0) => {
      for (const d of deeps) if (d.n < slices.length || (d.n === slices.length && d.n > 0 && d.l < slices[d.n - 1].to)) bottom = Math.max(bottom, d.bottom);
      if (next) for (const [id, [c, p]] of kept) {
        const i = this.doc.indexOf(id);
        if (i < next[0] || (i === next[0] && next[1] > 0) || this.uneven(i)) continue;
        if (c) this.cuts.set(id, c); else this.cuts.delete(id);
        if (p) this.places.set(id, p); else this.places.delete(id);
      }
      if (page.rules) { page.rules = page.rules.filter((_, k) => ruleAt[k] <= slices.length); if (!page.rules.length) delete page.rules; }
      // Notes called after the break are called again on the next page.
      const queue = inColumn ? [] : this.placeNotes(page, items.slice(0, notesTo), carried.length, bottom, H, area);
      const { floats } = flow, later = next ? passed.filter((i) => i < next[0]) : passed;
      if (next) return { page, floats, bottom, later, next: { block: next[0], line: next[1], notes: queue }, level };
      const end = lastBody >= 0 ? lastBody : fromBlock;
      if (queue.length) return { page, floats, bottom, later, next: { block: end, line: this.endLine(end), notes: queue }, level };
      return { page, floats, bottom, later, next: null, level };
    };
    /** The page ends at the best place before what does not fit: of those that break the fewest rules (no more than `most`), the last. The cells of a table that the break takes off the page go too. */
    const retreat = (most = 2) => {
      let best: Place | null = null;
      for (const p of places) if (p.level <= most && (!best || p.level <= best.level)) best = p;
      if (!best) return null;
      const { count, to, next, notes, y: at, level } = best;
      if (page.cells) { page.cells = page.cells.filter((_, k) => cellAt[k] <= count); if (!page.cells.length) delete page.cells; }
      slices.length = count;
      if (count) slices[count - 1].to = to;
      return finish(next, notes, at, level);
    };
    /** A box that waits for the first line beside it, to stand with it (`--pagehtml-opening-align: top`). */
    let opens = null as { slices: Slice[]; cells: CellPiece[]; bottom: number } | null;
    // Carried notes that leave no room for a line of text: a page of notes alone.
    if (carried.length && fromBlock < endBlock) {
      let i = fromBlock;
      while (i < endBlock && this.doc.blocks[i].note !== undefined) i++;
      const h = i < endBlock ? this.heights(i)[i === fromBlock ? fromLine : 0] ?? 0 : 0;
      if (need() + h > H) { carriedUse = Math.max(carriedMin, H - h - sep); mode = 'limit'; limit = H - h; }
      if (need() + h > H) return finish([fromBlock, fromLine], items.length, 0);
    }
    for (let i = fromBlock; i < endBlock; i++) {
      if (this.doc.blocks[i].note !== undefined) continue;
      const side = opts.turned || inColumn ? undefined : this.sidewaysAt(i);
      if (side) {
        // A table on its side: the text goes on in its place, and it has a page after this one.
        if (slices.length && this.breakAt(i)) return finish([i, 0], items.length, bodyBottom);
        passed.push(i);
        i = side.end - 1;
        continue;
      }
      const mc = this.doc.blocks[i].multicol;
      if (mc && !inColumn) {
        // Columns: what of the element goes on this page (columnsFragment), its notes at
        // the page's foot. A page that starts inside it goes on from its block and line.
        const R = this.regionOf(mc, i);
        const goingOn = i === fromBlock && (i !== R.first || fromLine > 0);
        // After the last line: only the notes of the page before were left (finish).
        if (goingOn && this.ended(i, fromLine) && this.doc.blocks.slice(i + 1, R.end).every((b) => b.note !== undefined)) { lastBody = i; i = R.end - 1; continue; }
        const start: [number, number] = goingOn ? [i, fromLine] : [i, 0];
        let top: number;
        if (!slices.length) top = goingOn ? 0 : i <= this.boxesOn().first || mc.breakBefore ? mc.marginBefore : 0;
        else {
          if (mc.breakBefore) return finish([i, 0], items.length, bodyBottom);
          snap(prev!.keepWithNext ? 2 : 0, [i, 0]);
          top = y - prev!.marginAfter + Math.max(mc.marginBefore, prev!.marginAfter);
        }
        const pageTop = !slices.length;
        if (flow.floats.length) top = flow.clear(top, mc.insetLeft, this.columnWidth(i) - mc.insetRight);
        for (let k = R.first; k < R.end; k++) if (this.gridAt(k)) { top = this.onGrid(k, 1, top); break; }
        bare = false;
        const saved = { n: items.length, whole, lastMin };
        const cuts = mc.widths ? new Map(this.doc.blocks.slice(R.first, R.end).map((b) => [b.id, this.cuts.get(b.id)])) : undefined;
        let frag = null as ReturnType<Layout['columnsFragment']>;
        /** The columns in `room`, and how far they and the notes they call run past the page; null when nothing fits. */
        const tryRoom = (room: number): number | null => {
          const fill = (all: boolean) => {
            items.length = saved.n; whole = saved.whole; lastMin = saved.lastMin;
            frag = this.columnsFragment(mc, R, start, room, pageTop, all);
            for (const sl of frag?.slices ?? []) if (!sl.repeat) callNotes(this.doc.indexOf(sl.block), sl.from, sl.to);
            return frag;
          };
          let got = fill(saved.n > 0);
          // On a page with notes every line fits whole: whether it has any is known once the columns are.
          if (got && !saved.n && items.length && got.height > room + 1e-6) got = fill(true);
          if (!got) return null;
          return top + got.height + need() - H;
        };
        const room = H - top - need();
        const over = tryRoom(room);
        if (over !== null && over > 0) {
          // The notes these columns call do not fit under them. Less room holds fewer lines and
          // fewer notes: the most that fits is found by halving, to the pixel.
          let lo = Math.max(0, H - top - need()), hi = room, best = -1;
          for (let mid = lo; ; mid = (lo + hi) / 2) {
            const o = tryRoom(mid);
            if (o !== null && o <= 0) best = lo = mid; else if (o === null) lo = mid; else hi = mid;
            if (hi - lo <= 1) break;
          }
          tryRoom(best >= 0 ? best : Math.min(lo, hi));
        }
        if (!frag) {
          // Pages kept from before may start at it: its lines are theirs again.
          for (const [id, c] of cuts ?? []) if (c) this.cuts.set(id, c); else this.cuts.delete(id);
          let best: Place | null = null;
          for (const p of places) if (!best || p.level <= best.level) best = p;
          if (best) {
            if (page.cells) { page.cells = page.cells.filter((_, k) => cellAt[k] <= best!.count); if (!page.cells.length) delete page.cells; }
            slices.length = best.count;
            if (best.count) slices[best.count - 1].to = best.to;
            return finish(best.next, best.notes, best.y, best.level);
          }
          return finish([i, 0], saved.n, bodyBottom, 2);
        }
        for (const sl of frag.slices) slices.push({ ...sl, y: top + sl.y });
        for (const b of frag.cells) { (page.cells ??= []).push({ ...b, y: top + b.y }); cellAt.push(slices.length); }
        for (const b of frag.rules) { (page.rules ??= []).push({ ...b, y: top + b.y }); ruleAt.push(slices.length); }
        bodyBottom = top + frag.height;
        lastBody = frag.last;
        if (frag.next) return finish(frag.next, items.length, bodyBottom);
        lastBody = R.end - 1;
        y = bodyBottom + mc.marginAfter;
        prev = { ...this.style(R.end - 1), marginAfter: mc.marginAfter, keepWithNext: undefined, breakInsideAvoid: undefined };
        i = R.end - 1;
        continue;
      }
      const cell = this.doc.blocks[i].cell;
      if (cell) {
        // A table (steps t2): whole row groups while they fit, then a break between them
        // or inside one (Tables.fragment). A page that starts in a table goes on from the group
        // it starts at; `line` > 0 there is 1 + the cut in 1/64 px (see TABLE_CUT).
        const T = rootTable(cell);
        // A box on the page takes no room in it (overlaysOf).
        if (T.place) { i = this.tables.blocksOf(T).at(-1)!; continue; }
        const box = this.tables.box(T);
        const list = box.blocks;
        const lastI = list[list.length - 1];
        const groups = this.tables.groups(T);
        /** The `break-inside: avoid` it is, or is in. */
        const avoid = T.whole ? this.style(list[0]).breakInsideAvoid : undefined;
        const goingOn = i === fromBlock && (i !== list[0] || fromLine > 0);
        // After its end: only the notes of the page before were left (finish).
        if (goingOn && i === lastI && this.ended(i, fromLine)) { lastBody = lastI; continue; }
        // A table that floats: out of the way of the text, which goes on beside it. One higher than the page stands in the text.
        if (T.float && !goingOn && T.marginBefore + box.height + T.marginAfter <= H) {
          if (slices.length && T.breakBefore) return finish([i, 0], items.length, bodyBottom);
          if (slices.length) snap(held(avoid) ? 2 : 0, [i, 0]);
          const { left, right, width } = this.tables.floatRoom(T), p = flow.place(T.float, width, T.marginBefore + box.height + T.marginAfter, seenOf(T, width), y + (slices.length || i <= this.boxesOn().first || opts.keepTop ? T.above ?? 0 : 0), left, right);
          const frag = this.tables.fragment(T, 0, undefined, Infinity, Infinity, true)!, top = p.y + T.marginBefore;
          const saved = { n: items.length, whole, lastMin };
          for (const part of frag.parts) if (!part.repeat) callNotes(part.block, part.from, part.to);
          if (p.y + p.height + need() > H && slices.length) {
            items.length = saved.n; whole = saved.whole; lastMin = saved.lastMin;
            let best: Place | null = null;
            for (const q of places) if (!best || q.level <= best.level) best = q;
            slices.length = best!.count;
            if (page.cells) { page.cells = page.cells.filter((_, k) => cellAt[k] <= best!.count); if (!page.cells.length) delete page.cells; }
            if (best!.count) slices[best!.count - 1].to = best!.to;
            return finish(best!.next, best!.notes, best!.y, best!.level);
          }
          const dx = p.x - (T.float === 'left' ? left : right - width);
          const from = slices.length, fromCells = page.cells?.length ?? 0;
          for (const part of frag.parts) {
            const last = slices[slices.length - 1], id = this.doc.blocks[part.block].id;
            if (last && last.block === id && last.to === part.from) { last.to = part.to; continue; }
            slices.push({ block: id, from: part.from, to: part.to, y: top + part.y, ...(dx ? { dx } : {}), ...turnOf(part.turn, dx) });
          }
          for (const b of frag.boxes) { (page.cells ??= []).push({ ...b, x: b.x + dx, y: top + b.y }); cellAt.push(slices.length); }
          deeps.push({ n: slices.length, l: 0, bottom: p.y + p.height });
          if (T.openTop && slices.length > from) opens = { slices: slices.slice(from), cells: (page.cells ?? []).slice(fromCells), bottom: p.y + p.height };
          lastBody = lastI;
          // It stays with the text after it.
          prev = { ...(prev ?? this.style(lastI)), marginAfter: prev?.marginAfter ?? 0, keepWithNext: true, breakInsideAvoid: undefined };
          i = lastI;
          continue;
        }
        let group = 0;
        if (goingOn) for (let k = 0; k < groups.length; k++) if (groups[k].first <= i) group = k;
        const cut = goingOn && fromLine > 0 ? (fromLine - 1) / TABLE_CUT : undefined;
        let top: number;
        if (!slices.length) top = goingOn ? 0 : i <= this.boxesOn().first || T.breakBefore || opts.keepTop ? T.marginBefore : 0;
        else {
          if (T.breakBefore || (inColumn && this.style(list[0]).columnBreak)) return finish([i, 0], items.length, bodyBottom);
          snap(held(avoid) ? 2 : 0, [i, 0]);
          top = y - prev!.marginAfter + Math.max(T.marginBefore, prev!.marginAfter);
        }
        const pageTop = !slices.length;
        if (flow.floats.length) { const w = this.tables.widths(T); top = flow.clear(top, w.x, w.x + w.width); }
        bare = false;
        // The notes the table's lines on this page call start on this page. Less room holds fewer
        // lines, and those call no more notes: the table gets the most room in which both fit.
        const saved = { n: items.length, whole, lastMin };
        let frag = null as ReturnType<Tables['fragment']>;
        /** What of the table goes in `room`, and how far it and the notes it calls run past the page; null when nothing does. */
        const tryRoom = (room: number): number | null => {
          items.length = saved.n; whole = saved.whole; lastMin = saved.lastMin;
          frag = this.tables.fragment(T, group, cut, room, H, pageTop);
          if (!frag) return null;
          for (const part of frag.parts) if (!part.repeat) callNotes(part.block, part.from, part.to);
          return top + frag.height + need() - H;
        };
        const room = H - top - need();
        const over = tryRoom(room);
        if (over !== null && over > 0) {
          // Halved between what fits (`lo`) and what does not (`hi`), as a later row may be all that calls the note.
          // From the height taken, not the room given: the columns may end well above it.
          let lo = 0, hi = Math.min(room, frag!.height), best: number | undefined;
          for (let r = hi - over; ; r = (lo + hi) / 2) {
            const o = tryRoom(r);
            if (o !== null && o > 0) hi = Math.min(r, frag!.height);
            else { lo = r; if (o !== null) best = r; }
            if (hi - lo <= 1 / TABLE_CUT) break;
          }
          const at = best ?? Math.min(lo, hi);
          tryRoom(at);
          // To the last bit: all that the notes of these lines leave.
          const all = H - top - need();
          if (best !== undefined && all > at && (tryRoom(all) ?? 1) > 0) tryRoom(at);
        }
        if (!frag) {
          // Nothing of the table fits under what stands here: the best place before it.
          const back = retreat();
          if (back) return back;
          return finish([i, 0], saved.n, bodyBottom, 2);
        }
        // One that is to stay whole does not end here, nor any under its head alone: a place before it that breaks no `avoid` is better.
        const cutsAvoid = !!frag.next && (avoid !== undefined || (!goingOn && !pageTop && this.tables.headAlone(T, frag, H)));
        if (cutsAvoid) { const back = retreat(1); if (back) return back; }
        // Lines of one block that follow each other go in one slice.
        for (const part of frag.parts) {
          const last = slices[slices.length - 1];
          const lineY = top + part.y;
          if (last && last.block === this.doc.blocks[part.block].id && last.to === part.from && !last.repeat === !part.repeat) { last.to = part.to; continue; }
          const sl: Slice = { block: this.doc.blocks[part.block].id, from: part.from, to: part.to, y: lineY };
          if (part.repeat) sl.repeat = true;
          if (part.turn) sl.turn = part.turn;
          slices.push(sl);
        }
        for (const b of frag.boxes) { (page.cells ??= []).push({ ...b, y: top + b.y }); cellAt.push(slices.length); }
        bodyBottom = top + frag.height;
        if (frag.next) {
          lastBody = lastI;
          const g = groups[frag.next.group];
          return finish([g.first, frag.next.cut === undefined ? 0 : 1 + Math.round(frag.next.cut * TABLE_CUT)], items.length, bodyBottom, cutsAvoid ? 2 : 0);
        }
        lastBody = lastI;
        y = bodyBottom + T.marginAfter;
        prev = { ...this.style(lastI), marginAfter: T.marginAfter, keepWithNext: this.doc.blocks.slice(lastI + 1).find((b) => b.note === undefined)?.caption?.side === 'bottom' || undefined, breakInsideAvoid: avoid };
        i = lastI;
        continue;
      }
      const st = this.style(i);
      const id = this.doc.blocks[i].id, goingOn = i === fromBlock && fromLine > 0;
      if (!goingOn && this.eased.size) this.uneased(id);
      if (!inColumn || !this.uneven(i)) keep(id);
      let shaped = goingOn && this.floating(i).length > 0;
      // The lines under this one, as they were beside another page's floats.
      if (goingOn && this.cuts.has(id)) this.cut(i, fromLine, {});
      if (inColumn && this.uneven(i)) this.cut(i, i === fromBlock ? fromLine : 0, { col: opts.column! });
      let lines = this.lines(i);
      let hs = this.heights(i);
      const calls = inColumn ? undefined : this.callsIn.get(i);
      const first = i === fromBlock ? fromLine : 0;
      let top: number;
      if (!slices.length || bare) {
        // The top of the page: margins truncate, unless no unforced break is above.
        top = first > 0 ? 0 : i <= this.boxesOn().first || (opts.keepTop && i === fromBlock) ? st.marginBefore : st.breakBefore ? st.marginBeforeOwn ?? st.marginBefore : 0;
      } else {
        if (st.breakBefore || (inColumn && st.columnBreak)) return finish([i, 0], items.length, bodyBottom);
        // Class A: Rule 1 (break-after: avoid on the block before), Rule 2 (one break-inside: avoid around both).
        snap(held(st.breakInsideAvoid) ? 2 : 0, [i, 0]);
        // y already holds the margin-bottom of the block before; the two collapse into the larger.
        top = y - prev!.marginAfter + Math.max(st.marginBefore, prev!.marginAfter);
      }
      top = this.onGrid(i, first, top);
      if (slices.length && bare) snap(2, [i, 0]);
      bare = false;
      if (!goingOn) {
        // One that had a float beside it and has none now is broken as it was without it.
        const had = this.cuts.has(id);
        shaped = this.enter(flow, i, top);
        if (shaped || had) { lines = this.lines(i); hs = this.heights(i); }
      }
      lastBody = i;
      let slice: Slice | null = null, down = 0;
      for (let l = first; l < lines.length; l++) {
        let deep = -Infinity;
        if (shaped) {
          const r = this.shape(flow, i, l, l === first ? top : y, l === first, done);
          if (l === first) { down = r.top - top; top = r.top; }
          deep = r.deep;
          lines = this.lines(i); hs = this.heights(i);
          if (l >= lines.length) break;
        }
        if (l > first && !this.inRow(i, l)) {
          // Class B: Rule 4 (break-inside: avoid on the block or around it), Rule 3 (orphans, widows).
          const level = st.breakInsideAvoid !== undefined ? 2 : l - first >= st.orphans && lines.length - l >= st.widows ? 0 : 1;
          snap(level, [i, l]);
        }
        const lineTop = l === first ? top : y;
        // The notes this line calls, with what the page already holds.
        const before = items.length;
        if (calls) {
          const end = lines[l + 1]?.start ?? Infinity;
          const was = { whole, lastMin };
          let own = 0, ownLast = 0; // what this line's notes need, as if alone on a page
          for (const c of calls) {
            if (c.offset < lines[l].start || c.offset >= end) continue;
            const ni = this.notes.get(c.note);
            if (!ni || this.asideOf(ni[0])) continue;
            if (items.length > carried.length) { const prevLines = this.noteLines(items[items.length - 1]); whole += Layout.noteHeight(prevLines, prevLines.length); }
            const pos = { block: this.doc.blocks[ni[0]].id, line: 0 };
            if (items.length > before) { const prevLines = this.noteLines(items[items.length - 1]); own += Layout.noteHeight(prevLines, prevLines.length); }
            items.push(pos);
            lastMin = ownLast = this.noteMin(this.noteLines(pos));
          }
          // Notes that cannot all start on one page with their line, on any page: the line
          // needs room only for the start of the first; the others start where they can.
          if (items.length > before && crowded) whole = Infinity;
          else if (items.length - before > 1 && hs[l] + sep + (together ? this.sharesHeight(this.leastOf(items.slice(before), area), area) : own + ownLast) > H) {
            crowded = true;
            counted = before + 1;
            whole = was.whole;
            if (before > carried.length) { const prevLines = this.noteLines(items[before - 1]); whole += Layout.noteHeight(prevLines, prevLines.length); }
            lastMin = this.noteMin(this.noteLines(items[before]));
          }
        }
        // A line that calls notes may take room from the notes carried in.
        if (together) { if (items.length > before && mode !== 'least' && lineTop + hs[l] + need() > H && lineTop + hs[l] + needAll('least') <= H) mode = 'least'; }
        else if (items.length > before && lineTop + hs[l] + need() > H && carriedUse > carriedMin) {
          const was = carriedUse;
          carriedUse = carriedMin;
          if (lineTop + hs[l] + need() > H) carriedUse = was;
        }
        // At the foot of a page with no notes, what a line has over the height that must fit may stand past the text's end.
        const spare = items.length || opts.whole ? 0 : this.footSpare(st);
        if (Math.max(lineTop + hs[l] - spare, deep) + need() > H && slices.length) {
          // Full: break at the last place with the fewest broken rules.
          let best: Place | null = null;
          for (const p of places) if (!best || p.level <= best.level) best = p;
          if (best) {
            slices.length = best.count;
            if (best.count) slices[best.count - 1].to = best.to;
            return finish(best.next, best.notes, best.y, best.level);
          }
        }
        if (!slice) { slice = { block: id, from: l, to: l, y: lineTop, ...(down && !l ? { down } : {}) }; slices.push(slice); }
        slice.to = l + 1;
        // A box whose letters stand as high as the first line beside it.
        if (opens) {
          const o = opens.slices[0], by = lineTop + this.lettersTop(i, l) - o.y - this.lettersTop(this.doc.indexOf(o.block), o.from);
          if (lineTop < opens.bottom - 0.01) { for (const s of opens.slices) s.y += by; for (const c of opens.cells) c.y += by; }
          opens = null;
        }
        if (deep > -Infinity) deeps.push({ n: slices.length, l, bottom: deep });
        y = lineTop + hs[l];
        bodyBottom = y;
      }
      y += st.marginAfter;
      prev = st;
    }
    return finish(null, items.length, bodyBottom);
  }

  /**
   * Put notes at the foot of the page, under text that ends at `bottom`. The first
   * `carriedCount` are carried in: they get the room the others leave them (the others must
   * start here). In each group, notes go whole while they fit, then the one that does not is
   * split at its last good place that fits (or its last line that fits). Returns what goes on
   * to the next page, in order: the rest of the carried notes, then of the others.
   */
  private placeNotes(page: Page, items: NotePos[], carriedCount: number, bottom: number, H: number, area: NoteRoom): NotePos[] {
    if (!items.length) return [];
    if (area.rows) return this.placeAreas(page, items, carriedCount, bottom, H, area);
    if (area.columns || this.noteRuns) return this.placeShares(page, items, carriedCount, bottom, H, area);
    const all = items.map((n) => this.noteLines(n));
    let freshNeed = 0;
    for (let k = carriedCount; k < items.length; k++) freshNeed += k < items.length - 1 ? Layout.noteHeight(all[k], all[k].length) : this.noteMin(all[k]);
    const room = H - bottom - area.sep;
    const placed: { line: NoteLine; at: number }[] = [];
    let used = 0;
    const rest: NotePos[] = [];
    const group = (from: number, to: number, limit: number) => {
      for (let k = from; k < to; k++) {
        const lines = all[k];
        const lead = placed.length ? lines[0].gap : 0;
        let take = lines.length;
        if (used + lead + Layout.noteHeight(lines, lines.length) > limit) {
          take = 0;
          let good = 0;
          for (let j = 1; j < lines.length; j++) {
            if (used + lead + Layout.noteHeight(lines, j) > limit) break;
            take = j;
            if (this.goodSplit(lines, j)) good = j;
          }
          if (good) take = good;
        }
        let at = used + lead;
        for (let j = 0; j < take; j++) { if (j) at += lines[j].gap; placed.push({ line: lines[j], at }); at += lines[j].h; }
        if (take) used = at;
        if (take < lines.length) {
          const n = lines[take];
          rest.push({ block: this.doc.blocks[n.i].id, line: n.l }, ...items.slice(k + 1, to));
          return;
        }
      }
    };
    group(0, carriedCount, Math.max(0, room - freshNeed));
    group(carriedCount, items.length, room);
    if (!placed.length && !page.slices.length) {
      // Not even one line fits, and nothing else is on the page: it is placed alone, as a line of text is, and the pages come to an end.
      const [line, next] = all[0];
      placed.push({ line, at: 0 });
      used = line.h;
      if (next) rest[0] = { block: this.doc.blocks[next.i].id, line: next.l }; else rest.shift();
    }
    if (!placed.length) return rest;
    const top = H - 0.01 - used - area.sep;
    page.noteRule = top + area.above - area.rule;
    const notes: Slice[] = [];
    for (const { line, at } of placed) {
      const id = this.doc.blocks[line.i].id;
      const last = notes[notes.length - 1];
      if (last && last.block === id && last.to === line.l) last.to = line.l + 1;
      else notes.push({ block: id, from: line.l, to: line.l + 1, y: top + area.sep + at });
    }
    page.notes = notes;
    return rest;
  }

  paginate(): Page[] {
    const t0 = performance.now();
    this.tablesChanged();
    this.indexNotes();
    this.lazyPages = 0;
    this.cuts.clear();
    this.places.clear();
    this.pages = this.doc.blocks.length ? this.paginateFrom(0, 0) : [];
    this.stats.paginateMs = performance.now() - t0;
    this.stats.pagesMade = this.pages.length;
    return this.pages;
  }

  /**
   * Another page: every paragraph breaks again when the column has another width, and the
   * pages are laid out from the first. False: the same page, as far as lines and pages go.
   */
  setPage(page: PageGeometry): boolean {
    const names = [undefined, ...new Set(this.doc.blocks.map((b) => b.format?.pageName))];
    const heights = (g: PageGeometry) => names.flatMap((n) => [true, false].flatMap((f) => [true, false].map((r) => (g.heightOf ? `${g.heightOf(f, r, n).toFixed(3)} ${g.heightOf(f, r, n, true).toFixed(3)} ${g.alignOf?.(f, r, n) ?? ''}${g.alignOf?.(f, r, n, true) ?? ''}${this.blankOf(g, f, r, n)}${g.notesOf ? JSON.stringify([g.notesOf(f, r, n), g.notesOf(f, r, n, true)].map((x) => [x, x?.content && g.noteHead?.(this, x, g.widthOf?.(n) ?? g.width)?.height])) : ''}` : g.height.toFixed(3))))).join();
    const even = (g: PageGeometry) => names.map((n) => [true, false].map((r) => +!!g.balanceOf?.(false, r, n)).join('')).join();
    const wide = names.some((n) => Math.abs((page.widthOf?.(n) ?? page.width) - (this.page.widthOf?.(n) ?? this.page.width)) > 1e-6), same = !wide && heights(page) === heights(this.page) && (page.firstRight ?? true) === (this.page.firstRight ?? true) && even(page) === even(this.page);
    const lies = (g: PageGeometry) => names.map((n) => !!g.turnedOf?.(n)).join(), other = lies(page) !== lies(this.page);
    this.page = page;
    if (other) { this.broken.clear(); this.tablesChanged(); }
    if (same && !other) return false;
    this.cutBlocks.clear(); this.tried.clear();
    if (wide) this.broken.clear();
    // An image is no higher than the page.
    else for (const b of this.doc.blocks) if (b.runs?.some((r) => r.image)) this.broken.delete(b.id);
    this.paginate();
    return true;
  }

  /** Pages from the first, where names, sides, numbers or columns moved: lines stay where their blocks did not change. */
  anew(): void { this.cutBlocks.clear(); this.tried.clear(); this.paginate(); }

  /** Pages of a range of blocks alone (a chapter), for timing. */
  paginateRange(fromBlock: number, toBlock: number): Page[] {
    this.indexNotes();
    return this.paginateFrom(fromBlock, 0, undefined, toBlock);
  }

  /** The page a block's first line is on. */
  pageOfBlock(id: number): number {
    const at = this.doc.indexOf(id), i = this.flowOf(at);
    if (i !== at) return this.pageOfBlock(this.doc.blocks[i].id);
    // A page that starts in the middle of this block is a later page of it, not its first.
    const p = this.pageAtIndex(i, this.pages.length);
    // In a table on its side, on a page after the text around it.
    if (this.sidewaysAt(i)) { for (let k = p; k < this.pages.length; k++) if (this.pageAt(k).turn && this.pages[k].slices.some((s) => s.block === id && !s.repeat)) return k; return p; }
    /** The cell of the outermost table: its rows are what a page is cut through. */
    const outer = (b: Block) => { let c = b.cell; while (c?.table.parent) c = c.table.parent; return c; };
    const cell = outer(this.doc.blocks[i]);
    if (!cell) return p;
    // A page that starts inside a row of a table starts at the cell that goes on: a block of
    // a cell after it can be on any page the row is on.
    // Rows that a cell goes over are cut as one: beside a tall cell, those after the row that goes on may all be on the page before.
    const groups = this.tables.groups(cell.table), together = (row: number) => (groups.find((g) => row <= g.end)?.end ?? row) + 1;
    let first = p;
    for (let k = p; k > 0; k--) {
      const at = outer(this.doc.get(this.pages[k].start.block));
      if (at?.table !== cell.table || at.row >= cell.row + cell.rowSpan || cell.row >= together(at.row)) break;
      if (this.pageAt(k - 1).slices.some((s) => s.block === id && !s.repeat)) first = k - 1;
    }
    return first;
  }

  /**
   * After a change (apply returns what changed and what left): break the changed blocks
   * again, lay out pages from the page before the first affected one, and stop where a new
   * page starts at the same place as an old page past everything that changed (in a table, the
   * change reaches its row, or the whole table: Tables.reach). Blocks that
   * left are still named by the old pages; no page that holds one is kept. `mode`: decision
   * 4, typing keeps the lines before an edit (see `settle`).
   */
  update(change: { changed: number[]; removed: number[] }, mode: 'typing' | 'rest' = 'rest'): { fromPage: number; toPage: number; pagesLaidOut: number; reusedFrom: number | null; ms: number } {
    const t0 = performance.now();
    const widths = this.tables.measured();
    this.tablesChanged();
    this.buildAll();
    const old = this.pages;
    const wasRight = this.firstRight;
    // The notes index holds block indices: it is built again when blocks came or went, or
    // when a changed block is a footnote, calls one, or held a first call.
    // Before any line is broken: the width of a note is that of the page of its call.
    const touchesNotes = change.removed.length > 0 || this.doc.blocks.length !== this.indexedLength || change.changed.some((id) => {
      if (!this.doc.has(id)) return true;
      const i = this.doc.indexOf(id), b = this.doc.blocks[i];
      return b.note !== undefined || b.format?.pageNumber !== undefined || this.numbered.some((x) => x.id === id) || this.callsIn.has(i) || !!b.runs?.some((run) => run.note !== undefined);
    });
    if (touchesNotes) this.indexNotes();
    // Typing: each changed block that was broken before keeps its lines up to
    // the one the edit starts in.
    if (mode === 'typing') {
      for (const id of change.changed) {
        const was = this.broken.get(id);
        if (was && this.doc.has(id) && was.version !== this.doc.get(id).version) this.entry(this.doc.indexOf(id), was);
      }
    }
    if (!this.doc.blocks.length) { this.pages = []; return { fromPage: 0, toPage: 0, pagesLaidOut: 0, reusedFrom: null, ms: performance.now() - t0 }; }
    for (const id of change.removed) { this.broken.delete(id); this.cuts.delete(id); this.cutBlocks.delete(id); this.tried.delete(id); this.places.delete(id); }
    // Pages that hold a removed block: the first bounds the search, the last bounds reuse.
    let remFirst = old.length, remLast = -1;
    if (change.removed.length) {
      const gone = new Set(change.removed);
      for (let k = 0; k < old.length; k++) {
        if (old[k].slices.some((sl) => gone.has(sl.block)) || (old[k].notes ?? []).some((sl) => gone.has(sl.block)) || (old[k].start.notes ?? []).some((n) => gone.has(n.block)) || (old[k].start.later ?? []).some((x) => gone.has(x.block) || x.notes?.some((n) => gone.has(n.block))) || gone.has(old[k].start.block)) { if (remFirst === old.length) remFirst = k; remLast = k; }
      }
    }
    // A changed footnote counts from the page of its call. Its own place in the document
    // still bounds reuse, and no page whose carried notes hold it is reused.
    // The first page changed side: every page did.
    if (this.firstRight !== wasRight) { remFirst = 0; remLast = old.length; }
    const sides = this.sidesMatter();
    const own = change.changed.map((id) => this.doc.indexOf(id));
    const idx = own.map((i) => this.callerOf(i));
    const changedNotes = new Set(change.changed.flatMap((id) => { const n = this.doc.get(id).note; return n === undefined ? [] : [n]; }));
    if (own.length) idx.push(Math.max(...own));
    // In a table, a change reaches past its block: its row may begin on an earlier page, and
    // columns sized by their content move in every row.
    const cells = new Set(idx.flatMap((i) => this.doc.blocks[i]?.cell ?? []));
    for (const cell of cells) idx.push(...this.tables.reach(cell, widths));
    // What is written in a box on the page is on the page of the block the box goes with.
    for (const i of [...idx]) if (i < this.doc.blocks.length) idx.push(this.flowOf(i));
    // One of a run of boxes: what goes on in those after it.
    for (const i of [...idx]) { const t = this.doc.blocks[i] && this.doc.blocks[i].note === undefined ? this.onPage(i) : undefined, run = t?.flow && this.boxesOn().flows.get(t.flow); if (run && t) for (const x of run.slice(run.indexOf(t) + 1)) idx.push(Math.max(0, this.boxesOn().anchor.get(x) ?? 0)); }
    if (change.removed.length) {
      // The tables measured before, and those on the pages it left: one no change came near since was not measured again.
      const near = new Set(widths.keys());
      for (const page of old.slice(remFirst, remLast + 1)) for (const sl of page.slices) { const c = this.doc.has(sl.block) ? this.doc.get(sl.block).cell : undefined; if (c) near.add(rootTable(c)); }
      for (const t of near) {
        if (t.parent || t.fixed) continue;
        const blocks = this.tables.blocksOf(t);
        if (blocks.length && this.tables.moved(t, widths)) idx.push(blocks[0], blocks[blocks.length - 1]);
      }
      // A block that left a row the pages cut: the row's other pages too.
      const inRow = (k: number) => old[k]?.start.line > 0 && this.doc.has(old[k].start.block) && !!this.doc.get(old[k].start.block).cell;
      while (remFirst > 0 && inRow(remFirst)) remFirst--;
      while (remLast >= 0 && inRow(remLast + 1)) remLast++;
    }
    // In columns of different widths a line's number says nothing by itself: it follows from the columns the lines before
    // it stood in. A page that opens with a whole paragraph depends on none of them: from the last such page before the
    // change the pages are laid out, and at the first such page after it they may go on as they were.
    const inUneven = (i: number) => { const b = this.doc.blocks[i]; return b?.multicol?.widths && b.note === undefined ? this.regionOf(b.multicol, i) : undefined; };
    const firstIdx = idx.length ? Math.min(...idx) : this.doc.blocks.length;
    const lastIdx = idx.length ? Math.max(...idx) : -1;
    const pChanged = firstIdx < this.doc.blocks.length ? this.pageAtIndex(firstIdx, remFirst) : old.length;
    let p = Math.max(0, Math.min(pChanged, remFirst, old.length) - 1);
    // What stood after a blank page may now stand on the page before it.
    while (p > 0 && old[p]?.blank) p--;
    // Pages of nothing but what waited (notes that go on, a table on its side) start where the text after them does: it may now stand on the page before them all.
    const next = old[Math.min(pChanged, remFirst)]?.start;
    while (next && p > 0 && old[p].start.block === next.block && old[p].start.line === next.line) p--;
    const uneven = () => old[p]?.start.line > 0 && this.doc.has(old[p].start.block) && inUneven(this.doc.indexOf(old[p].start.block));
    while (p > 0 && uneven()) p--;
    // Two pages that end at one height are laid out together.
    const pairs = !!this.page.balanceOf;
    if (pairs) while (p > 0 && (!this.opensPair(p) || old[p]?.blank || uneven())) p--;
    const key = (st: Omit<Page['start'], 'later'> & Pick<Page['start'], 'later'>): string => `${st.block}:${st.line}${st.notes ? '|' + st.notes.map((n) => `${n.block}.${n.line}`).join(',') : ''}${st.later ? `[${st.later.map(key).join()}]` : ''}`;
    // Old pages past the change, in document order: the ones that start where a new page
    // does are found by binary search. A blank page starts where the page after it does:
    // both are kept, and the side picks one.
    const lo0 = Math.max(p + 1, remLast + 1);
    const posOf = (st: Page['start']) => this.doc.indexOf(st.block) * 1e9 + st.line;
    const startsAt = (start: Page['start']): number[] => {
      const at = posOf(start);
      let lo = lo0, hi = old.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (posOf(old[mid].start) < at) lo = mid + 1; else hi = mid; }
      const out: number[] = [];
      const kk = key(start);
      for (let k = lo; k < old.length && posOf(old[k].start) === at; k++) if (key(old[k].start) === kk) out.push(k);
      return out;
    };
    let reusedFrom: number | null = null;
    const around = this.hasAround;
    const cutsWere = new Map(this.cuts);
    // The first page holds a removed block, or a block now comes before it: from the start of the document.
    const fromOld = p < remFirst && old[p] && (p > 0 || old[0].start.block === this.doc.blocks[0].id);
    const s = fromOld ? old[p].start : { block: this.doc.blocks[0].id, line: 0 };
    const carried = fromOld ? old[p].start.notes ?? [] : [], waited = fromOld ? (old[p].start.later ?? []).map((x) => ({ block: this.doc.indexOf(x.block), line: x.line, notes: x.notes ?? [] })) : [];
    const fresh = this.paginateFrom(this.doc.indexOf(s.block), s.line, (start, index) => {
      if (pairs && !this.opensPair(index)) return false;
      // Only past every changed block can an old page be the same as a new one.
      const at = this.doc.indexOf(start.block);
      if (at <= lastIdx) return false;
      if (start.later?.some((x) => this.doc.indexOf(x.block) <= lastIdx || x.notes?.some((n) => changedNotes.has(this.doc.get(n.block).note!)))) return false;
      // Inside such columns the lines of this page follow from those of the pages before it.
      const R = inUneven(at);
      if (R && start.line > 0) return false;
      // Beside floats too.
      if (!around && start.line > 0 && !this.doc.blocks[at].cell && this.cuts.has(start.block)) return false;
      if (start.notes?.some((n) => changedNotes.has(this.doc.get(n.block).note!))) return false;
      // The rest of a note that shares lines: they are as what was before it on its page.
      if (!around && start.notes?.some((n) => n.line > 0 && this.cuts.has(n.block))) return false;
      const ks = startsAt(start), chars = around ? this.charsAt(start) : undefined;
      // Where sides matter, only a page on the same side; where they do not, the page itself, not a blank before it.
      const opens = this.opensName(at, start.line);
      const k = ks?.find((kk) => !old[kk].shaped && old[kk].chars === chars && (!!old[kk].blank || !!old[kk].opens === opens) && (sides ? kk % 2 === index % 2 : !old[kk].blank));
      if (k === undefined) return false;
      reusedFrom = k;
      // The column before may have tried the page's first paragraphs, and broken them to its own width.
      if (R) for (let i = at; i < R.end; i++) { const id = this.doc.blocks[i].id, c = cutsWere.get(id); if (c !== this.cuts.get(id)) { if (c) this.cuts.set(id, c); else this.cuts.delete(id); } }
      // Around the text: what stands on the pages that stay is cut as it was; what goes on into them, from there on.
      if (around) {
        const from = new Map([start, ...(start.notes ?? [])].map((x) => [x.block, x.line]));
        this.doc.blocks.forEach((b, i) => {
          const line = from.get(b.id), was = cutsWere.get(b.id), now = this.cuts.get(b.id);
          if (was === now || (line === undefined && (b.note === undefined ? i : this.callerOf(i)) < at)) return;
          if (!line) { if (was) this.cuts.set(b.id, was); else this.cuts.delete(b.id); return; }
          const since = was?.filter((c) => c.line <= line).pop();
          this.cuts.set(b.id, [...(now ?? []).filter((c) => c.line < line), ...(since ? [{ ...since, line }] : []), ...(was ?? []).filter((c) => c.line > line)]);
        });
      }
      return true;
    }, this.doc.blocks.length, carried, p, waited);
    if (this.page.balanceOf && reusedFrom !== null) for (const page of old.slice(reusedFrom)) { const e = this.easedFor.get(page); if (e) this.ease(e, page); }
    this.pages = [...old.slice(0, p), ...fresh, ...(reusedFrom !== null ? old.slice(reusedFrom) : [])];
    return { fromPage: p, toPage: p + fresh.length, pagesLaidOut: fresh.length, reusedFrom, ms: performance.now() - t0 };
  }

  /**
   * The user is at rest, and always before printing or saving: every block
   * broken while typing breaks again as a whole paragraph, and pages are laid out from
   * there. Null when none was.
   */
  settle(): ReturnType<Layout['update']> | null {
    const ids: number[] = [];
    for (const [id, e] of this.broken) if (e.typing) { ids.push(id); this.broken.delete(id); }
    const live = ids.filter((id) => this.doc.has(id));
    return live.length ? this.update({ changed: live, removed: [] }) : null;
  }

  /** Blocks broken while typing, not yet settled. */
  get unsettled(): number {
    let n = 0;
    for (const e of this.broken.values()) if (e.typing) n++;
    return n;
  }

  // Checkpoints: where every page starts, so that a file opened again
  // shows its pages without breaking every paragraph first. They hold for one content, one
  // page setup and one set of fonts: the key says which, and restore refuses another.

  private formatKeys = new WeakMap<object, string>();

  /** A hash of everything the pages depend on: the blocks (text, direction, runs, format), the page sizes, the fonts. */
  layoutKey(): string {
    let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
    const add = (t: string) => {
      for (let i = 0; i < t.length; i++) {
        const c = t.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 0x01000193);
        h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 15);
      }
      h1 = Math.imul(h1 ^ 0xff, 0x01000193);
    };
    const fmt = (f: object | undefined) => {
      if (!f) return '';
      let k = this.formatKeys.get(f);
      if (k === undefined) { k = JSON.stringify(f); this.formatKeys.set(f, k); }
      return k;
    };
    const pg = this.page;
    add(`v${CHECKPOINT_VERSION}|${this.breaking}|${pg.width}|${pg.height}|${pg.firstRight ?? true}${cleanNumbers(this.doc) ? '|clean' : ''}${pg.balanceOf ? `|facing${[...new Set(this.doc.blocks.map((b) => b.format?.pageName))].map((n) => [true, false].map((r) => +pg.balanceOf!(false, r, n)).join('')).join()}` : ''}`);
    const names = new Set<string | undefined>([undefined]);
    for (const b of this.doc.blocks) names.add(b.format?.pageName);
    if (pg.widthOf) for (const n of names) add(`${n}|${pg.widthOf(n)}`);
    if (pg.heightOf) for (const n of names) for (const first of [true, false]) for (const right of [true, false]) add(`${n}|${first}|${right}|${pg.heightOf(first, right, n)}|${pg.heightOf(first, right, n, true)}${this.blankOf(pg, first, right, n)}${pg.notesOf ? JSON.stringify([pg.notesOf(first, right, n), pg.notesOf(first, right, n, true)]) + [pg.notesOf(first, right, n), pg.notesOf(first, right, n, true)].map((x) => (x?.content ? pg.noteHead?.(this, x, pg.widthOf?.(n) ?? pg.width)?.height : '')).join('') : ''}`);
    add(this.resolver?.fonts.fingerprint() ?? 'preset');
    for (const b of this.doc.blocks) {
      add(`${b.type}|${b.dir}|${b.note ?? ''}|${b.text}`);
      add(fmt(b.format));
      if (b.runs) for (let k = 0; k < b.runs.length; k++) {
        const run = b.runs[k];
        while (k + 1 < b.runs.length && sameLook(b.runs[k], b.runs[k + 1])) k++;
        const im = run.image;
        add(`${run.start}|${b.runs[k].end}|${run.style.key}|${run.note ?? ''}|${run.ref?.target ?? ''}${im ? `|${JSON.stringify({ ...im, src: im.src.length, attrs: 0 })}` : ''}`);
      }
      for (const r of (b.runs?.some((x) => x.style.wrap) && readingsIn(b)) || []) add(`rt|${r.start}|${r.end}|${r.text}`);
      // The columns it is in.
      if (b.multicol) add(`cols|${JSON.stringify(b.multicol)}`);
      if (b.caption) add(`caption|${b.caption.side}`);
      // The cell a block is in, and its table.
      for (let c = b.cell; c; c = c.table.parent) {
        const t = c.table;
        add(`cell|${t.id}|${t.dir}|${t.placeDir}|${t.spacing}|${t.insetLeft}|${t.insetRight}|${t.rows}|${t.cols}|${t.marginBefore}|${t.marginAfter}|${t.above ?? ''}|${t.breakBefore ?? ''}|${t.headRows}|${t.place ? JSON.stringify([t.place, t.rotate]) : ''}${t.clip ? 'clip' : ''}${t.flow ?? ''}|${t.float ? `${t.float}${t.shapeTop ?? 0}${t.openTop ? 'top' : ''}${t.both || t.shapeSides ? JSON.stringify([t.both, t.shapeSides]) : ''}${JSON.stringify(t.floatMargin ?? 0)}|` : ''}${c.row}|${c.col}|${c.rowSpan}|${c.colSpan}|${c.paddingTop}|${c.paddingBottom}|${c.paddingLeft}|${c.paddingRight}|${c.align}${c.turn ?? ''}`);
        if (t.turn) add(`turn|${t.turn}`);
        if (t.fit) add(`fit|${t.fit}`);
        if (t.rowCut) add(`cut|${t.rowCut}`);
        if (t.whole) add('whole');
        if (t.fixed || t.autoLeft || t.autoRight || t.rowMin) add(`fixed|${JSON.stringify(t.fixed ?? 0)}|${t.autoLeft ?? ''}|${t.autoRight ?? ''}|${t.rowMin ?? ''}`);
      }
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

  /** Where every page starts, as bytes: what a saved file keeps. */
  checkpoints(): Uint8Array {
    const out: number[] = [...CHECKPOINT_MAGIC, CHECKPOINT_VERSION];
    const varint = (n: number) => { while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); } out.push(n); };
    for (const c of this.layoutKey()) out.push(c.charCodeAt(0));
    varint(this.doc.blocks.length);
    varint(this.pages.length);
    for (const p of this.pages) {
      varint(this.doc.indexOf(p.start.block));
      varint(p.start.line);
      const notes = p.start.notes ?? [];
      varint((notes.length << 1) | (p.blank ? 1 : 0));
      for (const n of notes) { varint(this.doc.indexOf(n.block)); varint(n.line); }
    }
    // The page references' numbers are a result of the layout too: a file opened again
    // takes them from here, and they are part of what the key was made from.
    const refs: { i: number; k: number; text: string }[] = [];
    this.doc.blocks.forEach((b, i) => b.runs?.forEach((r, k) => { if (r.ref || this.counted(b, k)) refs.push({ i, k, text: b.text.slice(r.start, r.end) }); }));
    varint(refs.length);
    const enc = new TextEncoder();
    for (const { i, k, text } of refs) {
      varint(i); varint(k);
      const t = enc.encode(text);
      varint(t.length);
      for (const c of t) out.push(c);
    }
    return Uint8Array.from(out);
  }

  /** A sign the layout itself writes where notes are counted from the start of each page: a call, and the first thing in its note. */
  private counted(b: Block, k: number): boolean {
    const r = this.page.noteRestart && b.runs?.[k];
    return !!r && (b.note === undefined ? r.note !== undefined : !b.text.slice(0, r.start).trim() && !!b.text.slice(r.start, r.end).trim());
  }

  /** What a page with nothing on it has of its own, for a key: nothing, when it is as the others. */
  private blankOf(g: PageGeometry, first: boolean, right: boolean, name?: string): string {
    const of = (x: boolean | 'blank') => JSON.stringify([g.heightOf?.(first, right, name, x), g.notesOf?.(first, right, name, x)]), own = of('blank');
    return own === of(false) ? '' : `|blank${own}`;
  }

  /**
   * Take the pages from checkpoints, if they were made for this very content, page setup
   * and fonts: each page is built only when asked for (`pageAt`). False, and nothing changes,
   * when they were not.
   */
  restore(bytes: Uint8Array): boolean {
    let at = 0;
    const varint = () => { let n = 0, m = 1; for (;;) { const b = bytes[at++]; if (b === undefined) throw new Error('short'); n += (b & 0x7f) * m; if (b < 0x80) return n; m *= 128; } };
    try {
      if (CHECKPOINT_MAGIC.some((c, i) => bytes[i] !== c) || bytes[4] !== CHECKPOINT_VERSION) return false;
      at = 5;
      const key = String.fromCharCode(...bytes.subarray(at, at + 16));
      at += 16;
      if (varint() !== this.doc.blocks.length) return false;
      // A page inside columns of different widths is built after the ones before it.
      if (this.doc.blocks.some((b, i) => this.uneven(i) || b.format?.noteRun === 'inline') || this.hasFloats || this.hasSideways || this.hasAround) return false;
      const n = varint();
      const blocks = this.doc.blocks;
      const pages: Page[] = [];
      for (let k = 0; k < n; k++) {
        const block = blocks[varint()].id, line = varint(), flags = varint();
        const notes: NotePos[] = [];
        for (let j = 0; j < flags >> 1; j++) notes.push({ block: blocks[varint()].id, line: varint() });
        const page: Page = { start: notes.length ? { block, line, notes } : { block, line }, slices: [], lazy: true };
        if (flags & 1) page.blank = true;
        pages.push(page);
      }
      // The references' numbers as they were at the save, then the key.
      const dec = new TextDecoder();
      const refs: { id: number; k: number; text: string }[] = [];
      for (let j = varint(); j > 0; j--) {
        const b = blocks[varint()], k = varint(), len = varint();
        if (!b?.runs?.[k]?.ref && !(b && this.counted(b, k))) return false;
        refs.push({ id: b.id, k, text: dec.decode(bytes.subarray(at, at + len)) });
        at += len;
        if (at > bytes.length) return false;
      }
      const old = refs.map(({ id, k }) => { const b = this.doc.get(id); const r = b.runs![k]; return b.text.slice(r.start, r.end); });
      const put = (texts: string[]) => refs.forEach(({ id, k }, j) => {
        const b = this.doc.get(id), r = b.runs![k];
        if (b.text.slice(r.start, r.end) !== texts[j]) this.doc.setRefText(id, k, texts[j]);
      });
      put(refs.map((x) => x.text));
      if (key !== this.layoutKey()) { put(old); return false; }
      this.indexNotes();
      this.pages = pages;
      this.lazyPages = n;
      return true;
    } catch {
      return false;
    }
  }

  /** Blocks broken into lines so far (a measure of how much a restored layout did). */
  get brokenBlocks(): number { return this.broken.size; }

  /** Pages restored and not built yet. */
  private lazyPages = 0;

  /** Page k, built from its start if it was restored and not built yet. */
  pageAt(k: number): Page {
    const p = this.pages[k];
    if (!p?.lazy) return p;
    if (this.page.balanceOf) {
      // Two pages open together are built together, from where the first of them starts.
      if (this.indexedLength !== this.doc.blocks.length) this.indexNotes();
      const from = k > 0 && !this.opensPair(k) ? k - 1 : k, to = Math.min(this.pages.length, this.opensPair(from) ? from + 2 : from + 1), s = this.pages[from].start;
      const both = this.paginateFrom(this.doc.indexOf(s.block), s.line, (_start, i) => i >= to, this.doc.blocks.length, s.notes ?? [], from);
      both.forEach((page, i) => { if (this.pages[from + i]?.lazy) this.lazyPages--; this.pages[from + i] = page; });
      return this.pages[k];
    }
    if (this.indexedLength !== this.doc.blocks.length) this.indexNotes();
    const s = p.start, i = this.doc.indexOf(s.block);
    const H = this.contentHeight(k, { block: i, line: s.line, blank: p.blank }) + 0.01;
    let built: Page;
    if (p.blank) {
      built = { start: s, slices: [], blank: true };
      const [foot, beside] = this.parted(s.notes ?? []);
      this.placeNotes(built, foot, foot.length, 0, H, this.noteRoom(k, { block: i, line: s.line, blank: true }));
      this.placeAside(built, k, beside, { block: i, line: s.line, blank: true });
    } else {
      const [foot, beside] = this.parted(s.notes ?? []), b = this.buildPage(i, s.line, foot, this.doc.blocks.length, H, { area: this.noteRoom(k, { block: i, line: s.line }) });
      this.stand(built = b.page, k, { block: i, line: s.line }, b.bottom, !b.next || !!this.breakAt(b.next.block) || this.opensName(b.next.block, b.next.line));
      if (this.page.areasOf) { this.placeAside(built, k, beside, { block: i, line: s.line }); built.start = s; }
    }
    this.pages[k] = built;
    this.lazyPages--;
    return built;
  }

  /** Build every page that was restored and not built yet (before an edit, a PDF, a check). */
  buildAll(): Page[] {
    if (this.lazyPages > 0) for (let k = 0; k < this.pages.length; k++) this.pageAt(k);
    return this.pages;
  }

  /** After the text of one block changed. */
  relayout(id: number) {
    return this.update({ changed: [id], removed: [] });
  }

  /** The last page, among the first `limit`, that starts before block index i (or at its first line). */
  private pageAtIndex(i: number, limit: number): number {
    let lo = 0, hi = Math.min(limit, this.pages.length) - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const start = this.pages[mid].start;
      const at = this.doc.indexOf(start.block);
      if (at < i || (at === i && start.line === 0)) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }
}
