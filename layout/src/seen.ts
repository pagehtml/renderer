// What of a page is seen, and where, for whoever tells of it in numbers and does not draw it.
import type { Block } from '../../document/src/model';

interface Rect { x: number; y: number; width: number; height: number }
export type Quarter = { deg: number; x: number; y: number } | undefined;
/** Where a rectangle is after a quarter of a turn about a point. */
export function turnedBox(t: Quarter, b: Rect): Rect {
  if (!t || t.deg % 90) return b;
  const a = (t.deg * Math.PI) / 180, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a)), at = (x: number, y: number) => [t.x + (x - t.x) * c - (y - t.y) * s, t.y + (x - t.x) * s + (y - t.y) * c], [p, q] = [at(b.x, b.y), at(b.x + b.width, b.y + b.height)];
  return { x: Math.min(p[0], q[0]), y: Math.min(p[1], q[1]), width: Math.abs(p[0] - q[0]), height: Math.abs(p[1] - q[1]) };
}
/** A line with nothing in it but what floats beside it. */
export const holdsFloats = (b: Block, l: { start: number; end: number }) => l.end > l.start && !!b.runs?.length && [...b.text.slice(l.start, l.end)].every((c, i) => /\s/.test(c) || (c === '\ufffc' && b.runs!.some((r) => r.start === l.start + i && r.image?.float)));
