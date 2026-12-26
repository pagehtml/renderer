// A table that asks to be made narrower than the text (`--pagehtml-table-fit: shrink`): what its cells hold, in
// smaller letters and with less room at their sides. The document stays as it is: this is another view of a block.
import { type Block, type BlockFormat, type CellPos, type InlineStyle, withWrap } from '../../document/src/model';

/** What was done to a table: less room at the sides of its cells, and its letters at `scale` of their size. `fits`: it is no wider than the text now. */
export interface Fit { scale: number; fits: boolean }

/** What is left at each side of a cell, px: 1 mm. */
const PAD = 96 / 25.4;

/** The padding of a cell at a side, with its border: as written, or less where its table is made to fit. */
export function sidePad(c: CellPos, side: 'left' | 'right', fit: Fit | null): number {
  const own = side === 'left' ? c.paddingLeft : c.paddingRight;
  return fit ? Math.min(own, PAD + (c.border?.[side]?.width ?? 0)) : own;
}

const looks = new WeakMap<InlineStyle, Map<number, InlineStyle>>();
/** A look at `k` of its size, its line and the space between its letters with it. */
function smaller(s: InlineStyle, k: number): InlineStyle {
  if (k === 1) return s;
  let all = looks.get(s);
  if (!all) looks.set(s, (all = new Map()));
  let to = all.get(k);
  if (!to) {
    to = withWrap({ ...s, key: `${s.key}\u0003${k}`, fontSize: s.fontSize * k, lineHeight: s.lineHeight * k, ...(s.letterSpacing ? { letterSpacing: s.letterSpacing * k } : {}), ...(s.rise ? { rise: s.rise * k } : {}) }, s.wrap);
    all.set(k, to);
  }
  return to;
}

/** The format of a paragraph of the cell: all that is measured with its letters goes with them. Its own frame and padding stay. */
function format(f: BlockFormat, c: CellPos, fit: Fit): BlockFormat {
  const k = fit.scale, at = (n: number | undefined) => (n === undefined ? undefined : n * k);
  // Its insets hold the cell's padding; those of a cell on its side, the padding above and below, which stays.
  const inset = (n: number, side: 'left' | 'right') => {
    const was = !c.turn ? (side === 'left' ? c.paddingLeft : c.paddingRight) : (side === 'left') === (c.turn === 90) ? c.paddingTop : c.paddingBottom;
    const box = f.box?.[side] ?? 0;
    return (c.turn ? was : sidePad(c, side, fit)) + box + (n - was - box) * k;
  };
  const out: BlockFormat = { ...f, base: smaller(f.base, k), lineHeight: f.lineHeight * k, indent: f.indent * k, marginBefore: f.marginBefore * k, marginAfter: f.marginAfter * k, insetLeft: inset(f.insetLeft, 'left'), insetRight: inset(f.insetRight, 'right') };
  if (f.marginBeforeOwn !== undefined) out.marginBeforeOwn = at(f.marginBeforeOwn);
  if (f.markerStyle) out.markerStyle = smaller(f.markerStyle, k);
  if (f.lineMin) out.lineMin = at(f.lineMin);
  if (f.lineFit !== undefined) out.lineFit = at(f.lineFit);
  if (f.lastMin) out.lastMin = at(f.lastMin);
  if (f.lineStep) out.lineStep = at(f.lineStep);
  if (f.spaceMax) out.spaceMax = { word: f.spaceMax.word * k, letter: f.spaceMax.letter * k };
  if (f.opening?.gap !== undefined) out.opening = { ...f.opening, gap: f.opening.gap * k };
  if (f.hyphenLimit?.zone) out.hyphenLimit = { ...f.hyphenLimit, zone: f.hyphenLimit.zone * k };
  if (f.tabStops) out.tabStops = f.tabStops.map((t) => ({ ...t, at: t.at * k }));
  if (f.tabSize !== undefined) out.tabSize = at(f.tabSize);
  return out;
}

/** The block as it stands in a table that was made to fit: the same words in the same cell. */
export const fitted = (b: Block, fit: Fit): Block => ({ ...b, ...(b.format ? { format: format(b.format, b.cell!, fit) } : {}), ...(b.runs ? { runs: b.runs.map((r) => ({ ...r, style: smaller(r.style, fit.scale) })) } : {}) });
