// From a place in the text to a place on the page and back, and caret movement.
// A line is cut into units (a grapheme cluster, or one space), put in visual order by the
// Unicode bidi algorithm (bidi-js), and laid out from the line's start edge. A letter with
// its points and accents is one unit, so the caret never stops between a letter and its
// nikud.
import { extents, shiftOf, type Layout, type Overlay, type Page, type Slice } from './layout';
import { callsOf, gapsOf, inOrder, isEast, levelsOf, type Levels, pieces, roomsOf, spaceAdded, spaceWidth, styleAt, type Line } from './linebreak';
import type { TextStyle } from './shape';
import { hangs, specOf, withKashidas } from './justify';
import { drawnStyle } from '../../document/src/style';
import { LEADER } from '../../document/src/tabs';
import { svgUrl } from '../../document/src/svg';
import { type EmphasisMark } from '../../document/src/letters';
import { type InlineStyle, type CellBorder, type CellPos, type Position, type TablePos } from '../../document/src/model';
import { rootTable } from './table';
import { contextScript } from './shape';

export interface Unit {
  start: number;
  end: number;
  /** Left edge and width in the content box, px. */
  x: number;
  width: number;
  rtl: boolean;
  space: boolean;
  /** Room inside its width, left and right of what is drawn: of a reading wider than its text. */
  room?: [number, number];
}

export interface PlacedLine {
  page: number;
  block: number;
  index: number;
  line: Line;
  /** Top of the line box in the page's content box, px. */
  y: number;
  height: number;
  /** Left edge of the first unit, px. */
  left: number;
  /** Baseline from the line's top, px. */
  baseline: number;
  units: Unit[]; // in visual order, left to right
  /** The hyphen of a word the line parts, which is not in the text (`HYPHEN`). */
  hyphen?: { x: number; width: number };
  /** In columns: how far right of the first column the line's column is; `left` and the units hold it. */
  dx?: number;
  /** The box on the page the line is in. */
  over?: TablePos;
  /** It stands on its side (a cell) or in a turned box: by how many degrees, about which point of the page. */
  turn?: { deg: number; x: number; y: number };
  /** In a box of one height that cuts what goes past it: how much of the line is seen, from its top. Missing: all. */
  seen?: number;
}

/** How the page of a table on its side is turned, as its lines have it. */
const turnOf = ({ deg, x, y }: NonNullable<Page['turn']>): PlacedLine['turn'] => ({ deg, x, y });

/** A point of the page, as it was before a turn. */
export function straight(t: PlacedLine['turn'], x: number, y: number): { x: number; y: number } {
  if (!t) return { x, y };
  const a = (-t.deg * Math.PI) / 180, dx = x - t.x, dy = y - t.y;
  return { x: t.x + dx * Math.cos(a) - dy * Math.sin(a), y: t.y + dx * Math.sin(a) + dy * Math.cos(a) };
}

/**
 * A line of plain text in one paragraph direction (a margin box), cut where words and
 * bidi levels change, in visual order, left to right (UAX #9, rule L2). Each piece is
 * one level, so it is measured and drawn in one direction.
 */
export function visualPieces(text: string, dir: 'rtl' | 'ltr'): { start: number; end: number; rtl: boolean; space: boolean }[] {
  const { levels } = levelsOf(text, dir);
  const out: { start: number; end: number; rtl: boolean; space: boolean; level: number }[] = [];
  for (let i = 0; i < text.length;) {
    const space = text[i] === ' ';
    let j = i + 1;
    while (j < text.length && (text[j] === ' ') === space && levels[j] === levels[i]) j++;
    out.push({ start: i, end: j, rtl: (levels[i] & 1) === 1, space, level: levels[i] });
    i = j;
  }
  return inOrder(out).map(({ start, end, rtl, space }) => ({ start, end, rtl, space }));
}

/** What is a unit of its own between words. */
const SPACES = new Set([' ', '\u00a0', '\t']);

/** Pieces, cut where room stands between letters. */
function apart<T>(all: [number, number, T][], gaps: Map<number, number> | null, rooms: Map<number, [number, number]> | null): [number, number, T][] {
  return !gaps && !rooms ? all : all.flatMap(([a, z, s]) => {
    const out: [number, number, T][] = [];
    for (let i = a, from = a; i < z; i++) if (i === z - 1 || gaps?.has(i) || rooms?.get(i)?.[1] || rooms?.get(i + 1)?.[0]) { out.push([from, i + 1, s]); from = i + 1; }
    return out;
  });
}

export interface PlacedCell { cell: CellPos; x: number; y: number; width: number; height: number }

const cutLine = (pl: PlacedLine, end: number) => { if (pl.y + pl.height > end + 0.5) pl.seen = Math.max(0, end - pl.y); else delete pl.seen; };

/** By the layout, for whoever asks: a page of a PDF has a Geometry of its own, and a paragraph may go over hundreds of pages. */
const levelsBy = new WeakMap<Layout, Map<string, Levels>>();

export class Geometry {
  private levels: Map<string, Levels>;
  private placed = new Map<string, PlacedLine>();

  constructor(readonly layout: Layout) {
    this.levels = levelsBy.get(layout) ?? new Map();
    levelsBy.set(layout, this.levels);
  }

  /** The page is another one: every line may stand somewhere else on it. */
  clear() { this.placed.clear(); }

  private levelsOf(blockId: number): Levels {
    const b = this.layout.doc.get(blockId);
    const key = `${b.id}:${b.version}`;
    let lv = this.levels.get(key);
    if (!lv) {
      if (this.levels.size > 5000) this.levels.clear();
      lv = levelsOf(b.text, b.dir, callsOf(b.runs));
      this.levels.set(key, lv);
    }
    return lv;
  }

  /** Units of one line, laid out as the renderer draws it. */
  placeLine(page: number, blockId: number, index: number, y: number, dx = 0): PlacedLine {
    const doc = this.layout.doc;
    const b = doc.get(blockId);
    const bi = doc.indexOf(blockId), line = this.layout.lines(bi)[index];
    // With y: an edit above moves a line down the page without changing its block.
    const key = `${b.id}:${b.version}:${index}:${page}:${y}:${dx}${line.room ? `:${line.room.left},${line.room.width}` : ''}`;
    // The same line: a column of a table that became wider breaks a block anew that did not change.
    const hit = this.placed.get(key);
    if (hit?.line === line) return hit;
    // Old versions and old places stay behind after edits: the cache starts over past a
    // bound, so that it holds about the pages in sight and not every line ever placed.
    if (this.placed.size > 4000) this.placed.clear();
    const st = this.layout.style(bi);
    const shaper = this.layout.shaper;
    const para = specOf(this.layout.paragraph(bi, dx), line);
    const bidi = this.levelsOf(blockId), { levels } = bidi;
    // Beside a float, the room it leaves.
    const W = line.room?.width ?? this.layout.width(bi, dx);
    // dx: the column the line is in, from the first.
    const inset = (st.insetLeft ?? 0) + dx + (line.room?.left ?? 0);

    // Logical units.
    const logical: (Unit & { level: number })[] = [], gaps = gapsOf(para), rooms = roomsOf(para);
    const text = b.text;
    let k = line.start;
    while (k < line.end) {
      if (text[k] === '\t') {
        logical.push({ start: k, end: k + 1, x: 0, width: line.tabs?.find((t) => t.at === k)?.width ?? 0, rtl: false, space: true, level: levels[k] });
        k++;
        continue;
      }
      if (text[k] === ' ' || text[k] === '\u00a0') {
        logical.push({ start: k, end: k + 1, x: 0, width: spaceWidth(para, shaper, k, levels) + spaceAdded(line, k), rtl: false, space: true, level: levels[k] });
        k++;
        continue;
      }
      let e = k;
      while (e < line.end && !SPACES.has(text[e])) e++;
      // A word may cross runs: each piece is measured in its own style, as the breaker did.
      for (const [a, b, style] of pieces(para, k, e, bidi)) {
        const drawn = withKashidas(text, a, b, line);
        for (const c of shaper.clusters(drawn?.text ?? text.slice(a, b), style, contextScript(text, a))) {
          const s = a + (drawn ? drawn.at(c.offset) : c.offset), last = logical[logical.length - 1];
          if (drawn && last?.start === s && !last.space) { last.width += c.advance; continue; }
          logical.push({ start: s, end: s, x: 0, width: c.advance, rtl: (levels[s] & 1) === 1, space: false, level: levels[s] });
        }
      }
      // Cluster ends: the next cluster's start, or the word's end.
      for (let u = logical.length - 1, next = e; u >= 0 && !logical[u].space && logical[u].start >= k; u--) {
        logical[u].end = next;
        // The room `text-autospace` puts after a letter, but at the end of a line.
        const gap = next < line.end && gaps?.get(next - 1);
        if (gap) logical[u].width += gap;
        if (rooms) {
          const before = rooms.get(logical[u].start)?.[0] ?? 0, after = rooms.get(next - 1)?.[1] ?? 0;
          if (before || after) { logical[u].width += before + after; logical[u].room = logical[u].rtl ? [after, before] : [before, after]; }
        }
        next = logical[u].start;
      }
      k = e;
    }
    for (const u of logical) if (u.space) u.rtl = (u.level & 1) === 1;

    // The hyphen of a parted word stands beside its last letter, in its direction.
    const sign = line.hyphen !== undefined && logical.length ? { start: line.end, end: line.end, x: 0, width: line.hyphen, rtl: false, space: false, level: logical[logical.length - 1].level } : undefined;
    if (sign) logical.push(sign);
    const visual = inOrder(logical, bidi.seams);

    const indent = index === 0 ? this.layout.indent(bi) : 0;
    const total = visual.reduce((s, u) => s + u.width, 0) - (line.hang ?? 0);
    const rtl = b.dir === 'rtl';
    let left: number;
    // The indent takes its room from the line, and the text stands in the middle of the rest.
    if (st.align === 'center' || (st.centerLast && (line.last || line.forced))) left = (W - indent - total) / 2 + (rtl ? 0 : indent);
    else if (st.align === 'end') left = rtl ? 0 : W - total;
    // Room between the letters: the last of the line has it past the edge.
    else left = rtl ? W - indent - total + (line.letterSpacing && hangs(para, line) ? line.letterSpacing : 0) : indent;
    // A stop that hangs stands past the line's end, which is on the left in a paragraph that goes right to left.
    if (rtl && line.hang) left -= line.hang;
    left += inset;
    let x = left;
    for (const u of visual) { u.x = x; x += u.width; }
    const box = this.layout.lineBoxOf(bi, index);
    const placed: PlacedLine = { page, block: blockId, index, line, y: y + box.top, height: box.height, baseline: box.baseline, left, units: sign ? visual.filter((u) => u !== sign) : visual };
    if (sign) placed.hyphen = { x: sign.x, width: sign.width };
    if (dx) placed.dx = dx;
    this.placed.set(key, placed);
    return placed;
  }

  /**
   * What a line draws, piece by piece in logical order: each word piece in one style and one
   * direction (as the breaker measured it), and each space, with the left edge of its units.
   * The PDF draws a piece's glyphs from there (Shaper.glyphs).
   */
  piecesOf(pl: PlacedLine): { start: number; end: number; style: TextStyle; x: number; width: number; space: boolean; /** With its kashidas and wide letters. */ said?: string }[] {
    const b = this.layout.doc.get(pl.block);
    const para = specOf(this.layout.paragraph(this.layout.doc.indexOf(pl.block), pl.dx), pl.line);
    const bidi = this.levelsOf(pl.block);
    const text = b.text;
    const out: { start: number; end: number; style: TextStyle; x: number; width: number; space: boolean; said?: string }[] = [];
    const span = (a: number, e: number) => {
      let lo = Infinity, hi = -Infinity;
      for (const u of pl.units) if (u.start >= a && u.start < e) { lo = Math.min(lo, u.x + (u.room?.[0] ?? 0)); hi = Math.max(hi, u.x + u.width - (u.room?.[1] ?? 0)); }
      return lo === Infinity ? { x: pl.left, width: 0 } : { x: lo, width: hi - lo };
    };
    for (let k = pl.line.start; k < pl.line.end;) {
      if (SPACES.has(text[k])) { out.push({ start: k, end: k + 1, style: styleAt(para, k), ...span(k, k + 1), space: true }); k++; continue; }
      let e = k;
      while (e < pl.line.end && !SPACES.has(text[e])) e++;
      for (const [a, z, style] of apart(pieces(para, k, e, bidi), gapsOf(para), roomsOf(para))) out.push({ start: a, end: z, style, ...span(a, z), space: false, ...(pl.line.kashida || pl.line.wide ? { said: withKashidas(text, a, z, pl.line)?.text } : {}) });
      k = e;
    }
    return out;
  }

  /** Every line on a page, top to bottom. */
  linesOfPage(page: number): PlacedLine[] {
    const out: PlacedLine[] = [];
    const p = page < this.layout.pages.length ? this.layout.pageAt(page) : undefined;
    if (!p) return out;
    for (const s of [...p.slices, ...(p.notes ?? [])]) {
      const hs = this.layout.heights(this.layout.doc.indexOf(s.block));
      const t = s.turn, dx = (s.dx ?? 0) + (t?.dx ?? 0);
      let y = s.y + (t?.up ?? 0);
      const end = t ? undefined : this.cutAt(s, hs);
      for (let l = s.from; l < s.to; l++) { const pl = this.placeLine(page, s.block, l, y, dx); if (p.turn) pl.turn = turnOf(p.turn); if (t) pl.turn = { deg: t.deg, x: t.x, y: s.y + t.half }; if (end !== undefined) cutLine(pl, end); out.push(pl); y += hs[l]; }
    }
    // Then those of the boxes on the page, each with its box.
    for (const o of this.layout.overlaysOf(page)) for (const s of o.slices) {
      const hs = this.layout.heights(this.layout.doc.indexOf(s.block));
      const end = o.table?.flow ? o.box.y + o.box.height - (o.table.cells[0].border?.bottom?.width ?? 0) : this.cutAt(s, hs);
      let y = s.y;
      for (let l = s.from; l < s.to; l++) { const pl = this.placeLine(page, s.block, l, y, s.dx ?? 0); if (end !== undefined) cutLine(pl, end); pl.over = o.table; if (p.turn) pl.turn = turnOf(p.turn); else if (o.turn) pl.turn = { deg: o.turn, x: o.box.x + o.box.width / 2, y: o.box.y + o.box.height / 2 }; out.push(pl); y += hs[l]; }
    }
    return out;
  }

  /** Where the box a slice is in cuts it, on its page; undefined: nowhere. */
  private cutAt(s: Slice, hs: Float64Array | number[]): number | undefined {
    const i = this.layout.doc.indexOf(s.block), cell = this.layout.doc.blocks[i].cell, t = cell && rootTable(cell);
    if (!t?.clip || !cell) return undefined;
    const box = this.layout.tables.box(t);
    let top = s.y - box.blockY.get(i)!;
    for (let l = 0; l < s.from; l++) top -= hs[l];
    return top + box.height - (cell.border?.bottom?.width ?? 0);
  }

  /** The top of a line on its page, without placing the lines around it. */
  topOfLine(block: number, line: number): { page: number; y: number } {
    const page = this.pageOfLine(block, line), p = this.layout.pageAt(page), bi = this.layout.doc.indexOf(block);
    const s = [...p.slices, ...(p.notes ?? []), ...this.layout.overlaysOf(page).flatMap((o) => o.slices)].find((x) => x.block === block && x.from <= line && line < x.to);
    if (!s) return { page, y: 0 };
    const hs = this.layout.heights(bi);
    let y = s.y;
    for (let l = s.from; l < line; l++) y += hs[l];
    return { page, y: y + this.layout.lineBoxOf(bi, line).top };
  }

  /**
   * The line a position is on. At a line boundary the position belongs to the next line,
   * unless its side is `after`: then it is the end of the line before.
   */
  lineOf(pos: Position): PlacedLine {
    const lines = this.layout.lines(this.layout.doc.indexOf(pos.block));
    let li = lines.findIndex((l, i) => pos.offset < (lines[i + 1]?.start ?? Infinity) && (pos.offset >= l.start || i === 0));
    if (li < 0) li = lines.length - 1;
    if (pos.side === 'after' && li > 0 && pos.offset === lines[li].start && !lines[li - 1].forced) li--;
    const page = this.pageOfLine(pos.block, li);
    return this.linesOfPage(page).find((p) => p.block === pos.block && p.index === li)!;
  }

  pageOfLine(block: number, line: number): number {
    // A block of a footnote is on the page of its call or after it.
    const bi = this.layout.doc.indexOf(block), caller = this.layout.doc.blocks[this.layout.callerOf(bi)].id;
    if (this.layout.flowOf(bi) !== bi) return this.layout.pageOfBoxed(block, line);
    let p = this.layout.pageOfBlock(caller);
    const has = (ss: { block: number; from: number; to: number }[] | undefined) => ss?.some((s) => s.block === block && line >= s.from && line < s.to);
    for (; p < this.layout.pages.length; p++) {
      const pg = this.layout.pageAt(p);
      if (has(pg.slices) || has(pg.notes)) return p;
    }
    return this.layout.pages.length - 1;
  }

  /** Where to draw the caret for a position: page, x, top and height. */
  caret(pos: Position): { page: number; x: number; y: number; height: number; turn?: PlacedLine['turn'] } {
    const pl = this.lineOf(pos);
    return { page: pl.page, x: this.xOf(pl, pos.offset, pos.side), y: pl.y, height: pl.height, ...(pl.turn ? { turn: pl.turn } : {}) };
  }

  /**
   * The x of an offset on a line. `before`: the leading edge of the unit that starts
   * there. `after`: the trailing edge of the unit that ends there. Where both units have
   * one direction the two are the same x.
   */
  xOf(pl: PlacedLine, offset: number, side: 'before' | 'after' = 'before'): number {
    const next = pl.units.find((u) => u.start === offset);
    const prev = pl.units.find((u) => u.end === offset);
    const leading = (u: Unit) => (u.rtl ? u.x + u.width : u.x);
    const trailing = (u: Unit) => (u.rtl ? u.x : u.x + u.width);
    if (side === 'after' ? prev : !next) { if (prev) return trailing(prev); }
    if (next) return leading(next);
    const rtl = this.layout.doc.get(pl.block).dir === 'rtl';
    const right = pl.left + pl.units.reduce((s, u) => s + u.width, 0);
    // Past the line's last unit: after the spaces that end the line, which are not drawn.
    if (offset > pl.line.start) return pl.units.length ? this.pastEnd(pl, offset, rtl ? pl.left : right) : this.pastEnd(pl, offset, rtl ? right : pl.left);
    // An empty line, or before the first unit.
    return rtl ? right : pl.left;
  }

  /** `edge`, moved by the spaces between the end of a line and an offset past it, and no farther than the room of the line: whoever types a space sees that it is there. */
  private pastEnd(pl: PlacedLine, offset: number, edge: number): number {
    const i = this.layout.doc.indexOf(pl.block), b = this.layout.doc.blocks[i], dx = pl.dx ?? 0, para = this.layout.paragraph(i, pl.dx);
    let add = 0;
    for (let k = pl.line.end; k < offset && (b.text[k] === ' ' || b.text[k] === '\u00a0'); k++) add += spaceWidth(para, this.layout.shaper, k);
    const from = (this.layout.style(i).insetLeft ?? 0) + dx + (pl.line.room?.left ?? 0);
    return b.dir === 'rtl' ? Math.min(edge, Math.max(from, edge - add)) : Math.max(edge, Math.min(from + (pl.line.room?.width ?? this.layout.width(i, dx)), edge + add));
  }

  /**
   * The position closest to a point on a line, with its side: an edge that leads a unit is
   * `before` its start, an edge that trails one is `after` its end. Where two edges are as
   * close, the unit in the paragraph's own direction wins.
   */
  positionAt(pl: PlacedLine, x: number): Position {
    if (!pl.units.length) return { block: pl.block, offset: pl.line.start };
    const base = this.layout.doc.get(pl.block).dir === 'rtl';
    let best: Position = { block: pl.block, offset: pl.line.start }, dist = Infinity, own = false;
    for (const u of pl.units) {
      const lead: Position = { block: pl.block, offset: u.start, side: 'before' };
      const trail: Position = { block: pl.block, offset: u.end, side: 'after' };
      for (const [edge, pos] of [[u.x, u.rtl ? trail : lead], [u.x + u.width, u.rtl ? lead : trail]] as const) {
        const d = Math.abs(edge - x);
        if (d < dist - 1e-6 || (d < dist + 1e-6 && !own && u.rtl === base)) { dist = d; best = pos; own = u.rtl === base; }
      }
    }
    // In the spaces that end the paragraph, or past them: after them, where the End key goes.
    const { text } = this.layout.doc.get(pl.block), last = pl.line.end;
    if (best.offset === last && best.side === 'after' && last < text.length && /^[ \u00a0]+$/.test(text.slice(last))) {
      const edge = this.xOf(pl, last, 'after'), far = this.xOf(pl, text.length);
      if (Math.abs(far - edge) > 1e-6 && (x - (edge + far) / 2) * Math.sign(far - edge) >= 0) return { block: pl.block, offset: text.length, side: 'after' };
    }
    return best;
  }

  offsetAt(pl: PlacedLine, x: number): number {
    return this.positionAt(pl, x).offset;
  }

  /**
   * The cells of the tables on a page, a table's in a cell after that cell, where they stand on
   * it (a row the page cuts goes past its edge). Between the pages a table stands as it does on
   * one long page, moved by one distance: any line of it says which. The head rows that stand
   * again are not here.
   */
  cellsOfPage(page: number): PlacedCell[] {
    const { layout } = this, p = page < layout.pages.length ? layout.pageAt(page) : undefined, out: PlacedCell[] = [];
    if (!p) return out;
    const after = page + 1 < layout.pages.length ? layout.pageAt(page + 1).start : undefined, seen = new Set<string>();
    for (const s of p.slices) {
      const i = layout.doc.indexOf(s.block), cell = layout.doc.blocks[i].cell;
      // Lines on their side say it as well: their slice stands where the cell's content starts.
      if (!cell || s.repeat) continue;
      const t = rootTable(cell), dx = s.dx ?? 0, key = `${t.id} ${dx}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const box = layout.tables.box(t), hs = layout.heights(i);
      let at = box.blockY.get(i)!;
      for (let l = 0; l < s.from; l++) at += hs[l];
      const shift = s.y - at, from = after?.later?.[0] ?? after, next = from && layout.doc.get(from.block).cell;
      let nextRow = Infinity;
      if (next && rootTable(next) === t) { let c = next; while (c.table !== t) c = c.table.parent!; nextRow = from!.line ? c.row + 1 : c.row; }
      const walk = (tt: TablePos, y: number, top: boolean) => {
        const b = layout.tables.box(tt);
        for (const c of tt.cells) {
          const cb = b.cells.get(c)!;
          if (top && (c.row >= nextRow || y + cb.y + cb.height <= 0.01)) continue;
          out.push({ cell: c, x: cb.x + dx, y: y + cb.y, width: cb.width, height: cb.height });
          for (const [it, by] of b.content.get(c) ?? []) if ('table' in it) walk(it.table, y + cb.y + cb.contentY + by, false);
        }
      };
      walk(t, shift, true);
    }
    for (const o of layout.overlaysOf(page)) if (o.table) out.push({ cell: o.table.cells[0], ...o.box });
    return out;
  }
  /** A point of a page, as it was before the page's own turn: the cells and the images of the page of a table on its side are told so. */
  straightOn(page: number, x: number, y: number): { x: number; y: number } { return straight(this.turnOn(page), x, y); }
  /** The turn of the page itself. */
  turnOn(page: number): PlacedLine['turn'] { const t = this.layout.pages[page] && this.layout.pageAt(page).turn; return t && turnOf(t); }
  /** The innermost cell at a point of a page. */
  cellAt(page: number, x: number, y: number): PlacedCell | undefined {
    ({ x, y } = this.straightOn(page, x, y));
    return this.cellsOfPage(page).filter((c) => x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height).at(-1);
  }

  /** Where an image stands on its page. */
  imageAt(pos: Position): { page: number; x: number; y: number; width: number; height: number } | null {
    const doc = this.layout.doc, bi = doc.indexOf(pos.block), k = doc.get(pos.block).runs?.findIndex((r) => r.image && r.start === pos.offset) ?? -1;
    const run = k < 0 ? undefined : doc.get(pos.block).runs![k];
    if (run?.image?.place && run.note === undefined && doc.get(pos.block).note === undefined) {
      const page = this.lineOf({ ...pos, side: 'before' }).page, f = this.layout.overlaysOf(page).find((o) => o.image?.block === pos.block && o.image.run === k)?.image;
      return f ? { page, x: f.x + f.box.image.x, y: f.y + f.box.image.y, width: f.box.image.width, height: f.box.image.height } : null;
    }
    if (run?.image?.float && run.note === undefined && doc.get(pos.block).note === undefined) {
      for (let p = this.lineOf({ ...pos, side: 'before' }).page; p >= 0 && p < this.layout.pages.length; p--) {
        const f = this.layout.floatsOf(this.layout.pageAt(p)).find((x) => x.block === pos.block && x.run === k);
        if (f) return { page: p, x: f.x + f.box.image.x, y: f.y + f.box.image.y, width: f.box.image.width, height: f.box.image.height };
        if (!this.layout.pageAt(p).slices.some((s) => s.block === pos.block)) break;
      }
      return null;
    }
    const pl = k < 0 ? undefined : this.lineOf({ ...pos, side: 'before' }), size = pl && this.layout.paragraph(bi, pl.dx).runs?.[k]?.style.image, u = pl?.units.find((x) => x.start === pos.offset);
    const im = size?.box?.image ?? (size && { x: 0, y: 0, ...size });
    return size && im && pl && u ? { page: pl.page, x: u.x + im.x, y: pl.y + pl.baseline - size.height + (size.depth ?? 0) + im.y, width: im.width, height: im.height } : null;
  }

  /** A click among lines, which may stand turned: it is asked where it would be, were they straight. */
  private inLines(own: PlacedLine[], x: number, y: number): Position {
    const p = straight(own[0].turn, x, y);
    let pl = own[0];
    for (const l of own) if (p.y >= l.y) pl = l;
    return this.positionAt(pl, p.x);
  }

  /** A click on a page, in content-box px. */
  hit(page: number, x: number, y: number): Position | null {
    let lines = this.linesOfPage(page);
    if (!lines.length) return null;
    if (this.turnOn(page)) { ({ x, y } = this.straightOn(page, x, y)); lines = lines.map(({ turn: _t, ...l }) => l); }
    // A box over the text comes before it; one behind it where no text stands.
    const at = (o: Overlay) => !!o.table && x >= o.box.x && x < o.box.x + o.box.width && y >= o.box.y && y < o.box.y + o.box.height, boxes = this.layout.overlaysOf(page).filter(at), text = lines.filter((l) => !l.over);
    const box = boxes.filter((o) => o.z >= 0).at(-1) ?? (text.some((l) => y >= l.y && y < l.y + l.height && l.units.some((u) => x >= u.x && x < u.x + u.width)) ? undefined : boxes.at(-1));
    if (box) { const own = lines.filter((l) => l.over === box.table); if (own.length) return this.inLines(own, x, y); }
    if (text.length) lines = text;
    // In a table: the lines of the cell.
    const cell = this.cellsOfPage(page).filter((c) => !rootTable(c.cell).place && x >= c.x && x < c.x + c.width && y >= c.y && y < c.y + c.height).at(-1)?.cell, own = cell && lines.filter((l) => this.layout.doc.get(l.block).cell === cell);
    if (own?.length && own[0].turn) return this.inLines(own, x, y);
    if (own?.length) lines = own;
    // Beside a box that floats: the lines of the text.
    else if (!cell) { const beside = lines.filter((l) => { const c = this.layout.doc.get(l.block).cell; return !c || !rootTable(c).float; }); if (beside.length) lines = beside; }
    // In columns: the lines at that height, of the column nearest x, and the rest of the page.
    if (lines.some((l) => l.dx)) {
      const span = (l: PlacedLine) => { const bi = this.layout.doc.indexOf(l.block); const a = (this.layout.style(bi).insetLeft ?? 0) + (l.dx ?? 0); return [a, a + this.layout.width(bi, l.dx)]; };
      const dist = (l: PlacedLine) => { const [a, z] = span(l); return x < a ? a - x : x > z ? x - z : 0; };
      const row = lines.filter((l) => y >= l.y && y < l.y + l.height);
      const near = row.length ? Math.min(...row.map(dist)) : 0;
      const pick = row.find((l) => dist(l) === near);
      const col = (l: PlacedLine) => this.layout.columnOf(this.layout.doc.indexOf(l.block), l.dx);
      if (pick) lines = lines.filter((l) => { const c = col(l); return c === undefined || c === col(pick); });
    }
    let pl = lines[0];
    for (const l of lines) if (y >= l.y) pl = l;
    // Notes that share a line: the one nearest x.
    const row = this.rowOf(pl, lines);
    if (row.length > 1) pl = this.nearest(row, x);
    return this.positionAt(pl, x);
  }
  /** The lines that stand in one row with this one, itself with them: of notes (`footnote-display`), or at the two sides of a float. */
  private rowOf(pl: PlacedLine, lines: PlacedLine[]): PlacedLine[] {
    const bi = this.layout.doc.indexOf(pl.block), row = (x: PlacedLine) => { let k = x.index; while (k > 0 && this.layout.inRow(bi, k)) k--; return k; };
    if (this.layout.inRow(bi, pl.index) || this.layout.inRow(bi, pl.index + 1)) return lines.filter((l) => l.block === pl.block && row(l) === row(pl));
    return this.layout.doc.get(pl.block).note === undefined ? [pl] : lines.filter((l) => l === pl || (this.layout.doc.get(l.block).note !== undefined && Math.abs(l.y - pl.y) < 0.01 && (l.dx ?? 0) === (pl.dx ?? 0)));
  }
  private nearest(row: PlacedLine[], x: number): PlacedLine {
    const off = (l: PlacedLine) => { const a = Math.min(...l.units.map((u) => u.x)), z = Math.max(...l.units.map((u) => u.x + u.width)); return !l.units.length ? Infinity : x < a ? a - x : x > z ? x - z : 0; };
    return row.reduce((a, b) => (off(b) < off(a) ? b : a));
  }

  /** One grapheme forward or back, in logical order, across blocks. */
  step(pos: Position, dir: 1 | -1): Position {
    const doc = this.layout.doc;
    const b = doc.get(pos.block);
    const seg = [...new Intl.Segmenter('he', { granularity: 'grapheme' }).segment(b.text)].map((s) => s.index).concat(b.text.length);
    const i = seg.indexOf(pos.offset);
    const j = i + dir;
    if (j >= 0 && j < seg.length) return { block: pos.block, offset: seg[j] };
    const bi = doc.indexOf(pos.block) + dir;
    if (bi < 0 || bi >= doc.blocks.length) return pos;
    const nb = doc.blocks[bi];
    return { block: nb.id, offset: dir > 0 ? 0 : nb.text.length };
  }

  /**
   * Arrow keys. Left and right move visually within a line: in a right-to-left run, left is
   * forward in the text. The caret stays with the character it just passed (`after` going
   * forward, `before` going back), so at a change of direction it does not jump. Up and
   * down keep the caret's x (goalX), across pages too.
   */
  move(pos: Position, key: 'left' | 'right' | 'up' | 'down', goalX?: number): { pos: Position; goalX?: number } {
    if (key === 'left' || key === 'right') {
      const pl = this.lineOf(pos);
      const next = pl.units.find((u) => u.start === pos.offset), prev = pl.units.find((u) => u.end === pos.offset);
      const rtlHere = (pos.side === 'after' ? prev ?? next : next ?? prev)?.rtl ?? this.layout.doc.get(pos.block).dir === 'rtl';
      const forward = (key === 'left') === rtlHere;
      const to = this.step(pos, forward ? 1 : -1);
      return { pos: to.block === pos.block ? { ...to, side: forward ? 'after' : 'before' } : to };
    }
    const pl = this.lineOf(pos);
    const x = goalX ?? this.xOf(pl, pos.offset, pos.side);
    // In a box on the page, between its lines; in the text, past the boxes.
    const lines = this.linesOfPage(pl.page).filter((l) => l.over === pl.over && (l.over || !pl.turn || this.layout.doc.get(l.block).cell === this.layout.doc.get(pl.block).cell));
    const at = lines.findIndex((l) => l.block === pl.block && l.index === pl.index);
    let next = at + (key === 'down' ? 1 : -1);
    const same = this.rowOf(pl, lines);
    while (same.length > 1 && same.includes(lines[next])) next += key === 'down' ? 1 : -1;
    let target: PlacedLine | undefined = lines[next];
    if (!target && !pl.over) {
      const np = pl.page + (key === 'down' ? 1 : -1);
      const nl = this.linesOfPage(np).filter((l) => !l.over);
      target = key === 'down' ? nl[0] : nl[nl.length - 1];
    }
    if (!target) return { pos, goalX: x };
    const beside = this.rowOf(target, this.linesOfPage(target.page));
    if (beside.length > 1) target = this.nearest(beside, x);
    return { pos: this.positionAt(target, x), goalX: x };
  }
}

/**
 * The frames around words on a line (`outline`): neighbours in one frame are in one box, as high as the
 * highest of them. The line stands outside the box, and takes no room. `y` from the line's top.
 */
export function framesOf(layout: Layout, pl: PlacedLine): { x: number; y: number; width: number; height: number; line: CellBorder }[] {
  const b = layout.shown(layout.doc.indexOf(pl.block)), out: { x: number; y: number; width: number; height: number; line: CellBorder; said: string }[] = [];
  if (!b.runs?.some((r) => r.style.outline && r.start < pl.line.end && r.end > pl.line.start)) return out;
  const bi = layout.doc.indexOf(pl.block), para = layout.paragraph(bi, pl.dx), size = layout.style(bi).text.size;
  for (const u of [...pl.units].sort((p, q) => p.x - q.x)) {
    const k = b.runs.findIndex((r) => r.start <= u.start && u.start < r.end), s = b.runs[k]?.style;
    if (!s?.outline || !u.width) continue;
    const e = para.runs ? extents(para.runs[k].style) : extents(para.style), at = pl.baseline - shiftOf(s, size), last = out[out.length - 1];
    const y = at - e.asc, height = e.asc + e.desc;
    if (last && last.said === s.outline && Math.abs(last.x + last.width - u.x) < 0.5) {
      const bottom = Math.max(last.y + last.height, y + height);
      last.width = u.x + u.width - last.x; last.y = Math.min(last.y, y); last.height = bottom - last.y;
      continue;
    }
    const m = /^([\d.]+)px (\S+) (.+)$/.exec(s.outline)!;
    out.push({ x: u.x, y, width: u.width, height, said: s.outline, line: { width: Math.max(1, Math.floor(+m[1])), color: /^currentcolor$/i.test(m[3]) ? s.color : m[3], ...(drawnStyle(m[2]) ? { style: drawnStyle(m[2]) } : {}) } });
  }
  return out;
}

/** What is no letter, and has no emphasis mark (CSS Text Decoration 4, `text-emphasis-skip`). */
const NO_MARK = /^[\p{P}\p{Z}\p{C}\ufffc]/u;
/** A mark about its middle, in px of a letter of 1px: a dot, a ring and a drop. */
const MARKS: Record<EmphasisMark, (x: number, y: number, s: number) => string> = {
  dot: (x, y, s) => ring(x, y, 0.1 * s),
  circle: (x, y, s) => ring(x, y, 0.115 * s),
  sesame: (x, y, s) => { const p = (a: number, b: number) => `${n3(x + a * s)} ${n3(y + b * s)}`; return `M${p(-0.13, -0.13)}C${p(0, -0.13)} ${p(0.14, -0.02)} ${p(0.14, 0.08)}C${p(0.14, 0.16)} ${p(0.03, 0.16)} ${p(0, 0.09)}C${p(-0.03, 0.02)} ${p(-0.07, -0.06)} ${p(-0.13, -0.13)}Z`; },
};
const n3 = (n: number) => +n.toFixed(3);
const ring = (x: number, y: number, r: number) => { const k = 0.5523 * r, p = (a: number, b: number) => `${n3(x + a)} ${n3(y + b)}`; return `M${p(-r, 0)}C${p(-r, -k)} ${p(-k, -r)} ${p(0, -r)}C${p(k, -r)} ${p(r, -k)} ${p(r, 0)}C${p(r, k)} ${p(k, r)} ${p(0, r)}C${p(-k, r)} ${p(-r, k)} ${p(-r, 0)}Z`; };

/**
 * The emphasis marks of a line (`text-emphasis`), as one drawing over it: a mark at the middle of
 * every letter, its own middle a letter's size over the baseline or 0.3 of it under. They take no room. `y` from the line's top.
 */
export function emphasisOf(layout: Layout, pl: PlacedLine): { src: string; x: number; y: number; width: number; height: number } | undefined {
  const b = layout.shown(layout.doc.indexOf(pl.block));
  if (!b.runs?.some((r) => r.style.marks && r.start < pl.line.end && r.end > pl.line.start)) return undefined;
  const size = layout.style(layout.doc.indexOf(pl.block)).text.size, more = pl.line.letterSpacing ?? 0, all: { x: number; y: number; s: InlineStyle }[] = [];
  for (const u of pl.units) {
    const s = b.runs.find((r) => r.start <= u.start && u.start < r.end)?.style;
    if (!s?.marks || !u.width || NO_MARK.test(b.text.slice(u.start, u.end))) continue;
    all.push({ x: u.x + (u.room?.[0] ?? 0) + (u.width - (u.room ? u.room[0] + u.room[1] : 0) - (s.letterSpacing ?? 0) - more) / 2, y: pl.baseline - shiftOf(s, size) + (s.marksUnder ? 0.3 : -1) * s.fontSize, s });
  }
  if (!all.length) return undefined;
  const pad = Math.max(...all.map((m) => m.s.fontSize)) * 0.2, x = Math.min(...all.map((m) => m.x)) - pad, y = Math.min(...all.map((m) => m.y)) - pad;
  const width = n3(Math.max(...all.map((m) => m.x)) + pad - x), height = n3(Math.max(...all.map((m) => m.y)) + pad - y);
  const body = all.map(({ x: a, y: c, s }) => `<path d="${MARKS[s.marks!](a - x, c - y, s.fontSize)}" ${s.marks === 'circle' ? `fill="none" stroke="${s.color}" stroke-width="${n3(s.fontSize * 0.035)}"` : `fill="${s.color}"`}/>`).join('');
  return { src: svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`), x, y, width, height };
}

/**
 * What is read above the text of a line (`ruby`): each reading over the middle of its text, or its
 * letters spread over it when both are Chinese or Japanese. `y`: its baseline, from the line's top.
 */
export function readingsAt(layout: Layout, pl: PlacedLine): { text: string; style: TextStyle; look: InlineStyle; x: number; y: number; rtl: boolean }[] {
  const bi = layout.doc.indexOf(pl.block), all = layout.readings(bi), out: ReturnType<typeof readingsAt> = [];
  for (const r of all ?? []) {
    const units = pl.units.filter((u) => u.start >= r.start && u.start < r.end);
    if (!units.length) continue;
    const x = Math.min(...units.map((u) => u.x)), width = Math.max(...units.map((u) => u.x + u.width)) - x, letters = [...r.text];
    const y = pl.baseline - shiftOf(r.look, layout.style(bi).text.size) - r.up, rtl = /[\u0590-\u08ff]/.test(r.text), put = (text: string, at: number) => out.push({ text, style: r.style, look: r.look, x: at, y, rtl });
    if (r.more < 0 && letters.length > 1 && isEast(r.text) && isEast(layout.doc.get(pl.block).text.slice(r.start, r.end))) letters.forEach((c, k) => put(c, x + ((k + 0.5) * width) / letters.length - layout.shaper.width(c, r.style) / 2));
    else put(r.text, x + (width - r.width) / 2);
  }
  return out;
}

/** The edges of a line's room: its block's, or what a float beside it leaves of them. */
export function edgesOf(layout: Layout, pl: PlacedLine): [number, number] {
  const bi = layout.doc.indexOf(pl.block), left = (layout.style(bi).insetLeft ?? 0) + (pl.dx ?? 0) + (pl.line.room?.left ?? 0);
  return [left, left + (pl.line.room?.width ?? layout.width(bi, pl.dx))];
}

/**
 * What fills the way to a stop: how many of its character, and the left edge of the
 * first. They stand at whole steps from the end edge of the block, so those of lines under one another meet.
 */
export function leaderAt(layout: Layout, pl: PlacedLine, at: number): { text: string; x: number; width: number } | undefined {
  const kind = pl.line.tabs?.find((t) => t.at === at)?.leader, u = pl.units.find((x) => x.start === at);
  if (!kind || !u) return undefined;
  const bi = layout.doc.indexOf(pl.block), w = layout.shaper.width(LEADER[kind], styleAt(layout.paragraph(bi), at));
  if (!(w > 0)) return undefined;
  const [left, right] = edgesOf(layout, pl), edge = layout.doc.get(pl.block).dir === 'rtl' ? left : right;
  const a = Math.ceil((u.x - edge) / w - 1e-6), z = Math.floor((u.x + u.width - edge) / w + 1e-6);
  return z > a ? { text: LEADER[kind].repeat(z - a), x: edge + a * w, width: (z - a) * w } : undefined;
}

/**
 * Where the marker of a list item stands on its first line: outside, it ends at the block's start
 * edge; inside, it opens the line. The marker with what stands after it (a tab counts, and draws nothing).
 */
export function markerAt(layout: Layout, pl: PlacedLine): { text: string; style: TextStyle; x: number; width: number } | undefined {
  const bi = layout.doc.indexOf(pl.block), st = layout.style(bi);
  if (pl.index !== 0 || !st.marker) return undefined;
  const rtl = layout.doc.get(pl.block).dir === 'rtl', text = st.marker + (st.markerTail ?? ' ').replace(/\t/g, ''), style = st.markerText ?? st.text;
  const width = layout.shaper.width(text, style);
  const edge = edgesOf(layout, pl)[rtl ? 1 : 0];
  if (!st.markerInside) return { text, style, width, x: rtl ? edge : edge - width };
  const lead = layout.indent(bi) - st.indent, total = pl.units.reduce((s, u) => s + u.width, pl.hyphen?.width ?? 0);
  return { text, style, width, x: rtl ? pl.left + total + lead - width : pl.left - lead };
}
