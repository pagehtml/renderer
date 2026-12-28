// The page's margins: which kind a
// page is (first, left, right), the content box that kind gives, and the margin boxes on
// it: their text (named strings and page counters, known only once the pages are), measured
// with the same shaper as the lines, and where it sits on the page.
import { type NoteArea, type NoteContent, noteLine, formatCounter, type Prefix, pageKind, pageSize, type CounterStyle, type MarginBox, type MarginBoxName, type PageKind, type StringSet } from '../../document/src/page';
import { cleanNumbers } from '../../document/src/serialize';
import { countedAt, targetText } from '../../document/src/fields';
import { Doc, type Block, type InlineStyle } from '../../document/src/model';
import { saidOf } from '../../document/src/image';
import { type PageSetup } from '../../document/src/html';
import { Geometry } from './geometry';
import { anchorsOf, pageOfTarget } from './refs';
import { rootTable, type PageBox } from './table';
import { extents, Layout, type NoteHead, type Page, type PageGeometry, type Paper } from './layout';
import { breakParagraph } from './linebreak';
import type { TextStyle } from './shape';

/** A line of a margin box's text, placed on the page: px from the page's top-left corner. */
export interface PlacedBox {
  /** 'line-number': the number of a line of the text, beside it. */
  name: MarginBoxName | 'line-number' | 'footnote';
  /** The line's place in the box, from 0: text wider than the page area wraps, as in CSS. */
  line: number;
  text: string;
  style: InlineStyle;
  dir: 'rtl' | 'ltr';
  /** The left edge of the text, and its width as measured. */
  x: number;
  width: number;
  /** The top of the text's line box, its height, and the baseline from that top. */
  top: number;
  height: number;
  baseline: number;
  /** It goes with the text of a page written on its side: turned with it. */
  turn?: PageTurn;
}

/** A turn of what is drawn straight about a point, px from the page's corner. */
export interface PageTurn { deg: 90 | 270; x: number; y: number }
/** Where a point goes in it. */
export function turnedPoint(t: PageTurn | undefined, x: number, y: number): { x: number; y: number } {
  if (!t) return { x, y };
  const s = t.deg === 90 ? 1 : -1;
  return { x: t.x - s * (y - t.y), y: t.y + s * (x - t.x) };
}

/**
 * A running element on a page: its blocks laid out as a page of their own, with the page's
 * number in them, and where its corner stands, px from the page's.
 */
export interface PlacedElement { name: string; box: MarginBoxName | 'footnote'; layout: Layout; geo: Geometry; x: number; y: number; width: number; height: number; /** As a box's. */ turn?: PageTurn }

/** Higher than any head. */
const TALL = 1e6;

const m0 = (v: number | null) => v ?? 0;

/** The margins of a kind of page, in px (0 where the document says nothing). */
export function marginsOf(kind: PageKind): { top: number; right: number; bottom: number; left: number } {
  return { top: m0(kind.margin.top), right: m0(kind.margin.right), bottom: m0(kind.margin.bottom), left: m0(kind.margin.left) };
}

/** The size of the text's own box on a kind of page, as it is laid out: of one on its side, as wide as the text is high. */
function roomOf(k: PageKind, { width, height }: { width: number; height: number }): { width: number; height: number } {
  const m = marginsOf(k), w = width - m.left - m.right, h = height - m.top - m.bottom;
  return k.turn ? { width: h, height: w } : { width: w, height: h };
}
/** The paper around that box, from its corner. */
function paperBox(k: PageKind, size: { width: number; height: number }): Paper {
  const m = marginsOf(k), { width: W, height: H } = size;
  const page = k.turn === 90 ? { x: -m.top, y: -m.right, width: H, height: W } : k.turn ? { x: -m.bottom, y: -m.left, width: H, height: W } : { x: -m.left, y: -m.top, width: W, height: H };
  return { page, margin: { x: 0, y: 0, ...roomOf(k, size) } };
}

/**
 * The content boxes a page setup gives, for Layout. All pages of one name have one column
 * width (the format asks it): of the document's own the first page's; the height is each kind's own.
 */
export function pageGeometry(setup: PageSetup): PageGeometry {
  const firstRight = setup.direction !== 'rtl';
  // The lines of a text are as wide on all of its pages: as its common ones are, and not its first alone.
  const widthOf = (name?: string) => roomOf(pageKind(setup, false, firstRight, name !== undefined && setup.named[name] ? name : undefined), pageSize(setup, name)).width;
  const width = widthOf(), other = Object.keys(setup.named).some((n) => Math.abs(widthOf(n) - width) > 0.05);
  const heightOf = (f: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => roomOf(pageKind(setup, f, right, name, opens), pageSize(setup, name)).height;
  return { width, height: heightOf(true, firstRight), heightOf, ...(other ? { widthOf } : {}), ...(ofKinds(setup).some((x) => x.turn) ? { turnedOf: (name?: string) => !!pageKind(setup, false, true, name).turn } : {}), ...(ofKinds(setup).some((x) => x.align) ? { alignOf: (f: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => pageKind(setup, f, right, name, opens).align } : {}), ...(ofKinds(setup).some((x) => x.facing) ? { balanceOf: (f: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => !!pageKind(setup, f, right, name, opens).facing } : {}), ...(ofKinds(setup).some((x) => x.notes) ? { notesOf: (f: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => pageKind(setup, f, right, name, opens).notes, noteHead: (main: Layout, a: NoteArea, width: number) => noteHeadOf(main, setup, a, width) } : {}), ...(ofKinds(setup).some((x) => x.areas) ? { areasOf: (f: boolean, right: boolean, name?: string, opens?: boolean | 'blank') => pageKind(setup, f, right, name, opens).areas, noteHead: (main: Layout, a: NoteArea, width: number) => noteHeadOf(main, setup, a, width) } : {}), ...(setup.direction === 'rtl' ? { rtl: true as const } : {}), ...(ofKinds(setup).some((x) => x.lineNumbers && x.lineNumbers.restart !== 'page') ? { counted: true as const } : {}), paperOf: (f, right, name, opens) => paperBox(pageKind(setup, f, right, name, opens), pageSize(setup, name)), firstRight, ...(setup.noteRestart ? { noteRestart: true } : {}) };
}

/** The words on the line above the notes, in lines of a column this wide. */
function noteWords(main: Layout, { parts, style, dir }: NoteContent, width: number) {
  const text = parts.map((p) => ('text' in p ? p.text : '')).join('').replace(/[ \t\n\r\f]+/g, ' ').trim();
  if (!text || !main.resolver) return undefined;
  const ts = main.resolver.textStyle(style);
  return { text, ts, lines: breakParagraph({ text, style: ts, indent: 0, dir }, main.shaper, width, 'natural') };
}
/** From where to where what is laid out reaches: its lines, and all of the width with a table or a box in it. */
function reach(l: { layout: Layout; geo: Geometry }, width: number): { from: number; to: number } {
  if (l.layout.boxesOf(l.layout.pages[0]).length) return { from: 0, to: width };
  const xs = l.geo.linesOfPage(0).flatMap((p) => p.units.flatMap((u) => [u.x, u.x + u.width]));
  return xs.length ? { from: Math.min(...xs), to: Math.max(...xs) } : { from: 0, to: 0 };
}
/** What stands on the line above the notes: over the middle of what is seen of the line, or at an end of it; with no line, of the column. */
function noteHeadOf(main: Layout, setup: PageSetup, a: NoteArea, width: number): NoteHead | undefined {
  const c = a.content!, name = c.parts.flatMap((p) => ('element' in p ? [p.element] : []))[0];
  let w = 0, height = 0;
  if (name !== undefined) {
    const blocks = setup.running?.[name];
    if (!blocks?.length || !main.resolver) return undefined;
    const laid = laySmall(main, blocks, width), { from, to } = reach(laid, width);
    w = to - from; height = laid.height;
  } else {
    const words = noteWords(main, c, width);
    if (!words) return undefined;
    w = Math.max(...words.lines.map((l) => l.natural)); height = c.lineHeight * words.lines.length;
  }
  const parts = a.line.width > 0 ? noteLine(a, width, setup.direction === 'rtl') : [], from = parts[0]?.x ?? 0, last = parts[parts.length - 1], to = last ? last.x + last.width : width;
  const x = c.align === 'left' ? from : c.align === 'right' ? to - w : (from + to - w) / 2;
  return { height, width: w, x: Math.max(0, Math.min(width - w, x)) };
}

const ofKinds = (setup: PageSetup): PageKind[] => [setup.kinds, ...Object.values(setup.named)].flatMap(({ size: _s, ...k }) => Object.values(k as Record<string, PageKind | undefined>).filter((x): x is PageKind => !!x));

/** What a reference out of the text says of its target: its page, or its text. Undefined: it stays as it is. */
function elsewhere(main: Layout, target: string, text: boolean, style: CounterStyle, prefix?: Prefix): string | undefined {
  if (text) { const at = anchorsOf(main).get(target)?.block; return at === undefined ? undefined : targetText(main.doc, at); }
  const page = pageOfTarget(main, target);
  return page === undefined ? undefined : (prefix ? countedAt(main.doc, [{ block: anchorsOf(main).get(target)!.block, parts: prefix }])[0] : '') + formatCounter(main.pageNumber(page), style, cleanNumbers(main.doc));
}

/** Where in the page's height a margin box holds what is in it: its margin, less its padding. */
function areaOf(box: MarginBox, m: { top: number; bottom: number }, H: number): { top: number; height: number } {
  const head = box.name.startsWith('top'), pad = box.pad ?? { top: 0, bottom: 0 };
  return { top: (head ? 0 : H - m.bottom) + pad.top, height: (head ? m.top : m.bottom) - pad.top - pad.bottom };
}
const at = (box: MarginBox, top: number, height: number, tall: number) => (box.valign === 'top' ? top : box.valign === 'bottom' ? top + height - tall : top + (height - tall) / 2);

/** Blocks laid out by themselves in this width, all on one page as tall as they are. */
export function laySmall(main: Layout, blocks: Omit<Block, 'id' | 'version'>[], width: number, fill?: (doc: Doc) => void, place?: (height: number) => Paper): { layout: Layout; geo: Geometry; height: number } {
  const doc = new Doc(blocks.map((b) => ({ ...b, runs: b.runs?.map((r) => ({ ...r })), anchors: undefined })) as Block[]);
  fill?.(doc);
  let height = 0;
  const layout = new Layout(doc, main.styleOf, { width, height: TALL, ...(place ? { paperOf: () => place(height) } : {}) }, main.shaper, main.breaking, main.resolver);
  layout.paginate();
  height = tallOf(layout);
  return { layout, geo: new Geometry(layout), height };
}
/** How far down what is on the first page reaches. */
export function tallOf(layout: Layout): number {
  const { doc, pages: [page] } = layout;
  let height = 0;
  for (const c of layout.boxesOf(page)) height = Math.max(height, c.y + c.height);
  for (const f of layout.floatsOf(page)) height = Math.max(height, f.y + f.box.height);
  for (const s of page.slices) { const i = doc.indexOf(s.block); height = Math.max(height, s.y + layout.span(i, s.from, s.to) + (doc.blocks[i].cell ? 0 : layout.style(i).marginAfter)); }
  return height;
}

export class RunningHeads {
  /** Assignments of named strings, by name: block indices in order, with what they set. */
  private sets: Map<string, { i: number; set: StringSet }[]> | null = null;
  private forPages: Page[] | null = null;
  /** What the counters of the document say where a string is set. */
  private chapters: Map<string, string> | null = null;

  /** `setup`: another one is the page from then on; the layout takes its own (Layout.setPage). */
  constructor(readonly layout: Layout, public setup: PageSetup) {}

  /** The kind of page k. */
  kind(k: number): PageKind {
    return pageKind(this.setup, k === 0, this.layout.isRight(k), this.layout.pageName(k), this.layout.sort(k));
  }

  /** The size of page k. */
  size(k: number): { width: number; height: number } { return pageSize(this.setup, this.layout.pageName(k)); }
  /** All pages have the document's size. */
  get oneSize(): boolean { return !Object.values(this.setup.named).some((n) => n.size); }

  /** Where the content box of page k sits as it is laid out: its left edge and top, px from the page's corner. It is drawn there, and turned whole by `turn`. */
  contentOrigin(k: number): { left: number; top: number } {
    const kind = this.kind(k), m = marginsOf(kind), t = this.turn(k);
    if (!t) return { left: m.left, top: m.top };
    const { width, height } = roomOf(kind, this.size(k));
    return { left: t.x - width / 2, top: t.y - height / 2 };
  }
  /** The turn of the text of a page written on its side: about the middle of its box. */
  turn(k: number): PageTurn | undefined {
    const kind = this.kind(k), m = marginsOf(kind), { width: W, height: H } = this.size(k);
    return kind.turn && { deg: kind.turn, x: (m.left + W - m.right) / 2, y: (m.top + H - m.bottom) / 2 };
  }
  /** Where a point of the text of page k is on the page. */
  onPage(k: number, x: number, y: number): { x: number; y: number } { const o = this.contentOrigin(k); return turnedPoint(this.turn(k), o.left + x, o.top + y); }

  private index() {
    if (this.sets && this.forPages === this.layout.pages) return this.sets;
    const sets = new Map<string, { i: number; set: StringSet }[]>();
    const blocks = this.layout.doc.blocks;
    for (let i = 0; i < blocks.length; i++) {
      for (const set of blocks[i].format?.stringSet ?? []) (sets.get(set.name) ?? sets.set(set.name, []).get(set.name)!).push({ i, set });
    }
    this.sets = sets;
    this.chapters = null;
    this.forPages = this.layout.pages;
    return sets;
  }

  private value(a: { i: number; set: StringSet }): string {
    // The text of the block, without the signs of its notes.
    const b = this.layout.doc.blocks[a.i], words = b.runs?.some((r) => r.note !== undefined) ? targetText(this.layout.doc, b.id) : saidOf(b).replace(/[\n\t]/g, ' ');
    if (a.set.parts.some((p) => 'count' in p)) {
      // Counters: as they are once the element was counted, all of them at one pass over the document.
      const key = (i: number, p: { count: string; style: CounterStyle }) => `${i}|${p.count}|${p.style}`;
      if (!this.chapters) {
        const all = [...this.sets!.values()].flat().flatMap((x) => x.set.parts.flatMap((p) => ('count' in p ? [{ key: key(x.i, p), block: this.layout.doc.blocks[x.i].id, parts: [p] }] : [])));
        this.chapters = new Map(countedAt(this.layout.doc, all).map((t, i) => [all[i].key, t]));
      }
      return a.set.parts.map((p) => ('text' in p ? p.text : 'content' in p ? words : 'count' in p ? this.chapters!.get(key(a.i, p)) ?? '' : '')).join('');
    }
    return a.set.parts.map((p) => ('text' in p ? p.text : 'content' in p ? words : '')).join('');
  }

  /** `string(name, which)` on page k (GCPM 3, §1.2). */
  string(k: number, name: string, which: 'first' | 'start' | 'last' | 'first-except'): string {
    const list = this.index().get(name) ?? [];
    const page = this.layout.pageAt(k);
    const doc = this.layout.doc;
    const s = doc.indexOf(page.start.block), line = page.start.line;
    // The entry value: the last assignment before the page.
    let lo = 0, hi = list.length - 1, entry = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].i < s || (list[mid].i === s && line > 0)) { entry = mid; lo = mid + 1; } else hi = mid - 1;
    }
    // The assignments on the page: of the blocks whose first line is on it.
    const on: { i: number; set: StringSet }[] = [];
    const last = page.slices.length ? doc.indexOf(page.slices[page.slices.length - 1].block) : -1;
    for (let j = entry + 1; j < list.length && list[j].i <= last; j++) {
      const sl = page.slices.find((x) => x.block === doc.blocks[list[j].i].id && !x.repeat);
      if (sl && sl.from === 0) on.push(list[j]);
    }
    const entryValue = entry >= 0 ? this.value(list[entry]) : '';
    switch (which) {
      case 'first': return on.length ? this.value(on[0]) : entryValue;
      case 'last': return on.length ? this.value(on[on.length - 1]) : entryValue;
      case 'first-except': return on.length ? '' : entryValue;
      case 'start': {
        const first = page.slices[0];
        return on.length && first && first.from === 0 && doc.indexOf(first.block) === on[0].i ? this.value(on[0]) : entryValue;
      }
    }
  }

  private laid = new Map<string, { layout: Layout; geo: Geometry; height: number }>();
  private laidFor: PageSetup | null = null;

  /** The blocks of a running element as they are on page k, laid out in this width. */
  private lay(k: number, name: string, width: number, place: (height: number) => Paper): { layout: Layout; geo: Geometry; height: number } | undefined {
    const blocks = this.setup.running?.[name], main = this.layout;
    if (!blocks?.length || !main.resolver) return undefined;
    if (this.laidFor !== this.setup) { this.laid.clear(); this.laidFor = this.setup; }
    const said: { b: number; run: number; text: string }[] = [];
    blocks.forEach((b, i) => b.runs?.forEach((r, run) => {
      if (!r.ref) return;
      const { what, style, target } = r.ref;
      const text = what === 'here' ? formatCounter(main.pageNumber(k), style, this.setup.cleanNumbers) : what === 'all' ? formatCounter(main.pages.length, style, this.setup.cleanNumbers) : what === 'string' ? this.string(k, target, r.ref.which) : elsewhere(main, target, what === 'text', style, what === undefined ? r.ref.prefix : undefined);
      if (text !== undefined) said.push({ b: i, run, text });
    }));
    // One with something on the page stands on another place of another kind of page.
    const on = blocks.some((b) => b.runs?.some((r) => r.image?.place) || (b.cell && rootTable(b.cell).place)), sheet = on ? JSON.stringify(place(0)) : '';
    const key = `${name}|${width}|${main.breaking}|${sheet}|${said.map((s) => s.text).join('|')}`;
    let hit = this.laid.get(key);
    if (hit) return hit;
    hit = laySmall(main, blocks, width, (doc) => { for (const s of said) doc.setRefText(doc.blocks[s.b].id, s.run, s.text); }, on ? place : undefined);
    // A book has a head for each of its pages; only those near the reader are asked for again.
    if (this.laid.size > 200) this.laid.delete(this.laid.keys().next().value!);
    this.laid.set(key, hit);
    return hit;
  }

  /** The line around page k, a box from the page's corner. A side with no line goes as far as is said of it, or to the text. */
  frame(k: number): PageBox | undefined {
    const { border, margin } = this.kind(k), { width: W, height: H } = this.size(k);
    if (!border) return undefined;
    const d = (side: 'top' | 'right' | 'bottom' | 'left') => border[side]?.at ?? margin[side] ?? 0, line = (side: 'top' | 'right' | 'bottom' | 'left') => (border[side]?.line ? { [side]: border[side]!.line } : {});
    return { x: d('left'), y: d('top'), width: W - d('left') - d('right'), height: H - d('top') - d('bottom'), border: { ...line('top'), ...line('right'), ...line('bottom'), ...line('left') } };
  }

  /** The color of page k's paper, where the file says one. */
  paper(k: number): string | undefined { return this.kind(k).background; }

  /** Where a running element this tall stands in a box of page k, px from the page's corner, and the margin it is in. */
  headAt(k: number, name: MarginBoxName, tall: number): { x: number; y: number; width: number; top: number; height: number } {
    const kind = this.kind(k), m = marginsOf(kind), { width: W, height: H } = this.size(k), box = kind.boxes.find((b) => b.name === name), head = name.startsWith('top');
    const a = box ? areaOf(box, m, H) : { top: head ? 0 : H - m.bottom, height: head ? m.top : m.bottom };
    return { x: m.left, y: box ? at(box, a.top, a.height, tall) : a.top + (a.height - tall) / 2, width: W - m.left - m.right, top: head ? 0 : H - m.bottom, height: head ? m.top : m.bottom };
  }

  /** The running elements in the margin boxes of page k. */
  elements(k: number): PlacedElement[] {
    const kind = this.kind(k), out: PlacedElement[] = [];
    for (const box of kind.boxes) {
      const part = box.parts[0];
      if (!part || !('element' in part)) continue;
      const m = marginsOf(kind), { width: W, height: H } = this.size(k), width = W - m.left - m.right;
      const { top, height } = areaOf(box, m, H);
      const laid = this.lay(k, part.element, width, (tall) => { const y = at(box, top, height, tall); return { page: { x: -m.left, y: -y, width: W, height: H }, margin: { x: 0, y: m.top - y, width, height: H - m.top - m.bottom } }; });
      if (!laid) continue;
      out.push({ name: part.element, box: box.name, layout: laid.layout, geo: laid.geo, x: m.left, y: at(box, top, height, laid.height), width, height: laid.height });
    }
    for (const on of this.onNotes(k)) {
      const name = on.c.parts.flatMap((p) => ('element' in p ? [p.element] : []))[0];
      if (name === undefined) continue;
      const o = this.contentOrigin(k), turn = this.turn(k), down = on.y - o.top, box = paperBox(kind, this.size(k));
      const laid = this.lay(k, name, on.width, () => ({ page: { ...box.page, y: box.page.y - down }, margin: { ...box.margin, y: -down } }));
      if (laid) out.push({ ...(turn ? { turn } : {}), name, box: 'footnote', layout: laid.layout, geo: laid.geo, x: o.left + on.x + on.head.x - reach(laid, on.width).from, y: on.y, width: on.width, height: laid.height });
    }
    return out;
  }

  /** What stands on the line above the notes of page k, with the top of it from the page's corner. */
  private onNotes(k: number): { c: NoteContent; head: NoteHead; width: number; x: number; y: number }[] {
    const kind = this.kind(k), { areas } = kind;
    if (areas) {
      if (!Object.values(areas.of).some((a) => a.content)) return [];
      const page = this.layout.pageAt(k), top = this.contentOrigin(k).top;
      return page.turn ? [] : (page.noteParts ?? []).flatMap((p) => { const a = areas.of[p.name], head = a.content && noteHeadOf(this.layout, this.setup, a, p.width); return head ? [{ c: a.content!, head, width: p.width, x: p.x, y: top + p.rule }] : []; });
    }
    const c = kind.notes?.content, page = c && this.layout.pageAt(k);
    if (!c || page?.turn || page?.noteRule === undefined || !page.notes?.length) return [];
    const width = this.layout.contentWidth(k), head = noteHeadOf(this.layout, this.setup, kind.notes!, width);
    return head ? [{ c, head, width, x: 0, y: this.contentOrigin(k).top + page.noteRule }] : [];
  }

  /** Something beside a page says what is on the one after it. */
  get looksAhead(): boolean { return ofKinds(this.setup).some((x) => x.boxes.some((b) => b.parts.some((p) => 'word' in p))); }

  /** The first word of the text of page k, as it is drawn there; nothing of a blank page, or one of notes alone. */
  firstWord(k: number): string {
    const { layout } = this;
    if (k >= layout.pages.length) return '';
    for (const s of layout.pageAt(k).slices) {
      if (s.repeat) continue;
      const i = layout.doc.indexOf(s.block), b = layout.doc.blocks[i], lines = layout.lines(i);
      let text = '';
      for (let at = lines[s.from].start; at < lines[s.to - 1].end; at++) {
        const ch = b.text[at], run = b.runs?.find((r) => at >= r.start && at < r.end);
        // The sign of a note, or a picture, is no part of a word.
        if (run?.note !== undefined || run?.image || ch === '\u00ad' || ch === '\ufffc') continue;
        if (!/\s/.test(ch)) { text += ch; continue; }
        if (/[\p{L}\p{N}]/u.test(text)) break;
        text = '';
      }
      // Without the punctuation around it; a geresh belongs to the word.
      const word = text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}\p{M}'’׳]+$/gu, '');
      if (word) return word;
    }
    return '';
  }

  /** The text of a margin box on page k. */
  text(k: number, box: MarginBox): string {
    const t = box.parts.map((p) => {
      if ('text' in p) return p.text;
      if ('counter' in p) return formatCounter(p.counter === 'page' ? this.layout.pageNumber(k) : this.layout.pages.length, p.style, this.setup.cleanNumbers);
      if ('string' in p) return this.string(k, p.string, p.which);
      if ('word' in p) return this.firstWord(k + 1);
      return '';
    }).join('');
    // white-space: normal, as in the box.
    return t.replace(/[ \t\n\r\f]+/g, ' ').trim();
  }

  /** The lines of the margin boxes of page k that have text, placed. */
  boxes(k: number): PlacedBox[] {
    const resolver = this.layout.resolver;
    if (!resolver) return [];
    const kind = this.kind(k);
    const m = marginsOf(kind);
    const { width: W, height: H } = this.size(k);
    const out: PlacedBox[] = [];
    for (const box of kind.boxes) {
      const text = this.text(k, box);
      if (!text) continue;
      const ts: TextStyle = resolver.textStyle(box.style);
      const cw = W - m.left - m.right;
      const lines = breakParagraph({ text, style: ts, indent: 0, dir: box.dir }, this.layout.shaper, cw, 'natural');
      // The box fills its margin from the edge of the page area; the text sits in it by
      // text-align and vertical-align (CSS Paged Media 3, §5.3).
      const area = areaOf(box, m, H);
      const e = extents(ts);
      const lh = box.lineHeight;
      const baseline = (lh - e.asc - e.desc) / 2 + e.asc;
      const total = lh * lines.length;
      const y = at(box, area.top, area.height, total);
      lines.forEach((ln, j) => {
        const width = ln.natural;
        const x = box.align === 'left' ? m.left : box.align === 'right' ? W - m.right - width : m.left + (cw - width) / 2;
        out.push({ name: box.name, line: j, text: text.slice(ln.start, ln.end), style: box.style, dir: box.dir, x, width, top: y + j * lh, height: lh, baseline });
      });
    }
    const o = this.contentOrigin(k), turn = this.turn(k);
    for (const on of this.onNotes(k)) {
      const words = noteWords(this.layout, on.c, on.width);
      if (!words) continue;
      const e = extents(words.ts), lh = on.c.lineHeight, baseline = (lh - e.asc - e.desc) / 2 + e.asc;
      words.lines.forEach((ln, line) => out.push({ ...(turn ? { turn } : {}), name: 'footnote', line, text: words.text.slice(ln.start, ln.end), style: on.c.style, dir: on.c.dir, x: o.left + on.x + on.head.x + (on.c.align === 'left' ? 0 : (on.head.width - ln.natural) / (on.c.align === 'right' ? 1 : 2)), width: ln.natural, top: on.y + line * lh, height: lh, baseline }));
    }
    return kind.lineNumbers ? [...out, ...this.lineNumbers(k)] : out;
  }

  private counts = new WeakMap<Page, number>();
  /** The lines of a page that are counted: of the text itself, out of tables, notes and boxes, unless the paragraph says no. */
  private counted(page: Page): { i: number; l: number; y: number; dx?: number }[] {
    const { doc } = this.layout, out: { i: number; l: number; y: number; dx?: number }[] = [];
    if (page.turn) return out;
    for (const s of page.slices) {
      const i = doc.indexOf(s.block);
      if (s.repeat || doc.blocks[i].cell || doc.blocks[i].note !== undefined || this.layout.style(i).uncounted) continue;
      const hs = this.layout.heights(i);
      let y = s.y;
      for (let l = s.from; l < s.to; l++) { if (!this.layout.inRow(i, l)) out.push({ i, l, y, dx: s.dx }); y += hs[l]; }
    }
    return out;
  }

  /** The numbers beside the lines of page k, in the font of `body`. */
  lineNumbers(k: number): PlacedBox[] {
    const kind = this.kind(k), of = kind.lineNumbers, look = this.setup.body, { layout } = this, resolver = layout.resolver;
    if (!of || !look || !resolver) return [];
    let n = of.from;
    if (of.restart !== 'page') for (let j = k - 1; j >= 0 && (of.restart === 'document' || layout.pageName(j) === layout.pageName(k)); j--) {
      if (!this.kind(j).lineNumbers) continue;
      const page = layout.pageAt(j);
      let c = this.counts.get(page);
      if (c === undefined) this.counts.set(page, (c = this.counted(page).length));
      n += c;
    }
    const o = this.contentOrigin(k), turn = this.turn(k), ts = resolver.textStyle(look), e = extents(ts), lh = look.lineHeight, baseline = (lh - e.asc - e.desc) / 2 + e.asc, rtl = this.setup.direction === 'rtl', out: PlacedBox[] = [];
    for (const { i, l, y, dx } of this.counted(layout.pageAt(k))) {
      const no = n++;
      if (no % of.every) continue;
      const text = String(no), width = layout.shaper.width(text, ts), span = layout.columnSpan(i, dx), box = layout.lineBoxOf(i, l), gap = of.gap ?? (layout.doc.blocks[i].multicol ? 12 : 24);
      out.push({ ...(turn ? { turn } : {}), name: 'line-number', line: l, text, style: look, dir: this.setup.direction, x: o.left + (rtl ? span.x + span.width + gap : span.x - gap - width), width, top: o.top + y + box.top + box.baseline - baseline, height: lh, baseline });
    }
    return out;
  }
}
