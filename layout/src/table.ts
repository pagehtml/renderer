// Tables: the width of each column, and where each cell and
// each of its blocks stands. The blocks of a cell are ordinary blocks of the document: the
// layout breaks them at their cell's width, and places them where this file says.
import { shareOf, type CellPos, type Doc, type TablePos } from '../../document/src/model';
import { type Fit, sidePad } from './fit';

/** A table this much wider than its room, px, is not one too wide. */
const FIT_SLACK = 0.5;

/** What the table engine needs from the layout. */
export interface TableHost {
  doc(): Doc;
  /** The box a table at the top level stands in: the page's content, or a column of it (its first block is given), from the content's left edge. */
  column(first: number): { left: number; width: number };
  /** A block's insets and margins, relative to its cell (they hold the cell's side padding). */
  ownInsets(i: number): { left: number; right: number; marginBefore: number; marginAfter: number };
  /** A block's min-content and max-content widths, insets aside. */
  contentWidths(i: number): { min: number; max: number };
  heights(i: number): number[];
  /** A table is measured again in another size (`--pagehtml-table-fit`): what was made for its cells is not theirs. */
  refit?(): void;
  baselines(i: number): number[];
  /** The content of a cell as a flow with floats: the top of each block, given in turn, and how low the floats go. Undefined when it has none. */
  flow?(blocks: number[]): { block(i: number, y: number): number; bottom(): number } | undefined;
}

export interface TableWidths {
  /** The table's border box, from the column's left edge. */
  x: number;
  width: number;
  /** Each column's left edge (from the column's left) and width. */
  colX: number[];
  colW: number[];
  /** Each cell's border box, across its columns. */
  cellX: Map<CellPos, { x: number; width: number }>;
  /** What its letters came to, in a table that was made to fit. */
  scale?: number;
}

export interface CellBox { x: number; width: number; y: number; height: number; /** The top of its content, from its own top. */ contentY: number }

export interface TableBox extends TableWidths {
  height: number;
  rowY: number[];
  rowH: number[];
  cells: Map<CellPos, CellBox>;
  /** Every block of the table, nested tables' too, in the document's order (indices). */
  blocks: number[];
  /** The top of each block's first line, from the table's top. */
  blockY: Map<number, number>;
  /** What each cell holds, and where each item starts, from the table's top. */
  content: Map<CellPos, [Item, number][]>;
}

/** Lines of a block placed together: from..to, the first at y. */
export interface Part { block: number; from: number; to: number; y: number; repeat?: true; turn?: Turn }
/**
 * Lines on their side. They are placed straight, as if they were not, and drawn
 * turned about the point (x, y + half), where y is their part's: `dx` right of where their
 * block's own insets put them, and `up` from y.
 */
export interface Turn { deg: number; x: number; half: number; dx: number; up: number }
/** The padding at the start and the end of a turned cell's lines, and before and after them, as the lines see it. */
export const turnedPads = (c: CellPos) => (c.turn === 90 ? { left: c.paddingTop, right: c.paddingBottom, top: c.paddingRight, bottom: c.paddingLeft } : { left: c.paddingBottom, right: c.paddingTop, top: c.paddingLeft, bottom: c.paddingRight });

/**
 * What of a table goes on one page. `parts` are its lines, y
 * from the top of the table's part on this page; `next` is where the table goes on, or null.
 */
export interface Fragment { parts: Part[]; height: number; next: { group: number; cut?: number } | null; /** The cells with a border or a background. */ boxes: CellPiece[] }

/** A box on a page, under its text: border, background, and the edges the page cuts. */
export interface PageBox {
  x: number; width: number; y: number; height: number;
  border?: CellPos['border']; background?: string;
  openTop?: true; openBottom?: true;
}

/**
 * What of a cell with a border or a background stands on a page: y from the top of
 * the table's part, as a Part's. A cell cut by the page is open there: its border on that
 * side is not drawn (CSS Fragmentation 3, box-decoration-break: slice).
 */
export interface CellPiece extends PageBox {
  /** The cell: its table's number, row and column (plain data, as the rest of a page). */
  table: number; row: number; col: number;
  /** Of a table in a cell: the number of the table at the top level. */
  root?: number;
  repeat?: true;
}

/** A piece a row breaks around: a line of a block in a cell, or a whole table in it. y from its row group's top. */
interface Piece { top: number; bottom: number; parts: Part[]; /** The first of its cell. */ first?: true }

export type Item = { block: number } | { table: TablePos };

/** The outermost table a cell is in. */
export function rootTable(cell: CellPos): TablePos {
  let t = cell.table;
  while (t.parent) t = t.parent.table;
  return t;
}

/** Wider than any page, px: what a table asks for that takes all the room it is given. */
const ALL = 1e5;

export class Tables {
  private index: Map<TablePos, number[]> | null = null;
  private intrinsicMemo = new Map<TablePos, { min: number; max: number; colMin: number[]; colMax: number[] }>();
  private widthsMemo = new Map<TablePos, TableWidths>();
  private fitMemo = new Map<TablePos, Fit | null>();
  private itemsMemo = new Map<TablePos, Map<CellPos, Item[]>>();
  private boxMemo = new Map<TablePos, TableBox>();
  private groupMemo = new Map<TablePos, { start: number; end: number; first: number }[]>();
  private decoMemo = new Map<TablePos, { cell: CellPos; row: number; x: number; width: number; y: number; height: number; nested: boolean; tall: number }[]>();

  private turns = new Map<CellPos, { length: number; x: number; dx: number; up: Map<number, number> }>();

  constructor(private host: TableHost) {}

  /** After a change to the document: everything is computed again when asked. */
  clear() {
    this.index = null;
    this.intrinsicMemo.clear();
    this.widthsMemo.clear();
    this.fitMemo.clear();
    this.itemsMemo.clear();
    this.boxMemo.clear();
    this.turns.clear();
    this.groupMemo.clear();
    this.decoMemo.clear();
  }

  /** The widths measured since the last `clear`: taken before one, what the pages were laid out with. */
  measured(): Map<TablePos, TableWidths> { return new Map(this.widthsMemo); }

  /**
   * The blocks (indices, first and last) of a table at the top level whose place on the pages
   * may differ after a change in cell `cell`, against the widths `before` it. The row group of
   * the cell; all of the table when its columns moved, or when the cell is in the head, which
   * stands on every page.
   */
  reach(cell: CellPos, before: Map<TablePos, TableWidths>): [number, number] {
    const t = rootTable(cell), blocks = this.blocksOf(t), groups = this.groups(t);
    let c = cell;
    while (c.table !== t) c = c.table.parent!;
    const k = groups.findIndex((g) => c.row >= g.start && c.row <= g.end);
    if (k < 0 || groups[k].start < t.headRows || this.moved(t, before)) return [blocks[0], blocks[blocks.length - 1]];
    return [groups[k].first, (groups[k + 1]?.first ?? blocks[blocks.length - 1] + 1) - 1];
  }

  /** The table or a column of it is not where `before` says. */
  moved(t: TablePos, before: Map<TablePos, TableWidths>): boolean {
    const a = before.get(t), b = this.widths(t);
    return !a || a.x !== b.x || a.scale !== b.scale || a.width !== b.width || a.colW.length !== b.colW.length || a.colW.some((w, i) => w !== b.colW[i]);
  }

  /** The blocks of a table, its nested tables' too, in order. */
  blocksOf(t: TablePos): number[] {
    if (!this.index) {
      this.index = new Map();
      this.host.doc().blocks.forEach((b, i) => {
        for (let t2: TablePos | undefined = b.cell?.table; t2; t2 = t2.parent?.table) {
          let list = this.index!.get(t2);
          if (!list) this.index!.set(t2, (list = []));
          list.push(i);
        }
      });
    }
    return this.index.get(t) ?? [];
  }

  /** What a cell holds, in order: its blocks, and the tables right inside it. */
  private items(cell: CellPos): Item[] {
    // For all the cells of its table at once: a long table has thousands.
    let all = this.itemsMemo.get(cell.table);
    if (!all) {
      this.itemsMemo.set(cell.table, (all = new Map()));
      const seen = new Set<TablePos>();
      for (const i of this.blocksOf(cell.table)) {
        const b = this.host.doc().blocks[i];
        if (b.note !== undefined) continue;
        let c = b.cell!, inner: TablePos | null = null;
        while (c.table !== cell.table) { inner = c.table; c = inner.parent!; }
        if (inner && seen.has(inner)) continue;
        if (inner) seen.add(inner);
        (all.get(c) ?? all.set(c, []).get(c)!).push(inner ? { table: inner } : { block: i });
      }
    }
    return all.get(cell) ?? [];
  }

  /**
   * The row groups of a table: rows that a cell across rows joins (CSS 2.1 §17.5.3; a page
   * breaks only between groups or inside one). With each, its first block. A group with no
   * block goes with the next one, or the last with the one before.
   */
  groups(t: TablePos): { start: number; end: number; first: number }[] {
    const hit = this.groupMemo.get(t);
    if (hit) return hit;
    const raw: { start: number; end: number }[] = [];
    // The last row a cell that starts in each row goes to.
    const ends: number[] = [];
    for (const c of t.cells) ends[c.row] = Math.max(ends[c.row] ?? 0, c.row + c.rowSpan - 1);
    for (let r = 0; r < t.rows;) {
      let end = r;
      for (let k = r; k <= end; k++) end = Math.max(end, ends[k] ?? 0);
      raw.push({ start: r, end });
      r = end + 1;
    }
    // The first block of each group: blocks are in the grid's order, row by row.
    const rowOf = (i: number) => { let c = this.host.doc().blocks[i].cell!; while (c.table !== t) c = c.table.parent!; return c.row; };
    const firsts = new Map<number, number>();
    for (const i of this.blocksOf(t)) { const r = rowOf(i); if (!firsts.has(r)) firsts.set(r, i); }
    const out: { start: number; end: number; first: number }[] = [];
    let pending: number | null = null;
    for (const g of raw) {
      let first = -1;
      for (let r = g.start; r <= g.end && first < 0; r++) first = firsts.get(r) ?? -1;
      const start: number = pending ?? g.start;
      if (first < 0) { pending = start; continue; }
      out.push({ start, end: g.end, first });
      pending = null;
    }
    if (pending !== null && out.length) out[out.length - 1].end = t.rows - 1;
    this.groupMemo.set(t, out);
    return out;
  }

  /**
   * Where a row stands from the top of the row its group starts with. Summed from there, and not
   * taken from the table's top: a page of the table is then the same to the last bit whatever
   * the rows above its group measure, so a page an edit did not reach is kept as it was.
   */
  private rowFrom(t: TablePos, start: number, row: number): number {
    const { rowH } = this.box(t);
    let y = 0;
    for (let r = start; r < row; r++) y += rowH[r] + t.spacing[1];
    return y;
  }

  /** A page that starts the table with `f` has only the head of it, or not all of the head, and a page of its own (`full` high) would have more. */
  headAlone(t: TablePos, f: Fragment, full: number): boolean {
    const body = t.headRows ? this.groups(t).findIndex((g) => g.start >= t.headRows) : 0;
    if (body <= 0) return false;
    const alone = (x: Fragment | null) => !!x?.next && (x.next.group < body || (x.next.group === body && x.next.cut === undefined));
    return alone(f) && !alone(this.fragment(t, 0, undefined, full, full, true));
  }

  /** The height of the last row group: past it nothing of the table is left. */
  lastHeight(t: TablePos): number { const g = this.groups(t).at(-1); return g ? this.rowFrom(t, g.start, g.end) + this.box(t).rowH[g.end] : 0; }

  /** The pieces of the cells of a group, in reading order, y from the group's top. */
  private pieces(t: TablePos, g: { start: number; end: number }, full = Infinity): Piece[] {
    const box = this.box(t);
    const out: Piece[] = [];
    const add = (tt: TablePos, cell: CellPos, at0: number, whole: Part[] | null) => {
      for (const [it, at] of this.box(tt).content.get(cell) ?? []) {
        const top = at0 + at;
        const turn = this.turns.get(cell);
        if (turn && 'block' in it) {
          // On their side the lines are one piece: a page does not cut them.
          const n = this.host.heights(it.block).length, part: Part = { block: it.block, from: 0, to: n, y: top, turn: { deg: cell.turn!, x: turn.x, half: turn.length / 2, dx: turn.dx, up: turn.up.get(it.block)! } };
          if (whole) whole.push(part); else out.push({ top, bottom: top + turn.length, parts: [part] });
          continue;
        }
        if ('block' in it) {
          const hs = this.host.heights(it.block);
          let y = top;
          hs.forEach((h, l) => {
            const part = { block: it.block, from: l, to: l + 1, y };
            if (whole) whole.push(part); else out.push({ top: y, bottom: y + h, parts: [part] });
            y += h;
          });
        } else {
          // A table in a cell is one piece, and one higher than a page goes line by line, as the row it is in does.
          const nb = this.box(it.table), parts: Part[] = whole ?? [];
          if (!whole && nb.height > full) { for (const c of it.table.cells) add(it.table, c, top + nb.cells.get(c)!.y + nb.cells.get(c)!.contentY, null); continue; }
          for (const c of it.table.cells) add(it.table, c, top + nb.cells.get(c)!.y + nb.cells.get(c)!.contentY, parts);
          if (!whole) out.push({ top, bottom: top + nb.height, parts });
        }
      }
    };
    for (const cell of t.cells) {
      if (cell.row < g.start || cell.row > g.end) continue;
      const cb = box.cells.get(cell)!, from = out.length;
      add(t, cell, this.rowFrom(t, g.start, cell.row) + cb.contentY, null);
      if (out[from]) out[from].first = true;
    }
    return out;
  }

  /**
   * What of table t goes on a page (CSS Fragmentation 3), from row group
   * `group`, past `cut` (px from the group's top) when the group began on an earlier page.
   * `room`: the height left on the page for the table; `full`: a whole page's. `pageTop`:
   * nothing stands on the page above the table, so something of it must go here. Whole row
   * groups go while they fit; a group that does not fit goes to the next page if it fits on
   * one, and otherwise breaks where the room ends: each of its cells keeps the lines that end
   * above that cut, as the group is laid out on one long page, and the next page goes on from
   * the highest line left over. When only padding is past the cut, the group ends there, and
   * nothing of it goes on. The rows of `thead` stand again on top of each page the table
   * goes on to. Null when nothing fits and the page has something above.
   */
  fragment(t: TablePos, group: number, cut: number | undefined, room: number, full: number, pageTop: boolean): Fragment | null {
    const box = this.box(t), groups = this.groups(t), vs = t.spacing[1];
    const EPS = 1e-6;
    const parts: Part[] = [];
    const boxes: CellPiece[] = [];
    // The decorated cells of rows a..b, cut to lo..hi (px from the top of row a), moved by shift. `ends`: they end at hi, and nothing of them goes on.
    const cellsOf = (a: number, b: number, lo: number, hi: number, shift: number, repeat?: true, ends?: true) => {
      for (const r of this.decorated(t)) {
        if (r.row < a || r.row > b) continue;
        const top = this.rowFrom(t, a, r.row) + r.y, bottom = top + r.height;
        const y1 = Math.max(top, lo), y2 = Math.min(bottom, hi);
        if (y2 - y1 <= EPS || (r.nested && !(r.tall > full) && (top < lo - EPS || bottom > hi + EPS))) continue;
        const piece: CellPiece = { table: r.cell.table.id, row: r.cell.row, col: r.cell.col, x: r.x, width: r.width, y: y1 + shift, height: y2 - y1 };
        if (r.cell.border) piece.border = r.cell.border;
        if (r.cell.background) piece.background = r.cell.background;
        if (top < lo - EPS) piece.openTop = true;
        if (bottom > hi + EPS && !ends) piece.openBottom = true;
        if (r.nested) piece.root = t.id;
        if (repeat) piece.repeat = true;
        boxes.push(piece);
      }
    };
    const span = (g: { start: number; end: number }) => this.rowFrom(t, g.start, g.end) + box.rowH[g.end];
    let cursor = vs;
    // The head again, on a page the table goes on to.
    const headGroups = groups.findIndex((g) => g.start >= t.headRows);
    const head = t.headRows > 0 && headGroups > 0 && (group > 0 || cut !== undefined) && group >= headGroups;
    const headH = head ? span({ start: 0, end: t.headRows - 1 }) : 0;
    if (head) {
      for (let k = 0; k < headGroups; k++) for (const p of this.pieces(t, groups[k])) for (const q of p.parts) parts.push({ ...q, y: this.rowFrom(t, 0, groups[k].start) + q.y + vs, repeat: true });
      cellsOf(0, t.headRows - 1, -Infinity, Infinity, vs, true);
      cursor += headH + vs;
    }
    const emptyStart = vs + (t.headRows > 0 && headGroups > 0 ? headH + vs : 0);
    let placed = false;
    for (let k = group; k < groups.length; k++) {
      const g = groups[k], gH = span(g);
      const from = k === group ? cut : undefined;
      const all = this.pieces(t, g, full).filter((p) => from === undefined || p.bottom > from + EPS);
      const S = from === undefined ? 0 : Math.min(...all.map((p) => p.top));
      const shift = cursor - S;
      if (cursor + gH - S + vs <= room + EPS) {
        for (const p of all) for (const q of p.parts) parts.push({ ...q, y: q.y + shift });
        cellsOf(g.start, g.end, S, Infinity, shift);
        cursor += gH - S + vs;
        placed = true;
        continue;
      }
      // The group does not fit: to the next page, if it fits on one (and something is here). One that may be cut stays, when of each of its cells something does.
      const cuts = !!t.rowCut && g.start >= t.headRows && t.rowCut.slice(g.start, g.end + 1).every(Boolean) && all.every((p) => !p.first || cursor + p.bottom - S + vs <= room + EPS);
      if (!cuts && (placed || !pageTop) && from === undefined && emptyStart + gH + vs <= full + EPS) {
        if (!placed) return null;
        return { parts, height: cursor, next: { group: k }, boxes };
      }
      // Break inside it, where the room ends.
      let C = Math.floor((S + room - cursor - vs) * 64) / 64;
      let fit = all.filter((p) => p.bottom <= C + EPS);
      if (!fit.length) {
        if (placed || !pageTop) return placed ? { parts, height: cursor, next: { group: k, cut: from }, boxes } : null;
        // At the top of a page something must go: the piece that ends first.
        C = Math.ceil(Math.min(...all.map((p) => p.bottom)) * 64) / 64;
        fit = all.filter((p) => p.bottom <= C + EPS);
      }
      for (const p of fit) for (const q of p.parts) parts.push({ ...q, y: q.y + shift });
      if (fit.length === all.length) {
        // All its lines are in: what does not fit is the padding under them, which gives way, and not a height that is written.
        if (C + EPS >= this.rowFrom(t, g.start, g.end) + (t.rowMin?.[g.end] ?? 0)) { cellsOf(g.start, g.end, S, C, shift, undefined, true); cursor += C - S + vs; placed = true; continue; }
        cellsOf(g.start, g.end, S, Infinity, shift); cursor += gH - S + vs; placed = true; continue;
      }
      cellsOf(g.start, g.end, S, C, shift);
      return { parts, height: cursor + C - S + vs, next: { group: k, cut: C }, boxes };
    }
    return { parts, height: cursor, next: null, boxes };
  }

  /**
   * The cells of table t with a border or a background, its nested tables' too, from the top of
   * `row`, the row of t they are in.
   */
  private decorated(t: TablePos): { cell: CellPos; row: number; x: number; width: number; y: number; height: number; nested: boolean; tall: number }[] {
    const hit = this.decoMemo.get(t);
    if (hit) return hit;
    const out: { cell: CellPos; row: number; x: number; width: number; y: number; height: number; nested: boolean; tall: number }[] = [];
    const walk = (tt: TablePos, top: number, row: number | null, tall = 0) => {
      const box = this.box(tt);
      for (const cell of tt.cells) {
        const cb = box.cells.get(cell)!;
        const r = row ?? cell.row, y = row === null ? 0 : cb.y;
        if (cell.border || cell.background) out.push({ cell, row: r, x: cb.x, width: cb.width, y: top + y, height: cb.height, nested: row !== null, tall });
        for (const [it, at] of box.content.get(cell) ?? []) if ('table' in it) walk(it.table, top + y + cb.contentY + at, r, Math.max(tall, this.box(it.table).height));
      }
    };
    walk(t, 0, null);
    this.decoMemo.set(t, out);
    return out;
  }

  /** A cell's min-content and max-content widths: its widest block or table, with its side padding. */
  cellMeasure(cell: CellPos): { min: number; max: number } {
    if (cell.turn) { const w = this.pad(cell, 'left') + this.pad(cell, 'right') + this.stack(cell).height; return { min: w, max: w }; }
    let min = this.pad(cell, 'left') + this.pad(cell, 'right'), max = min;
    for (const it of this.items(cell)) {
      if ('block' in it) {
        const own = this.host.ownInsets(it.block), w = this.host.contentWidths(it.block);
        min = Math.max(min, w.min + own.left + own.right);
        max = Math.max(max, w.max + own.left + own.right);
      } else {
        const n = this.intrinsic(it.table);
        min = Math.max(min, n.min + it.table.insetLeft + it.table.insetRight);
        max = Math.max(max, n.max + it.table.insetLeft + it.table.insetRight);
      }
    }
    return { min, max: Math.max(min, max) };
  }

  /**
   * The min-content and max-content widths of each column (CSS Tables 3, "computing column
   * measures"), and of the table: a cell's are those of its widest block or table, with its
   * side padding; a column's, of its widest cell; a cell across several columns gives what
   * its columns lack to them in proportion to their max-content widths, or evenly.
   */
  intrinsic(t: TablePos) {
    this.fit(t);
    const hit = this.intrinsicMemo.get(t);
    if (hit) return hit;
    // A fixed table inside an automatic one asks for the width it is written with. One whose width is a share of
    // where it stands asks for all there is, and needs only its columns of a length: as the three browsers do.
    const f = !t.fixed ? null : fixedWidths(t, typeof t.fixed.width === 'number' ? t.fixed.width : 0, 0);
    const r = !f ? columnMeasures(t, (cell) => this.cellMeasure(cell)) : { min: f.width, max: typeof t.fixed!.width === 'number' ? f.width : ALL, colMin: f.colW, colMax: f.colW };
    this.intrinsicMemo.set(t, r);
    return r;
  }

  /** The padding of a cell at a side, with its border: less than is written, in a table that was made to fit. */
  pad(cell: CellPos, side: 'left' | 'right'): number { return sidePad(cell, side, this.fit(cell.table)); }

  /**
   * What makes a table that asks for it (`--pagehtml-table-fit`) as narrow as the box it stands in, or null when
   * nothing has to: first the room in its cells, then the largest letters that fit, by hundredths. A table
   * in it is part of it, and one that is fixed, floats or stands on the page is as wide as it says.
   */
  fit(of: TablePos): Fit | null {
    let t = of;
    while (t.parent) t = t.parent.table;
    if (!t.fit || t.fixed || t.float || t.place || t.frame) return null;
    const hit = this.fitMemo.get(t);
    if (hit !== undefined) return hit;
    // As written, while it is measured so.
    this.fitMemo.set(t, null);
    const blocks = this.blocksOf(t);
    if (!blocks.length) return null;
    const room = this.host.column(blocks[0]).width - t.insetLeft - t.insetRight, need = () => this.intrinsic(t).min;
    let wide = need();
    if (wide <= room + FIT_SLACK) return null;
    const inside = new Set<TablePos>();
    for (const i of blocks) for (let x: TablePos | undefined = this.host.doc().blocks[i].cell?.table; x; x = x.parent?.table) inside.add(x);
    const set = (scale: number, fits = true) => {
      const f = { scale, fits };
      this.fitMemo.set(t, f);
      for (const x of inside) { this.intrinsicMemo.delete(x); this.widthsMemo.delete(x); this.boxMemo.delete(x); }
      this.host.refit?.();
      return f;
    };
    let last = set(1);
    if ((wide = need()) <= room + FIT_SLACK) return last;
    // In hundredths: `low` fits, or is under the least there may be, and `high` does not. Widths grow evenly with the letters, so the next to try is on the line between two that were measured.
    let low = Math.ceil(t.fit * 100 - 1e-6) - 1, high = 100, x = Math.floor((100 * room) / wide);
    const least = low;
    while (high - low > 1) {
      x = Math.max(low + 1, Math.min(high - 1, x));
      last = set(x / 100);
      const now = need(), grows = (wide - now) / (100 - x);
      if (now <= room + FIT_SLACK) low = x; else high = x;
      x = grows > 0 ? Math.floor(x + (room - now) / grows) : low + 1;
    }
    if (low === least) return set(t.fit, false);
    return last.scale === low / 100 ? last : set(low / 100);
  }

  /**
   * The used widths (CSS Tables 3, auto layout): a table of width auto is as wide as its
   * max-content width, no wider than the box it is in, and no narrower than its min-content
   * width. Between the two, every column takes its min-content width and a share of the
   * rest in proportion to what its max-content width adds (a linear interpolation).
   */
  widths(t: TablePos): TableWidths {
    const hit = this.widthsMemo.get(t);
    if (hit) return hit;
    // The box the table stands in: the column, or the cell it is in.
    let left = 0, room = 0;
    if (!t.parent) { const c = this.host.column(this.blocksOf(t)[0]); left = c.left; room = c.width; } else { const p = this.widths(t.parent.table).cellX.get(t.parent)!; left = p.x; room = p.width; }
    const m = t.float ? t.floatMargin : undefined, ml = m ? shareOf(m.left, room - t.insetLeft - t.insetRight) : 0, mr = m ? shareOf(m.right, room - t.insetLeft - t.insetRight) : 0;
    const avail = room - t.insetLeft - t.insetRight - ml - mr;
    const { width, colW } = t.fixed ? fixedWidths(t, avail, m && (ml + mr)) : columnWidths(this.intrinsic(t), avail);
    // Margins of auto take what is left (CSS 2.1 §10.3.3); with none left, or none auto, the start side.
    const free = avail - width;
    const shift = t.float ? (t.float === 'right' ? free : 0) + ml : free > 0 && (t.autoLeft || t.autoRight) ? (t.autoLeft && t.autoRight ? free / 2 : t.autoLeft ? free : 0) : t.placeDir === 'rtl' ? free : 0;
    const x = left + t.insetLeft + shift;
    const [hs] = t.spacing;
    const colX: number[] = [];
    if (t.dir === 'rtl') { let at = x + width - hs; for (let c = 0; c < t.cols; c++) { at -= colW[c]; colX[c] = at; at -= hs; } }
    else { let at = x + hs; for (let c = 0; c < t.cols; c++) { colX[c] = at; at += colW[c] + hs; } }
    const cellX = new Map<CellPos, { x: number; width: number }>();
    for (const cell of t.cells) {
      const last = Math.min(cell.col + cell.colSpan, t.cols) - 1;
      let w = hs * (last - cell.col);
      for (let c = cell.col; c <= last; c++) w += colW[c];
      cellX.set(cell, { x: t.dir === 'rtl' ? colX[last] : colX[cell.col], width: w });
    }
    const fit = this.fit(t), r: TableWidths = { x, width, colX, colW, cellX, ...(fit ? { scale: fit.scale } : {}) };
    this.widthsMemo.set(t, r);
    return r;
  }

  /** The place a table that floats stands in, and how wide it is with its margins. */
  floatRoom(t: TablePos): { left: number; right: number; width: number } {
    const c = this.host.column(this.blocksOf(t)[0]), left = c.left + t.insetLeft, right = c.left + c.width - t.insetRight, m = t.floatMargin;
    return { left, right, width: this.widths(t).width + (m ? shareOf(m.left, right - left) + shareOf(m.right, right - left) : 0) };
  }

  /** How long the lines of a turned cell are: its rows' height, when it is written; without one, they do not break. */
  lineLength(cell: CellPos): number {
    const t = cell.table, pads = cell.paddingTop + cell.paddingBottom;
    let h = t.spacing[1] * (cell.rowSpan - 1), all = true;
    for (let r = cell.row; r < cell.row + cell.rowSpan; r++) { const m = t.rowMin?.[r]; if (m) h += m; else all = false; }
    if (all) return Math.max(1, h - pads);
    return Math.max(1, ...this.items(cell).map((it) => { if (!('block' in it)) return 0; const own = this.host.ownInsets(it.block), p = turnedPads(cell); return this.host.contentWidths(it.block).max + own.left + own.right - p.left - p.right + 0.01; }));
  }
  /** The blocks of a turned cell, one under another as their lines see it. */
  private stack(cell: CellPos): { height: number; at: Map<number, number> } {
    const at = new Map<number, number>(), items = this.items(cell);
    let y = 0;
    items.forEach((it, k) => {
      if (!('block' in it)) return;
      const own = this.host.ownInsets(it.block);
      y += own.marginBefore;
      at.set(it.block, y);
      for (const h of this.host.heights(it.block)) y += h;
      if (k === items.length - 1) y += own.marginAfter;
    });
    return { height: y, at };
  }

  /**
   * Rows and cells (CSS 2.1 §17.5.3): a row is as tall as its tallest cell; a cell across
   * rows that needs more gives it to its last row. In its row a cell's content stands at
   * the top, the middle or the bottom, or with its first baseline on the row's baseline.
   */
  box(t: TablePos): TableBox {
    const hit = this.boxMemo.get(t);
    if (hit) return hit;
    const w = this.widths(t);
    // Each cell's content: its height, its first baseline, and where each item starts in it.
    const content = new Map<CellPos, { height: number; baseline: number; at: [Item, number][] }>();
    for (const cell of t.cells) {
      if (cell.turn) {
        const length = this.lineLength(cell), { height, at } = this.stack(cell), box = w.cellX.get(cell)!, p = turnedPads(cell), pl = this.pad(cell, 'left'), pr = this.pad(cell, 'right');
        // The first line stands at the start of the lines' own way down: the right of the cell, or its left.
        const left = box.x + pl, room = box.width - pl - pr, x = cell.turn === 90 ? left + room - height / 2 : left + height / 2;
        this.turns.set(cell, { length, x, dx: x - length / 2 - p.left, up: new Map([...at].map(([i, y]) => [i, length / 2 - height / 2 + y])) });
        content.set(cell, { height: length, baseline: length, at: this.items(cell).map((it) => [it, 0]) });
        continue;
      }
      let y = 0, baseline = -1;
      const at: [Item, number][] = [];
      const items = this.items(cell), flow = this.host.flow?.(items.flatMap((it) => ('block' in it ? [it.block] : [])));
      items.forEach((it, k) => {
        const lastItem = k === items.length - 1;
        if ('block' in it) {
          const own = this.host.ownInsets(it.block);
          y += own.marginBefore;
          if (flow) y = flow.block(it.block, y);
          at.push([it, y]);
          const hs = this.host.heights(it.block);
          if (baseline < 0 && hs.length) baseline = y + this.host.baselines(it.block)[0];
          for (const h of hs) y += h;
          if (lastItem) y += own.marginAfter;
        } else {
          y += it.table.marginBefore;
          at.push([it, y]);
          const nb = this.box(it.table);
          if (baseline < 0) baseline = y + nb.height;
          y += nb.height;
          if (lastItem) y += it.table.marginAfter;
        }
      });
      if (flow) y = Math.max(y, flow.bottom());
      // A cell with no line has its baseline at the bottom of its content box (CSS 2.1 §17.5.3).
      content.set(cell, { height: y, baseline: baseline < 0 ? y : baseline, at });
    }
    const rows = rowLayout(t, (cell) => content.get(cell)!);
    const { rowY, rowH, height } = rows;
    const cells = new Map<CellPos, CellBox>();
    const blockY = new Map<number, number>();
    for (const cell of t.cells) {
      const c = content.get(cell)!;
      const { height: h, contentY } = rows.cells.get(cell)!;
      const x = w.cellX.get(cell)!;
      cells.set(cell, { x: x.x, width: x.width, y: rowY[cell.row], height: h, contentY });
      for (const [it, at] of c.at) {
        const top = rowY[cell.row] + contentY + at;
        if ('block' in it) blockY.set(it.block, top);
        else for (const [i, by] of this.box(it.table).blockY) blockY.set(i, top + by);
      }
    }
    const r: TableBox = { ...w, height, rowY, rowH, cells, blocks: this.blocksOf(t), blockY, content: new Map([...content].map(([c, v]) => [c, v.at])) };
    this.boxMemo.set(t, r);
    return r;
  }
}

export interface ColumnMeasures { min: number; max: number; colMin: number[]; colMax: number[] }

/**
 * The min-content and max-content widths of each column (CSS Tables 3, "computing column
 * measures"), and of the table, from each cell's (its side padding in): a column's are its
 * widest cell's; a cell across several columns gives what its columns lack to them in
 * proportion to their max-content widths, or evenly, the narrower spans first.
 */
export function columnMeasures(t: TablePos, cellMeasure: (cell: CellPos) => { min: number; max: number }): ColumnMeasures {
  const colMin = new Array<number>(t.cols).fill(0), colMax = new Array<number>(t.cols).fill(0);
  const spanning: { cell: CellPos; min: number; max: number }[] = [];
  for (const cell of t.cells) {
    const m = cellMeasure(cell);
    if (cell.colSpan === 1) { colMin[cell.col] = Math.max(colMin[cell.col], m.min); colMax[cell.col] = Math.max(colMax[cell.col], m.max); }
    else spanning.push({ cell, ...m });
  }
  spanning.sort((a, b) => a.cell.colSpan - b.cell.colSpan);
  const [hs] = t.spacing;
  for (const { cell, min, max } of spanning) {
    const cols = Array.from({ length: Math.min(cell.colSpan, t.cols - cell.col) }, (_, k) => cell.col + k);
    const inner = hs * (cols.length - 1);
    const give = (target: number, arr: number[]) => {
      const have = cols.reduce((s, c) => s + arr[c], 0) + inner;
      if (target <= have) return;
      const weights = cols.map((c) => colMax[c]);
      const total = weights.reduce((s, w) => s + w, 0);
      cols.forEach((c, k) => { arr[c] += (target - have) * (total > 0 ? weights[k] / total : 1 / cols.length); });
    };
    give(min, colMin);
    give(max, colMax);
    for (const c of cols) colMax[c] = Math.max(colMax[c], colMin[c]);
  }
  const gaps = t.cols ? hs * (t.cols + 1) : 0;
  return { min: colMin.reduce((s, x) => s + x, 0) + gaps, max: colMax.reduce((s, x) => s + x, 0) + gaps, colMin, colMax };
}

/**
 * The used widths (CSS Tables 3, auto layout): a table of width auto is as wide as its
 * max-content width, no wider than `avail`, and no narrower than its min-content width.
 * Between the two, every column takes its min-content width and a share of the rest in
 * proportion to what its max-content width adds (a linear interpolation).
 */
export function columnWidths(n: ColumnMeasures, avail: number): { width: number; colW: number[] } {
  const width = Math.min(n.max, Math.max(n.min, avail));
  const k = n.max > n.min ? (width - n.min) / (n.max - n.min) : 1;
  return { width, colW: n.colMin.map((m, c) => m + (n.colMax[c] - m) * Math.min(1, Math.max(0, k))) };
}

/**
 * The widths of a table of `table-layout: fixed` (CSS 2.1 §17.5.2.1): each column by its
 * `col`, a percentage of the table's width less its spacing; columns without a width share
 * what is left evenly; when every column has one and they leave room, all grow in
 * proportion. A share is of the line with the table's margins. Lengths that need more than the table's width widen it.
 */
export function fixedWidths(t: TablePos, avail: number, margins = t.fixed!.margins): { width: number; colW: number[] } {
  const f = t.fixed!, gaps = t.cols ? t.spacing[0] * (t.cols + 1) : 0;
  const asked = typeof f.width === 'number' ? f.width : Math.min(f.width.px ?? Infinity, (f.width.pct / 100) * (avail + margins)) + (f.added ?? 0);
  const inner = Math.max(0, asked - gaps);
  const colW = f.cols.map((c) => (c === null ? 0 : typeof c === 'number' ? c : (c.pct / 100) * inner));
  const sum = colW.reduce((s, w) => s + w, 0), none = f.cols.filter((c) => c === null).length;
  if (sum < inner) {
    if (none) colW.forEach((_, k) => { if (f.cols[k] === null) colW[k] = (inner - sum) / none; });
    else if (sum > 0) colW.forEach((w, k) => { colW[k] = (w * inner) / sum; });
  }
  return { width: Math.max(inner, sum) + gaps, colW };
}

export interface RowLayout {
  rowY: number[];
  rowH: number[];
  height: number;
  /** Each cell's height across its rows, and the top of its content from the cell's top. */
  cells: Map<CellPos, { height: number; contentY: number }>;
}

/**
 * Rows (CSS 2.1 §17.5.3), from each cell's content height and first baseline: a row is as
 * tall as its tallest cell; a cell across rows that needs more gives it to its last row. In
 * its row a cell's content stands at the top, the middle or the bottom, or with its first
 * baseline on the row's baseline.
 */
export function rowLayout(t: TablePos, content: (cell: CellPos) => { height: number; baseline: number }): RowLayout {
  const [, vs] = t.spacing;
  const outer = (cell: CellPos) => cell.paddingTop + content(cell).height + cell.paddingBottom;
  const rowH = Array.from({ length: t.rows }, (_, r) => t.rowMin?.[r] ?? 0), rowBase = new Array<number>(t.rows).fill(0);
  for (const cell of t.cells) if (cell.rowSpan === 1 && cell.align === 'baseline') rowBase[cell.row] = Math.max(rowBase[cell.row], cell.paddingTop + content(cell).baseline);
  for (const cell of t.cells) {
    if (cell.rowSpan !== 1) continue;
    const shift = cell.align === 'baseline' ? rowBase[cell.row] - cell.paddingTop - content(cell).baseline : 0;
    if (!t.clip) rowH[cell.row] = Math.max(rowH[cell.row], shift + outer(cell));
  }
  for (const cell of t.cells) {
    if (cell.rowSpan === 1) continue;
    const last = cell.row + cell.rowSpan - 1;
    let have = vs * (cell.rowSpan - 1);
    for (let r = cell.row; r <= last; r++) have += rowH[r];
    if (outer(cell) > have) rowH[last] += outer(cell) - have;
  }
  const rowY: number[] = [];
  let y = t.rows ? vs : 0;
  for (let r = 0; r < t.rows; r++) { rowY[r] = y; y += rowH[r] + vs; }
  const cells = new Map<CellPos, { height: number; contentY: number }>();
  for (const cell of t.cells) {
    const last = cell.row + cell.rowSpan - 1;
    let h = vs * (cell.rowSpan - 1);
    for (let r = cell.row; r <= last; r++) h += rowH[r];
    const free = t.clip ? Math.max(0, h - outer(cell)) : h - outer(cell);
    const shift = cell.align === 'top' ? 0 : cell.align === 'middle' ? free / 2 : cell.align === 'bottom' ? free
      : cell.rowSpan === 1 ? rowBase[cell.row] - cell.paddingTop - content(cell).baseline : 0;
    cells.set(cell, { height: h, contentY: cell.paddingTop + shift });
  }
  return { rowY, rowH, height: t.rows ? y : 0, cells };
}
