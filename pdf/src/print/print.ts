// A PDF for a printing house: the page in its final size with room around it for what
// is cut off, crop marks, and black that is of the black ink alone. The file says what is printed; what is
// here says how it is handed over.
import { PX_PER_MM } from '../../../document/src/style';
import { type PageSetup } from '../../../document/src/html';
import type { Around } from '../pdf';
import { num } from '../writer';

export interface PrintOptions {
  /** What is printed past the edge of the page, on every side, px. */
  bleed: number;
  /** None of it at the side of the binding: the page grows at the three others. */
  noInnerBleed?: boolean;
  /** Lines at the corners that say where to cut. */
  marks?: boolean;
  /** The least margin at the binding, px, by the number of pages: the first row whose number is not passed. */
  inner?: readonly (readonly [pages: number, px: number])[];
  /** The most pages that are bound. */
  most?: number;
  /** A color profile of the press (an ICC file): the colors are written in its four inks. Without one they are as on the screen. */
  profile?: Uint8Array;
  /** The standard the file says it keeps, PDF/X-4: with a profile only. `date`: when the file was made, for the standard asks for it (ISO 8601). */
  x4?: { date: string };
  /** The most ink in one place, in percents of one ink; 300 when it is not said. */
  ink?: number;
  /** The number of pages is a multiple of this. */
  multiple?: number;
}

const MM = PX_PER_MM;
/** A crop mark starts past what is cut off, and never nearer than this; how long it is; the paper left after it. */
const MARK = { from: 3 * MM, length: 5 * MM, after: 2 * MM, width: 0.25 * 96 / 72 };

/** `right`: a right page, which is bound on its left. */
export function around(p: PrintOptions, right: boolean): Around {
  const b = Math.max(0, p.bleed), bleed = { top: b, right: b, bottom: b, left: b };
  if (p.noInnerBleed) bleed[right ? 'left' : 'right'] = 0;
  const m = Math.max(b, MARK.from) + MARK.length + MARK.after;
  return { bleed, sheet: p.marks ? { top: m, right: m, bottom: m, left: m } : bleed };
}

/** The lines at the corners of a page this big, px from its corner, as a path to stroke. */
export function cropMarks(width: number, height: number, bleed: number): { path: string; width: number } {
  const a = Math.max(bleed, MARK.from), z = a + MARK.length, out: string[] = [];
  const line = (x0: number, y0: number, x1: number, y1: number) => out.push(`${num(x0)} ${num(y0)} m ${num(x1)} ${num(y1)} l`);
  for (const y of [0, height]) { line(-z, y, -a, y); line(width + a, y, width + z, y); }
  for (const x of [0, width]) { line(x, -z, x, -a); line(x, height + a, x, height + z); }
  return { path: out.join(' '), width: MARK.width };
}

/** Where it goes: a printing house, KDP, or no one that asks for more than the page. */
export interface PrintPreset { id: 'house' | 'kdp' | 'final'; options: PrintOptions }
/** What the pages of KDP say of the margin at the binding, read on 23 December 2026. */
const KDP_INNER = ([[150, 9.6], [300, 12.7], [500, 15.9], [700, 19.1], [828, 22.3]] as const).map(([n, mm]) => [n, mm * MM] as const);
export const PRINT_PRESETS: readonly PrintPreset[] = [
  { id: 'house', options: { bleed: 3 * MM, marks: true, inner: [[Infinity, 12 * MM]] } },
  { id: 'kdp', options: { bleed: 3.175 * MM, noInnerBleed: true, inner: KDP_INNER, most: 828 } },
  { id: 'final', options: { bleed: 0 } },
];
/** A preset as it is for this document: a house takes the bleed the document has, and KDP pages of the final size when nothing goes to their edge. */
export function printFor(p: PrintPreset, setup: PageSetup): PrintOptions {
  if (p.id === 'house' && setup.bleed) return { ...p.options, bleed: setup.bleed };
  const colored = [setup.kinds, ...Object.values(setup.named)].some((k) => [k.left, k.right, k.firstLeft, k.firstRight].some((x) => x.background));
  return p.id === 'kdp' && !setup.bleed && !colored ? { ...p.options, bleed: 0 } : { ...p.options };
}
