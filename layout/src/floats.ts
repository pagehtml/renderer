// What stands at a side of the text with lines beside it:
// CSS floats (CSS 2.1 §9.5). A flow is a page, a column or a table cell. It holds the floats
// placed in it so far, and says how much of a place is left between them.

export interface Placed {
  side: 'left' | 'right';
  /** Its margin box. */
  x: number; y: number; width: number; height: number;
  /** Where the lines beside it begin to give it room (`shape-outside`), from the flow's top. */
  from: number;
  /** Its outline (`shape-outside: polygon()`), corners from the flow's left and top: lines beside it come up to that. */
  shape?: readonly (readonly [number, number])[];
  /** Where it begins and ends for the lines beside it, from the flow's left, when that is not its box. */
  sides?: readonly [number, number];
  /** Lines stand at both its sides (`--pagehtml-wrap: both`). */
  both?: true;
}
/** What of a float the lines see, in its margin box. */
export interface Seen { shapeTop?: number; sides?: readonly [number, number]; shape?: Placed['shape']; both?: true }
/** What is free of a place over a height: how much is taken at its left and at its right, for each piece in the order it is read, and where the first of what takes it ends. */
export interface Free { pieces: { left: number; right: number }[]; next: number }

/** Beside a float with text at both its sides, less than this (an inch) is left empty. */
export const LEAST_BESIDE = 96;

/** How far an outline reaches over a height, from its left to its right; null where it does not. */
function across(shape: NonNullable<Placed['shape']>, top: number, bottom: number): [number, number] | null {
  let lo = Infinity, hi = -Infinity;
  const see = (x: number) => { lo = Math.min(lo, x); hi = Math.max(hi, x); };
  shape.forEach(([x1, y1], i) => {
    const [x2, y2] = shape[(i + 1) % shape.length];
    if (Math.max(y1, y2) <= top || Math.min(y1, y2) >= bottom) return;
    if (y1 === y2) { see(x1); see(x2); return; }
    for (const y of [Math.max(top, Math.min(y1, y2)), Math.min(bottom, Math.max(y1, y2))]) see(x1 + ((x2 - x1) * (y - y1)) / (y2 - y1));
  });
  return hi < lo ? null : [lo, hi];
}

const EPS = 1e-3;

export class Flow {
  readonly floats: Placed[] = [];
  /** The row the last line stood in, when there was more room in it: its top, its line's baseline, and the pieces. `line`: the last one in it, of block `block`. */
  row: { block: number; line: number; y: number; base: number; height: number; piece: number } | null = null;

  /** Some float reaches under this height. */
  under(y: number): boolean { return this.floats.some((f) => f.y + f.height > y + EPS); }

  /** The lowest edge of the floats, 0 when there are none. */
  get bottom(): number { return this.floats.reduce((m, f) => Math.max(m, f.y + f.height), 0); }

  /**
   * What the floats take of [left, right] over a height from y: at the left, at the right, and
   * where the first of them ends. `whole`: by their boxes, as another float sees them; a line sees their shape.
   */
  taken(y: number, height: number, left: number, right: number, whole = false): { left: number; right: number; next: number } {
    let l = 0, r = 0, next = Infinity;
    for (const f of this.floats) {
      if (f.both && !whole) continue;
      const top = whole ? f.y : f.from, bottom = f.y + f.height;
      if (top >= y + Math.max(height, EPS * 2) - EPS || bottom <= y + EPS) continue;
      // Out of this place, at the side of it.
      if (f.x >= right - EPS || f.x + f.width <= left + EPS) continue;
      if (f.shape && !whole) {
        const reach = across(f.shape, y, y + Math.max(height, EPS * 2));
        if (!reach) continue;
        // An outline does not reach out of its margin box (CSS Shapes 1, §2).
        if (f.side === 'left') l = Math.max(l, Math.min(reach[1], f.x + f.width) - left); else r = Math.max(r, right - Math.max(reach[0], f.x));
        next = Math.min(next, bottom, y + 1);
        continue;
      }
      const [from, to] = (!whole && f.sides) || [f.x, f.x + f.width];
      if (f.side === 'left') l = Math.max(l, to - left); else r = Math.max(r, right - from);
      next = Math.min(next, bottom);
    }
    return { left: l, right: r, next };
  }

  /** What a line of this height may stand in, from y: one piece, or those at the sides of what has text at both, from the side the text begins at. */
  free(y: number, height: number, left: number, right: number, rtl: boolean): Free {
    const t = this.taken(y, height, left, right), z = y + Math.max(height, EPS * 2);
    let next = t.next, pieces: [number, number][] = [[left + t.left, right - t.right]], split = false;
    for (const f of this.floats) {
      if (!f.both || f.from >= z - EPS || f.y + f.height <= y + EPS || f.x >= right - EPS || f.x + f.width <= left + EPS) continue;
      const reach = f.shape ? across(f.shape, y, z) : f.sides ?? [f.x, f.x + f.width];
      if (!reach || reach[1] <= reach[0]) continue;
      const a = Math.max(reach[0], f.x), b = Math.min(reach[1], f.x + f.width);
      next = Math.min(next, f.y + f.height, f.shape ? y + 1 : Infinity);
      pieces = pieces.flatMap(([p, q]) => (b <= p || a >= q ? [[p, q]] : [[p, a], [b, q]]) as [number, number][]);
      split = true;
    }
    if (split) {
      const wide = pieces.filter(([p, q]) => q - p >= LEAST_BESIDE - 0.5), most = Math.max(...pieces.map(([p, q]) => q - p));
      pieces = wide.length ? wide : [pieces.find(([p, q]) => q - p === most)!];
      pieces.sort((p, q) => (rtl ? q[0] - p[0] : p[0] - q[0]));
    }
    return { pieces: pieces.map(([p, q]) => ({ left: p - left, right: right - q })), next };
  }

  /** The least height, from y down, at which nothing stands between left and right. */
  clear(y: number, left: number, right: number): number {
    for (let t = this.taken(y, 0, left, right, true); t.next < Infinity; t = this.taken(y, 0, left, right, true)) y = t.next;
    return y;
  }

  /** Put a float at its side, as high as it can stand from y down: beside those already there, or under them (CSS 2.1 §9.5.1). */
  place(side: 'left' | 'right', width: number, height: number, seen: Seen, y: number, left: number, right: number): Placed {
    // No higher than one before it.
    for (const f of this.floats) y = Math.max(y, f.y);
    let t = this.taken(y, height, left, right, true);
    while (t.next < Infinity && right - left - t.left - t.right < width - 0.5) { y = t.next; t = this.taken(y, height, left, right, true); }
    const p: Placed = { side, x: side === 'left' ? left + t.left : right - t.right - width, y, width, height, from: y + Math.min(seen.shapeTop ?? 0, height) };
    if (seen.shape) p.shape = seen.shape.map(([a, b]) => [p.x + a, y + b] as const);
    else if (seen.sides) p.sides = [p.x + seen.sides[0], p.x + seen.sides[1]];
    if (seen.both) p.both = true;
    this.floats.push(p);
    return p;
  }
}
