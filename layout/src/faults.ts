// Is the pagination whole? Every line of every block on exactly one page, nothing of the text
// off its place or off the sheet, and a font for every character. The engine is meant to keep
// this; whoever makes a book of the pages can still ask, before it says they are done. Data
// only: the words for a person are the app's.
import { Geometry, markerAt, type PlacedLine } from './geometry';
import { HYPHEN, styleAt } from './linebreak';
import { isIgnorable, isMark, type FontStack } from './fonts';
import type { Layout } from './layout';
import { turnedPoint, type RunningHeads } from './running';
import { rootTable } from './table';

/** Pages are counted from 0, from the start of the file (`layout.pageNumber(k)`: the number printed), each once, in order. */
export interface Faults {
  /** Lines on no page, and the blocks they are of (ids). */
  lost: { lines: number; blocks: number[] };
  /** Lines that stand again: one for each time past the first. `pages`: where they stand again. A table's head on the pages the table goes on to is no fault. */
  twice: { lines: number; pages: number[] };
  /** Lines with something past the left or the right side of the sheet. `table`: all of them are in tables. */
  beside: { lines: number; pages: number[]; table: boolean };
  /** Lines past the foot of the text's place, or over the notes; and those past the head or the foot of the sheet. */
  below: { lines: number; pages: number[] };
  /** Characters no font of their text has, and which they are: of the text, and of what the pages add to it (heads, numbers of pages and lists, the hyphen of a break). */
  noFont: { count: number; characters: number[]; pages: number[] };
}

/** No fault that loses text or cuts it. A character with no font is told, and is apart. */
export const isWhole = (f: Faults): boolean => !(f.lost.lines || f.twice.lines || f.beside.lines || f.below.lines);

/** Less than this is a rounding, px. */
const SLACK = 0.5, SIDE = 1;

export function faultsOf(layout: Layout, heads: RunningHeads, geo: Geometry = new Geometry(layout)): Faults {
  const { doc } = layout, seen = doc.blocks.map((_b, i) => new Uint8Array(layout.lines(i).length));
  const out: Faults = { lost: { lines: 0, blocks: [] }, twice: { lines: 0, pages: [] }, beside: { lines: 0, pages: [], table: true }, below: { lines: 0, pages: [] }, noFont: { count: 0, characters: [], pages: [] } };
  const letters = new Set<number>(), unknown = finder(layout), small = new WeakMap<Layout, (line: PlacedLine) => number[]>();
  for (let k = 0; k < layout.pages.length; k++) {
    const p = layout.pageAt(k), { left, top } = heads.contentOrigin(k), { width, height } = heads.size(k), turn = heads.turn(k);
    const on = (f: { pages: number[] }) => { if (f.pages[f.pages.length - 1] !== k) f.pages.push(k); };
    const room = p.turn?.height ?? layout.contentHeight(k), foot = Math.min(room, p.noteRule ?? Infinity);
    const placed = geo.linesOfPage(k);
    const lack = (found: number[]) => { for (const c of found) { letters.add(c); out.noFont.count++; on(out.noFont); } };
    for (const b of heads.boxes(k)) lack(unknown.of(layout.resolver!.textStyle(b.style).stack, b.text));
    for (const e of heads.elements(k)) {
      let its = small.get(e.layout);
      if (!its) small.set(e.layout, (its = finder(e.layout)));
      for (const l of e.geo.linesOfPage(0)) lack(its(l));
    }
    let n = 0;
    // As linesOfPage has them: the text, the notes, then what is put on the page.
    const parts = [...p.slices.map((s) => ({ s, foot })), ...(p.notes ?? []).map((s) => ({ s, foot: room })), ...layout.overlaysOf(k).flatMap((o) => o.slices.map((s) => ({ s, foot: Infinity })))];
    for (const { s, foot } of parts) {
      const i = doc.indexOf(s.block), b = doc.blocks[i];
      // The height of a line that need not fit at the foot is not text past it.
      const spare = p.notes?.length || b.cell || b.note !== undefined ? 0 : layout.footSpare(layout.style(i));
      for (let l = s.from; l < s.to; l++) {
        if (!s.repeat && seen[i][l]++) { out.twice.lines++; on(out.twice); }
        const line = placed[n++];
        // What a box of one height cuts is cut on purpose.
        if (!line || line.seen === 0) continue;
        if (!s.repeat) lack(unknown(line));
        const said = doc.blocks[i].text, shown = line.units.filter((u) => !u.space && (/\S/.test(said.slice(u.start, u.end)) || u.end <= u.start));
        if (!shown.length) continue;
        const x0 = Math.min(...shown.map((u) => u.x)), x1 = Math.max(...shown.map((u) => u.x + u.width)), y1 = line.y + (line.seen ?? line.height);
        const at = [[x0, line.y], [x1, line.y], [x0, y1], [x1, y1]].map(([x, y]) => { const q = turned(line, x, y); return turnedPoint(turn, left + q.x, top + q.y); });
        const xs = at.map((q) => q.x), ys = at.map((q) => q.y);
        if (Math.min(...xs) < -SIDE || Math.max(...xs) > width + SIDE) {
          out.beside.lines++;
          on(out.beside);
          const cell = doc.blocks[i].cell;
          if (!cell || rootTable(cell).frame) out.beside.table = false;
        }
        // A line higher than its page has nowhere better to be, and is cut all the same.
        if ((!s.turn && y1 > foot + spare + SLACK) || Math.min(...ys) < -SIDE || Math.max(...ys) > height + SIDE) { out.below.lines++; on(out.below); }
      }
    }
  }
  seen.forEach((lines, i) => { const n = lines.reduce((a, x) => a + (x ? 0 : 1), 0); if (n) { out.lost.lines += n; out.lost.blocks.push(doc.blocks[i].id); } });
  out.beside.table &&= out.beside.lines > 0;
  out.noFont.characters = [...letters].sort((a, b) => a - b);
  return out;
}

/** A point of a line, after the turn of the cell or the box it stands in. */
function turned({ turn: t }: PlacedLine, x: number, y: number): { x: number; y: number } {
  if (!t) return { x, y };
  const a = (t.deg * Math.PI) / 180, dx = x - t.x, dy = y - t.y;
  return { x: t.x + dx * Math.cos(a) - dy * Math.sin(a), y: t.y + dx * Math.sin(a) + dy * Math.cos(a) };
}

/** Finds the characters of a line no font of their own text has. A run's fonts are asked for once, and each character of them once. */
function finder(layout: Layout): ((line: PlacedLine) => number[]) & { of(stack: FontStack, text: string): number[] } {
  const memo = new Map<FontStack, Map<number, boolean>>();
  const has = (stack: FontStack, cp: number) => {
    let known = memo.get(stack);
    if (!known) memo.set(stack, (known = new Map()));
    let is = known.get(cp);
    if (is === undefined) known.set(cp, (is = cp <= 0x20 || cp === 0xa0 || isIgnorable(cp) || stack.faceOf(cp) >= 0 || (isMark(cp) && stack.faces.some((f) => f.covers.has(cp)))));
    return is;
  };
  let block = -1, stacks: { end: number; stack: FontStack | null }[] = [];
  const of = (stack: FontStack, text: string) => [...text].map((c) => c.codePointAt(0)!).filter((cp) => !has(stack, cp));
  return Object.assign((line: PlacedLine) => {
    const b = layout.shown(layout.doc.indexOf(line.block)), own = layout.style(layout.doc.indexOf(line.block)).text.stack, out: number[] = [];
    // The lines come block by block: its runs, once.
    if (block !== b.id) { block = b.id; stacks = (b.runs ?? []).map((r) => ({ end: r.end, stack: r.image ? null : layout.resolver?.textStyle(r.style).stack ?? own })); }
    let lo = 0, hi = stacks.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (stacks[mid].end <= line.line.start) lo = mid + 1; else hi = mid; }
    for (let i = line.line.start; i < line.line.end;) {
      const cp = b.text.codePointAt(i)!;
      while (lo < stacks.length && stacks[lo].end <= i) lo++;
      const stack = lo < stacks.length ? stacks[lo].stack : own;
      if (stack && !has(stack, cp)) out.push(cp);
      i += cp > 0xffff ? 2 : 1;
    }
    const sign = markerAt(layout, line);
    if (sign) out.push(...of(sign.style.stack, sign.text));
    if (line.hyphen) out.push(...of(styleAt(layout.paragraph(layout.doc.indexOf(line.block), line.dx), Math.max(0, line.line.end - 1)).stack, HYPHEN));
    return out;
  }, { of });
}
