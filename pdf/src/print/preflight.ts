// What a document has that a printing house would send back ("בדיקה לפני דפוס"): letters
// with no font, pictures of too few pixels, text by the cut, what reaches the edge and not past it, a
// narrow margin at the binding. Of the pages as they are laid out; nothing is changed.
import { GENERIC } from '../../../document/src/fonts';
import { spreadOf, imageInfo, type ImageBox } from '../../../document/src/image';
import { PX_PER_MM } from '../../../document/src/style';
import { readSvg } from '../../../document/src/svg';
import { type InlineImage } from '../../../document/src/model';
import { Geometry, isIgnorable, isMark, marginsOf, turnedPoint, type Layout, type PageTurn, type PageBox, type PlacedLine, type RunningHeads } from '../../../layout/src/index';
import type { Pressed } from './pdf';
import { around, type PrintOptions } from './print';

export interface Finding {
  kind: 'no-font' | 'other-font' | 'image' | 'low-image' | 'near-cut' | 'no-bleed' | 'inner' | 'most' | 'multiple' | 'color' | 'ink' | 'small-color' | 'spread' | 'unequal';
  /** An error is seen in print; a warning may be meant. */
  level: 'error' | 'warning';
  /** The first page it is on, from 0, and on how many it is. */
  page: number;
  pages: number;
  /** What it is, and what it should be: dots in an inch, millimetres, pages, percents of ink, points, or for `no-font` how many letters. */
  value?: number;
  need?: number;
  /** Of `no-font`: the letters. */
  letters?: string;
  /** Of `other-font`: the fonts the document asks for that are not here; its text stands in others. */
  fonts?: string[];
}

/** Fewer dots in an inch than this are seen in print; text nearer to the cut than this may be cut. */
const DPI = 300, NEAR = 5 * PX_PER_MM, NEXT = 0.5;
/** The most ink in one place, in percents of one ink; and the size, pt, under which letters of several inks look torn where the inks do not meet. */
const INK = 300, SMALL = 9;

interface Box { x: number; y: number; width: number; height: number }

export function preflight(layout: Layout, heads: RunningHeads, print: PrintOptions, /** What the PDF has, as it was written (`PdfOptions.pressed`). */ pressed?: Pressed): Finding[] {
  layout.buildAll();
  const found = new Map<Finding['kind'], Finding & { on: Set<number> }>(), letters = new Set<number>(), fonts = new Set<string>();
  /** `worse`: whether the first is worse than the second. */
  const say = (kind: Finding['kind'], level: Finding['level'], page: number, value?: number, need?: number, worse = (a: number, b: number) => a < b) => {
    const has = found.get(kind);
    if (!has) { found.set(kind, { kind, level, page, pages: 1, on: new Set([page]), ...(value === undefined ? {} : { value }), ...(need === undefined ? {} : { need }) }); return; }
    has.on.add(page);
    if (value !== undefined && worse(value, has.value!)) has.value = value;
  };
  const count = layout.pages.length, spreads = new Map<string, { page: number; x: number; y: number; width: number }[]>();

  for (let k = 0; k < count; k++) {
    const pg = layout.pageAt(k), { width: W, height: H } = heads.size(k), { bleed } = around(print, layout.isRight(k));
    /** What has a color or a picture to the edge goes on past it, or a line of paper is left where the cut is a little off. */
    const edge = (b: Box) => {
      const past = { left: -b.x, top: -b.y, right: b.x + b.width - W, bottom: b.y + b.height - H };
      if (past.left > b.width || past.right > b.width || past.top > b.height || past.bottom > b.height) return;
      for (const s of ['left', 'top', 'right', 'bottom'] as const) if (past[s] > -NEXT && past[s] < bleed[s] - NEXT) say('no-bleed', 'warning', k, Math.max(0, past[s]) / PX_PER_MM, print.bleed / PX_PER_MM);
    };
    const picture = (im: InlineImage, box: ImageBox, at: { x: number; y: number }, place: (b: Box) => Box) => {
      // An equation is lines.
      if (im.math) return;
      const src = layout.drawnSrc(im.src), [t, r, b, l] = im.view ?? [0, 0, 0, 0], w = box.image.width, h = box.image.height;
      edge(place({ x: at.x + box.image.x, y: at.y + box.image.y, width: w, height: h }));
      const dots = (url: string, wide: number, high: number) => { const p = imageInfo(url); if (!p.width || !p.height) { say('image', 'error', k); return; } const dpi = Math.min(p.width / wide, p.height / high) * 96; if (dpi < DPI - 1) say('low-image', 'warning', k, dpi, DPI); };
      if (!(w > 0 && h > 0)) return;
      const svg = src.startsWith('data:image/svg+xml') ? readSvg(src) : null;
      if (!svg) { dots(src, w / (1 - l - r), h / (1 - t - b)); return; }
      const by = Math.max(w / Math.max(1, svg.width ?? w), 1e-6);
      for (const it of svg.items) if (it.kind === 'image') dots(it.href, Math.hypot(it.m[0], it.m[1]) * by, Math.hypot(it.m[2], it.m[3]) * by);
    };
    /** One layout on the page: of the text, or of a head. */
    const part = (l: Layout, geo: Geometry, page: number, o: { left: number; top: number }, side?: PageTurn) => {
      const p = l.pageAt(page), t = p.turn;
      const on = (b: Box, turn: PlacedLine['turn']): Box => {
        const q = flat(b, turn);
        if (!side) return q;
        const u = turnedPoint(side, q.x, q.y), v = turnedPoint(side, q.x + q.width, q.y + q.height);
        return { ...q, x: Math.min(u.x, v.x), y: Math.min(u.y, v.y), width: q.height, height: q.width };
      };
      const flat = (b: Box, turn: PlacedLine['turn']): Box => {
        if (!turn) return { ...b, x: o.left + b.x, y: o.top + b.y };
        const a = (turn.deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), at = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => [turn.x + (x - turn.x) * cos - (y - turn.y) * sin, turn.y + (x - turn.x) * sin + (y - turn.y) * cos]);
        const x = Math.min(...at.map((q) => q[0])), y = Math.min(...at.map((q) => q[1]));
        return { x: o.left + x, y: o.top + y, width: Math.max(...at.map((q) => q[0])) - x, height: Math.max(...at.map((q) => q[1])) - y };
      };
      const own = (b: Box) => on(b, t), filled = (b: PageBox) => { if (b.background) edge(own(b)); };
      for (const b of l.boxesOf(p)) filled(b);
      for (const f of l.floatsOf(p)) picture(f.image, f.box, f, own);
      for (const v of l.overlaysOf(page)) {
        const turned = v.turn ? (b: Box) => on(b, { deg: v.turn!, x: v.box.x + v.box.width / 2, y: v.box.y + v.box.height / 2 }) : own;
        if (v.image) picture(v.image.image, v.image.box, v.image, turned);
        for (const b of v.cells) if (b.background) edge(turned(b));
        for (const f of v.inside ?? []) picture(f.image, f.box, f, turned);
      }
      for (const pl of geo.linesOfPage(page)) {
        const b = l.shown(l.doc.indexOf(pl.block)), st = l.style(l.doc.indexOf(pl.block)), size = st.text.size;
        let x0 = Infinity, x1 = -Infinity, n = -2, stack = st.text.stack;
        for (const u of pl.units) {
          const at = b.runs?.findIndex((r) => r.start <= u.start && u.start < r.end) ?? -1, run = b.runs?.[at];
          if (at !== n && !run?.image) {
            n = at;
            stack = (run ? l.resolver!.textStyle(run.style) : st.text).stack;
            const first = (run?.style ?? b.format?.base)?.fontFamily[0];
            if (first && !GENERIC.has(first.toLowerCase()) && !l.resolver!.fonts.has(first)) { fonts.add(first); say('other-font', 'error', k); }
          }
          if (run?.image) {
            const size = l.paragraph(l.doc.indexOf(pl.block), pl.dx).runs?.[at]?.style.image;
            if (size && !size.float) picture(run.image, size.box ?? { width: size.width, height: size.height, image: { x: 0, y: 0, width: size.width, height: size.height } }, { x: u.x, y: pl.y + pl.baseline - size.height }, (q) => on(q, pl.turn));
            continue;
          }
          // A letter with no font has no width.
          if (u.space) continue;
          if (u.width > 0) { x0 = Math.min(x0, u.x); x1 = Math.max(x1, u.x + u.width); }
          for (const ch of b.text.slice(u.start, u.end)) {
            const cp = ch.codePointAt(0)!;
            if (cp > 0x20 && !isIgnorable(cp) && stack.faceOf(cp) < 0 && !(isMark(cp) && stack.faces.some((f) => f.covers.has(cp)))) { letters.add(cp); say('no-font', 'error', k); }
          }
        }
        if (x1 > x0) near(on({ x: x0, y: pl.y + pl.baseline - size * 0.75, width: x1 - x0, height: size }, pl.turn));
      }
    };
    /** Letters by the cut. Text past the edge is by it too; a picture there is not text. */
    const near = (b: Box) => { const d = Math.min(b.x, b.y, W - b.x - b.width, H - b.y - b.height); if (d < NEAR - 0.01) say('near-cut', 'warning', k, d / PX_PER_MM, NEAR / PX_PER_MM); };
    for (const o of pg.blank ? [] : layout.overlaysOf(k)) {
      const name = o.image && spreadOf(o.image.image), paper = name && layout.paperOf(k).page;
      if (name && paper) spreads.set(name, [...(spreads.get(name) ?? []), { page: k, x: o.box.x - paper.x, y: o.box.y - paper.y, width: paper.width }]);
    }
    if (!pg.blank) part(layout, new Geometry(layout), k, heads.contentOrigin(k), heads.turn(k));
    for (const e of heads.elements(k)) part(e.layout, e.geo, 0, { left: e.x, top: e.y }, e.turn);
    for (const b of heads.boxes(k)) if (b.text.trim()) { const y = b.top + b.baseline - b.style.fontSize * 0.75, u = turnedPoint(b.turn, b.x, y), v = turnedPoint(b.turn, b.x + b.width, y + b.style.fontSize); near({ x: Math.min(u.x, v.x), y: Math.min(u.y, v.y), width: Math.abs(u.x - v.x), height: Math.abs(u.y - v.y) }); }
    if (print.inner && !pg.blank) {
      const need = (print.inner.find(([n]) => count <= n) ?? print.inner[print.inner.length - 1])[1], has = marginsOf(heads.kind(k))[layout.isRight(k) ? 'left' : 'right'];
      if (has < need - 0.05) say('inner', 'warning', k, has / PX_PER_MM, need / PX_PER_MM);
    }
  }
  // A picture over two pages goes on in the second from where the first ends, and the two are open together.
  for (const s of spreads.values()) for (const a of s) {
    const right = layout.isRight(a.page), b = s.find((x) => x !== a);
    if (!b || b.page !== layout.facing(a.page) || Math.abs(right ? b.x - b.width - a.x : a.x - a.width - b.x) > 1 || Math.abs(a.y - b.y) > 1) say('spread', 'error', a.page);
  }
  // Two open pages the document asks to end at one height, and that found no way to.
  for (const u of layout.unbalanced()) say('unequal', 'warning', u.pages[0], u.lines, undefined, (a, b) => a > b);
  if (letters.size) { const f = found.get('no-font')!; f.value = letters.size; f.letters = String.fromCodePoint(...[...letters].slice(0, 20)); }
  if (fonts.size) found.get('other-font')!.fonts = [...fonts];
  if (print.most && count > print.most) say('most', 'error', 0, count, print.most);
  if (print.multiple && print.multiple > 1 && count % print.multiple) say('multiple', 'warning', count - 1, count, print.multiple);
  const pages = <T,>(m: ReadonlyMap<number, T> | undefined) => [...(m ?? [])].sort(([a], [b]) => a - b), most = print.ink ?? INK;
  if (!print.profile) for (const k of [...(pressed?.colored ?? [])].sort((a, b) => a - b)) say('color', 'warning', k);
  for (const [k, v] of pages(pressed?.ink)) if (Math.round(v * 100) > most) say('ink', 'warning', k, Math.round(v * 100), most, (a, b) => a > b);
  for (const [k, px] of pages(pressed?.small)) if (px * 0.75 < SMALL - 0.01) say('small-color', 'warning', k, px * 0.75, SMALL);
  return [...found.values()].map(({ on, ...f }) => ({ ...f, pages: on.size })).sort((a, b) => (a.level === b.level ? a.page - b.page : a.level === 'error' ? -1 : 1));
}
