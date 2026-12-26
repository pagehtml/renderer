// A PDF of the layout's pages: the glyphs the engine shaped, each where the engine placed
// it, with nothing measured again. What a page holds is what `render` draws in the
// browser: the lines of the text and of the notes, the list markers, the margin boxes,
// and the line above the notes. On top of it: the fonts embedded (only the glyphs in use),
// bookmarks from the headings, and links from page references and note calls.
import { commentsAt } from '../../document/src/review';
import { hrefIn } from '../../document/src/marks';
import { borderArt } from '../../document/src/borderart';
import { linesDrawn, noteOf, type CellBorder, type InlineImage, type InlineStyle, type Sides } from '../../document/src/model';
import { linesOf, shadowsOf, type TextLine } from '../../document/src/letters';
import { readSvg, svgFit } from '../../document/src/svg';
import { saidOf, type ImageBox } from '../../document/src/image';
import {
  contextScript, emphasisOf, readingsAt, framesOf, shiftOf, extents, Geometry, visualPieces, NOTE_AREA, pageOfTarget, anchorsOf, isIgnorable as isIgnorableChar,
  CARDS, type Cards, type PageBox, type Glyph, type Layout, type PlacedBox, type PlacedLine, type RunningHeads, type TextStyle,
  leaderAt, markerAt, HYPHEN,
  marginsOf, turnedPoint, type PageTurn,
} from '../../layout/src/index';
import { parseColor, type Rgb } from './color';
import { Fonts } from './fonts';
import { Images, placeImage } from './images';
import { Inks } from './ink';
import type { Subsetter } from './subset';
import { name, num, PdfWriter, Ref, Str, type Value, Raw } from './writer';

export interface PdfOptions {
  /** The page setup and margin boxes (RunningHeads over the document's PageSetup). */
  heads: RunningHeads;
  /** Bookmarks from h1–h6 (default on). */
  bookmarks?: boolean;
  /** Links from page references and note calls (default on). */
  links?: boolean;
  /** Cut fonts down to the glyphs in use. Without one, each face is embedded whole. */
  subset?: Subsetter;
  title?: string;
  /** Comments beside the text: each page is drawn smaller, with room for them on its side. */
  cards?: Cards;
  /** The document's language (BCP 47), for the catalog. */
  lang?: string;
  /** The program the PDF says it was made with. */
  producer?: string;
}

export interface Sides4 { top: number; right: number; bottom: number; left: number }
/** What each side of a page has around it, px: what is drawn past its edge, and how far the sheet goes. */
export interface Around { bleed: Sides4; sheet: Sides4 }
/** How a PDF is handed over when it is not for a screen: what goes around each page, how colors are written, and what the file says of itself. */
export interface Handover {
  inks: Inks;
  /** Page k begins. */
  around(k: number): Around;
  /** Lines around a page of this size, as a path to stroke, px from its corner. */
  marks?(width: number, height: number): { path: string; width: number };
  /** What each page says more. */
  page?: Record<string, Value>;
  /** Page k was written. */
  done(k: number): void;
  /** What the file says more: in its catalog, in what it says of itself, and its version. */
  file?(pdf: PdfWriter): { catalog: Record<string, Value>; info: Record<string, Value>; version: string };
}

/** CSS px to PDF points. */
const PT = 72 / 96;
const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

export function writePdf(layout: Layout, opts: PdfOptions, over?: Handover): Uint8Array {
  const { heads } = opts;
  const resolver = layout.resolver;
  if (!resolver) throw new Error('writePdf: the layout has no style resolver (a document in the format)');
  const pdf = new PdfWriter();
  const fonts = new Fonts(pdf);
  const images = new Images(pdf, over?.inks ?? new Inks());
  const words: Words = { of: new WeakMap(), held: 0 };
  // Answers where a line is. The lines of a page are placed by a Geometry of its own, let go
  // with the page: one for all would hold every line of a long book.
  const places = new Geometry(layout);
  const doc = layout.doc;
  const noteBlocks = new Map<string, number>();
  for (const b of doc.blocks) { const id = noteOf(b); if (id !== undefined && !noteBlocks.has(id)) noteBlocks.set(id, b.id); }
  layout.buildAll();
  const { cards } = opts, sheets = Math.max(layout.pages.length, cards?.count ?? 0);
  const pageRefs = Array.from({ length: sheets }, () => pdf.alloc());
  /** How much smaller page k is drawn, and where: from the top, beside its comments. */
  const seen = (k: number) => { const { width: W, height: H } = heads.size(Math.min(k, layout.pages.length - 1)), room = cards ? CARDS.width + 2 * CARDS.edge : 0, s = W / (W + room); return { W, H, s, room, x: cards?.side === 'left' ? room * s : 0 }; };
  const pagesRef = pdf.alloc();
  const resourcesRef = pdf.alloc();
  const anchors = anchorsOf(layout);

  /** Where a block's line is on the PDF page: page index and its top, px from the page's top. */
  const lineTop = (block: number, line: number) => {
    const { page, y } = places.topOfLine(block, line);
    const top = heads.turn(page) ? Math.min(heads.onPage(page, 0, y).y, heads.onPage(page, layout.contentWidth(page), y).y) : heads.contentOrigin(page).top + y;
    return { page, top };
  };
  const dest = (page: number, top: number): Value => [pageRefs[page], name('XYZ'), null, Number(num((heads.size(page).height - top * seen(page).s) * PT, 2)), null];

  layout.pages.forEach((pg, k) => {
    const o = heads.contentOrigin(k), { width: W, height: H } = heads.size(k), side = heads.turn(k);
    /** What is written with the text of a page on its side, turned with it. */
    const beside = (t: PageTurn | undefined, draw: () => void) => (t ? turned(c, t.deg, t.x, t.y, draw) : draw());
    const c = new Content(fonts, layout, images, words);
    const annots: Value[] = [];
    // Page px, y down, from the page's top left corner.
    const out = over?.around(k), sheet = out?.sheet ?? NONE, bleed = out?.bleed ?? NONE;
    c.op(`${num(PT)} 0 0 ${num(-PT)} ${num(sheet.left * PT)} ${num((H + sheet.bottom) * PT)} cm`);
    // Nothing of the page is past what is cut off.
    if (out) c.op(`q ${num(-bleed.left)} ${num(-bleed.top)} ${num(W + bleed.left + bleed.right)} ${num(H + bleed.top + bleed.bottom)} re W n`);
    const small = seen(k);
    if (cards) c.op(`q ${num(small.s, 6)} 0 0 ${num(small.s, 6)} ${num(small.x)} 0 cm`);
    const paper = heads.paper(k), rgb = paper && parseColor(paper), frame = heads.frame(k);
    if (rgb) c.area(rgb, `${num(-bleed.left)} ${num(-bleed.top)} ${num(W + bleed.left + bleed.right)} ${num(H + bleed.top + bleed.bottom)} re f`);
    if (frame) {
      const art = Object.values(frame.border ?? {}).some((s) => s.art);
      drawCell(c, art ? { ...frame, border: Object.fromEntries(Object.entries(frame.border!).filter(([, s]) => !s.art)) } : frame, 0, 0);
      if (art) for (const p of borderArt(frame.border!, frame.width, frame.height)) { const ink = parseColor(p.color); if (ink) c.area(ink, `${p.steps.map((t) => (t[0] === 'Z' ? 'h' : `${t.slice(1).map((v, i) => num((v as number) + (i % 2 ? frame.y : frame.x))).join(' ')} ${{ M: 'm', L: 'l', C: 'c' }[t[0]]}`)).join(' ')} f`); }
    }
    for (const box of heads.boxes(k)) beside(box.turn, () => drawBox(c, layout, box, resolver.textStyle(box.style)));
    for (const e of heads.elements(k)) beside(e.turn, () => {
      const lines = e.geo.linesOfPage(0);
      drawPlaced(c, e.geo, e.layout, 0, lines, e.x, e.y, true);
      for (const cp of e.layout.boxesOf(e.layout.pages[0])) drawCell(c, cp, e.x, e.y);
      for (const f of e.layout.floatsOf(e.layout.pages[0])) drawImage(c, f.image, f.box, e.x + f.x, e.y + f.y);
      for (const pl of lines) if (!pl.over) drawLine(c, e.geo, e.layout, pl, e.x, e.y);
      drawPlaced(c, e.geo, e.layout, 0, lines, e.x, e.y, false);
    });
    if (!pg.blank) {
      // The page of a table on its side is drawn straight, and turned whole.
      const { turn } = pg, geo = new Geometry(layout), lines: PlacedLine[] = turn ? geo.linesOfPage(k).map(({ turn: _t, ...l }) => l) : geo.linesOfPage(k);
      const whole = (draw: () => void) => (turn ? turned(c, turn.deg, o.left + turn.x, o.top + turn.y, draw) : draw());
      beside(side, () => whole(() => {
      drawPlaced(c, geo, layout, k, lines, o.left, o.top, true);
      // Table cells' and paragraphs' backgrounds and borders, under the text, as on the screen.
      for (const cp of layout.boxesOf(pg)) drawCell(c, cp, o.left, o.top);
      for (const f of layout.floatsOf(pg)) drawImage(c, f.image, f.box, o.left + f.x, o.top + f.y);
      // The text a comment beside the page speaks of.
      if (cards) for (const pl of lines) for (const r of doc.get(pl.block).runs ?? []) {
        if (pl.over || pl.turn || r.end <= pl.line.start || r.start >= pl.line.end || !commentsAt(r.style).some((id) => cards.has(id))) continue;
        for (const u of pl.units) if (u.start < r.end && u.end > r.start) c.area({ r: 1, g: 0.804, b: 0.157, a: 0.36 }, `${num(o.left + u.x)} ${num(o.top + pl.y)} ${num(u.width)} ${num(pl.height)} re f`);
      }
      for (const pl of lines) {
        if (!pl.over) drawLine(c, geo, layout, pl, o.left, o.top);
        if (opts.links !== false) annots.push(...linksOf(layout, turn ? { ...pl, turn } : pl, o, H, side, (target) => {
          if (target.kind === 'ref') { const p = pageOfTarget(layout, target.id, anchors, places); if (p === undefined) return null; const a = anchors.get(target.id)!; const lines = layout.lines(doc.indexOf(a.block)); let li = lines.findIndex((l, i) => a.offset < (lines[i + 1]?.start ?? Infinity)); if (li < 0) li = lines.length - 1; return dest(p, lineTop(a.block, Math.max(0, li)).top); }
          const nb = noteBlocks.get(target.id);
          if (nb === undefined) return null;
          const t = lineTop(nb, 0);
          return dest(t.page, t.top);
        }));
      }
      drawPlaced(c, geo, layout, k, lines, o.left, o.top, false);
      const own = layout.noteRules(k);
      if (own) for (const b of own) drawCell(c, b, o.left, o.top);
      else if (pg.noteRule !== undefined && pg.notes?.length) {
        const across = turn?.width ?? layout.contentWidth(k), w = across * NOTE_AREA.ruleWidth;
        const rtl = doc.get(pg.notes[0].block).dir === 'rtl';
        c.fill({ r: 0, g: 0, b: 0 });
        c.op(`${num(o.left + (rtl ? across - w : 0))} ${num(o.top + pg.noteRule)} ${num(w)} ${num(NOTE_AREA.rule)} re f`);
      }
      }));
    }
    if (cards) { drawCards(c, cards, k, heads, W); c.op('Q'); for (const a of annots) placed(a, small, H); }
    over?.done(k);
    if (out) { c.op('Q'); const m = over?.marks?.(W, H); if (m) c.stroke({ r: 0, g: 0, b: 0 }, m.width, m.path); }
    const contents = pdf.stream({}, c.finish()), pt = (v: number) => Number(num(v * PT, 3));
    pdf.add({
      ...over?.page,
      Type: name('Page'), Parent: pagesRef, MediaBox: [0, 0, pt(sheet.left + W + sheet.right), pt(sheet.top + H + sheet.bottom)],
      ...(out ? { BleedBox: [pt(sheet.left - bleed.left), pt(sheet.bottom - bleed.bottom), pt(sheet.left + W + bleed.right), pt(sheet.bottom + H + bleed.top)], TrimBox: [pt(sheet.left), pt(sheet.bottom), pt(sheet.left + W), pt(sheet.bottom + H)] } : {}),
      Resources: resourcesRef, Contents: contents, Annots: annots.length ? annots : undefined,
    }, pageRefs[k]);
  });

  // Comments no page had room for.
  for (let k = layout.pages.length; cards && k < sheets; k++) {
    const { W, H, s, x } = seen(k), c = new Content(fonts, cards.text, images, words);
    c.op(`${num(PT)} 0 0 ${num(-PT)} 0 ${num(H * PT)} cm`);
    c.op(`q ${num(s, 6)} 0 0 ${num(s, 6)} ${num(x)} 0 cm`);
    drawCards(c, cards, k, heads, W);
    c.op('Q');
    pdf.add({ Type: name('Page'), Parent: pagesRef, MediaBox: [0, 0, Number(num(W * PT, 3)), Number(num(H * PT, 3))], Resources: resourcesRef, Contents: pdf.stream({}, c.finish()) }, pageRefs[k]);
  }

  fonts.finish(opts.subset);
  const pictures = images.resources(), shapes = fonts.shapes(), xobjects = pictures || Object.keys(shapes).length ? { ...pictures, ...shapes } : undefined, states = images.states();
  pdf.add({ Font: fonts.resources(), XObject: xobjects, ExtGState: states, ProcSet: xobjects ? [name('PDF'), name('Text'), name('ImageB'), name('ImageC')] : [name('PDF'), name('Text')] }, resourcesRef);
  pdf.add({ Type: name('Pages'), Kids: pageRefs, Count: pageRefs.length }, pagesRef);

  const outlines = opts.bookmarks !== false ? writeOutlines(pdf, layout, (b) => { const t = lineTop(b, 0); return dest(t.page, t.top); }) : undefined;
  const rtl = heads.setup.direction === 'rtl';
  const file = over?.file?.(pdf);
  const catalog = pdf.add({
    Type: name('Catalog'), ...file?.catalog, Pages: pagesRef, Outlines: outlines, PageMode: outlines ? name('UseOutlines') : undefined,
    Lang: opts.lang ? new Str(opts.lang) : undefined,
    ViewerPreferences: { Direction: name(rtl ? 'R2L' : 'L2R'), DisplayDocTitle: opts.title ? true : undefined },
  });
  const info = pdf.add({ Producer: opts.producer ? new Str(opts.producer) : undefined, Title: opts.title ? new Str(opts.title) : undefined, ...file?.info });
  return pdf.finish(catalog, info, file?.version);
}

/** The cards of the comments beside page k, in its px: the column starts past the page's edge. */
function drawCards(c: Content, cards: Cards, k: number, heads: RunningHeads, W: number) {
  const left = cards.side === 'left', at = Math.min(k, cards.main.pages.length - 1), x0 = left ? -CARDS.width - 2 * CARDS.edge : W, H = heads.size(at).height;
  c.area({ r: 0.957, g: 0.961, b: 0.969 }, `${num(x0)} 0 ${num(CARDS.width + 2 * CARDS.edge)} ${num(H * (W + CARDS.width + 2 * CARDS.edge) / W)} re f`);
  for (const d of cards.on(k)) {
    const rgb = parseColor(d.color) ?? { r: 0, g: 0, b: 0 }, x = x0 + CARDS.edge, edge = left ? 0 : W, out = left ? -1 : 1;
    if (d.line !== undefined) {
      const m = marginsOf(heads.kind(at)), text = left ? m.left : heads.size(at).width - m.right, mid = edge + (out * CARDS.edge) / 2, y = d.y + 10;
      c.dashed(rgb, 0.75, 'dotted', [[text, d.line, mid, d.line], ...(Math.abs(y - d.line) > 0.5 ? [[mid, d.line, mid, y] as [number, number, number, number]] : []), [mid, y, edge + out * CARDS.edge, y]]);
    }
    const line = { width: 0.75, color: '#c9ced6' }, own = { width: 3, color: d.color };
    c.area({ r: 1, g: 1, b: 1 }, `${num(x)} ${num(d.y)} ${num(d.width)} ${num(d.height)} re f`);
    sides(c, { top: line, bottom: line, left: left ? line : own, right: left ? own : line }, x, d.y, d.width, d.height);
    const e = d.element, ex = x + CARDS.pad + (left ? 1 : 4);
    for (const pl of e.geo.linesOfPage(0)) drawLine(c, e.geo, e.layout, pl, ex, e.y);
  }
}
/** A link of a page that is drawn smaller. */
function placed(a: Value, { s, x }: { s: number; x: number }, H: number) {
  const r = (a as { Rect?: number[] }).Rect;
  if (r) (a as { Rect: number[] }).Rect = [r[0] * s + x * PT, H * PT - (H * PT - r[1]) * s, r[2] * s + x * PT, H * PT - (H * PT - r[3]) * s].map((n) => Number(num(n, 2)));
}

/** One line of the text or of a note: backgrounds, the marker, the glyphs, then the decorations. */
function drawLine(c: Content, geo: Geometry, layout: Layout, pl: PlacedLine, left: number, top: number) {
  // A cell's lines on their side; a turned box is turned as a whole.
  if (pl.turn && !pl.over) { const { turn: t, ...flat } = pl; turned(c, t.deg, left + t.x, top + t.y, () => drawLine(c, geo, layout, flat, left, top)); return; }
  // In a box that cuts what goes past it.
  if (pl.seen === 0) return;
  if (pl.seen !== undefined) { const { seen, ...whole } = pl; c.apart(() => { c.op(`0 ${num(top + pl.y - 99)} 9999 ${num(99 + seen)} re W n`); drawLine(c, geo, layout, whole, left, top); }); return; }
  const doc = layout.doc;
  const b = layout.shown(doc.indexOf(pl.block));
  const bi = doc.indexOf(pl.block);
  const st = layout.style(bi);
  const base = top + pl.y + pl.baseline;
  const pieces = geo.piecesOf(pl);
  // A piece of only direction marks and points (Word writes a holam after a mark, which
  // gives the point a level of its own) is drawn with the word before it, in its style:
  // alone, readers would put the point at the other end of the word.
  for (let i = pieces.length - 1; i > 0; i--) {
    const p = pieces[i], q = pieces[i - 1];
    if (p.space || q.space || q.end !== p.start || !/^[\p{M}\p{Cf}]+$/u.test(b.text.slice(p.start, p.end))) continue;
    pieces.splice(i - 1, 2, { ...q, end: p.end, x: Math.min(p.x, q.x), width: Math.max(p.x + p.width, q.x + q.width) - Math.min(p.x, q.x) });
  }
  const runOf = (at: number) => b.runs?.find((r) => r.start <= at && at < r.end);
  // Backgrounds under everything (CSS 2.1, Appendix E: inline backgrounds before the text).
  for (const p of pieces) {
    const s = runOf(p.start)?.style;
    const bg = s && parseColor(s.backgroundColor);
    if (!bg || !s || !p.width) continue;
    const e = extents(p.style);
    const y = base - shiftOf(s, st.text.size);
    c.area(bg, `${num(left + p.x)} ${num(y - e.asc)} ${num(p.width)} ${num(e.asc + e.desc)} re f`);
  }
  // The list marker, at the place the engine gives it, in the block's font or its own. The number goes
  // in its own direction, and what is around it in the block's, as a browser orders a ::marker (UAX #9).
  const mark = markerAt(layout, pl);
  if (mark) {
    const look = b.format?.markerStyle ?? b.format?.base;
    let x = left + mark.x;
    // A letter and the sign after it each in its own place, and written in the order they are read.
    const parts: { at: number; text: string; own: boolean; x: number }[] = [];
    for (const p of visualPieces(mark.text, b.dir)) {
      const split = [...mark.text.slice(p.start, p.end).matchAll(/\p{P}+|\P{P}+/gu)];
      for (const t of p.rtl ? split.reverse() : split) {
        parts.push({ at: p.start + t.index, text: t[0], own: /[\u05d0-\u05ea]/.test(t[0]) || (p.rtl && !/[\da-z]/i.test(t[0])), x });
        x += layout.shaper.width(t[0], mark.style);
      }
    }
    for (const t of parts.sort((q, r) => q.at - r.at)) c.text(t.text, 0, t.text.length, mark.style, null, t.x, base, look, t.own, t.own ? 'rtl' : 'ltr');
  }
  // Shadows under all the text of the line, as a browser draws those of one element.
  const isRtl = (p: { start: number }) => pl.units.find((u) => u.start === p.start)?.rtl ?? b.dir === 'rtl';
  const drawn = inPhrases(c, pieces.map((p) => {
    const run = runOf(p.start);
    return { p, x: p.x, width: p.width, rtl: isRtl(p), space: !!p.space && !p.said, text: b.text.slice(p.start, p.end), key: `${run ? shiftOf(run.style, st.text.size) : 0}`, style: p.style, ctx: p.space ? null : contextScript(b.text, p.start), alone: !!(p.said || run?.image || b.text[p.start] === '\t') };
  }));
  for (const layer of b.runs?.some((r) => r.style.shadow && r.start < pl.line.end && r.end > pl.line.start) ? (['under', 'text'] as const) : (['text'] as const)) for (const { p, silent } of drawn) {
    if (silent) continue;
    const run = runOf(p.start), s = run?.style;
    if (layer === 'under' && (!s?.shadow || run?.image || b.text[p.start] === '\t')) continue;
    const y = base - (s ? shiftOf(s, st.text.size) : 0);
    // An image: at the size the layout gave it, its bottom on the baseline.
    if (run?.image && p.style.image?.float) continue;
    if (run?.image && p.style.image?.box) { drawImage(c, run.image, p.style.image.box, left + p.x, y - p.style.image.height); continue; }
    if (run?.image?.math && p.style.image) {
      const im = p.style.image, o = im.pad ?? 0;
      if (im.src) drawPicture(c, im.src, left + p.x - o, y - im.height + (im.depth ?? 0) - o, im.width + 2 * o, im.height + 2 * o);
      continue;
    }
    if (run?.image && p.style.image) {
      drawPicture(c, run.image.src, left + p.x, y - p.style.image.height, p.style.image.width, p.style.image.height);
      continue;
    }
    if (b.text[p.start] === '\t') {
      const fill = leaderAt(layout, pl, p.start);
      if (fill) c.text(fill.text, 0, fill.text.length, p.style, null, left + fill.x, y, s, false, 'ltr');
      continue;
    }
    const rtl = isRtl(p);
    // A piece is one bidi level: its runs go in its direction.
    if (p.said) { c.text(p.said, 0, p.said.length, p.style, null, left + p.x, y, s, rtl, rtl ? 'rtl' : 'ltr', true, layer); continue; }
    c.text(b.text, p.start, p.end, p.style, p.space ? null : contextScript(b.text, p.start), left + p.x, y, s, rtl, rtl ? 'rtl' : 'ltr', false, layer);
  }
  const last = pl.hyphen && pieces[pieces.length - 1];
  if (last) { const s = runOf(last.start)?.style; c.text(HYPHEN, 0, 1, last.style, null, left + pl.hyphen!.x, base - (s ? shiftOf(s, st.text.size) : 0), s, false, 'ltr'); }
  for (const r of readingsAt(layout, pl)) c.text(r.text, 0, r.text.length, r.style, null, left + r.x, top + pl.y + r.y, r.look, r.rtl, r.rtl ? 'rtl' : 'ltr');
  const marks = emphasisOf(layout, pl);
  if (marks) drawPicture(c, marks.src, left + marks.x, top + pl.y + marks.y, marks.width, marks.height);
  for (const f of framesOf(layout, pl)) { const w = f.line.width; sides(c, { top: f.line, right: f.line, bottom: f.line, left: f.line }, left + f.x - w, top + pl.y + f.y - w, f.width + 2 * w, f.height + 2 * w); }
  // Underline and line-through, from the metrics of the run's first font (as browsers draw them).
  const lined: { from: number; to: number; y: number; thick: number; color: Rgb; line: TextLine }[] = [];
  for (const p of pieces) {
    const s = runOf(p.start)?.style;
    const lines = s && linesOf(linesDrawn(s, b.cell));
    if (!s || !lines?.length || !p.width) continue;
    const face = p.style.stack.faces[0];
    if (!face) continue;
    const m = c.fonts.info(face);
    const k = p.style.size / face.upem;
    const y = base - shiftOf(s, st.text.size);
    for (const line of lines) {
      if (line.words && (p.space || b.text[p.start] === '\t')) continue;
      const own = line.line === 'underline' ? [m.underlinePosition, m.underlineThickness] : [m.strikeoutPosition, m.strikeoutSize];
      const thick = line.thick ? line.thick * p.style.size : own[1] * k;
      lined.push({ from: left + p.x, to: left + p.x + p.width, y: y - own[0] * k, thick, color: parseColor(line.color) ?? parseColor(s.color) ?? { r: 0, g: 0, b: 0 }, line });
    }
  }
  // A line of dots or waves goes on from one word to the next.
  lined.sort((p, q) => p.y - q.y || p.from - q.from);
  for (let i = 0; i < lined.length; i++) {
    const l = lined[i];
    while (i + 1 < lined.length) {
      const n = lined[i + 1];
      if (n.y !== l.y || n.line !== l.line || n.thick !== l.thick || Math.abs(n.from - l.to) > 0.05 || n.color.r !== l.color.r || n.color.g !== l.color.g || n.color.b !== l.color.b) break;
      l.to = n.to; i++;
    }
    textLine(c, l);
  }
}

/** A line under text or through it, `y` its middle: as wide as browsers draw it, in its style. */
function textLine(c: Content, { from, to, y, thick: t, color, line }: { from: number; to: number; y: number; thick: number; color: Rgb; line: TextLine }) {
  const bar = (at: number) => c.area(color, `${num(from)} ${num(at - t / 2)} ${num(to - from)} ${num(t)} re f`);
  if (line.style === 'double') { bar(y); bar(line.line === 'underline' ? y + 2 * t : y - 2 * t); return; }
  if (line.style === 'dotted' || line.style === 'dashed') { c.dashed(color, t, line.style, [[from, y, to, y]]); return; }
  if (line.style === 'wavy') {
    // A wave of two curves, as high as two of the line, from side to side.
    const step = 2 * Math.max(t, 1) + 1, h = 1.5 * Math.max(t, 1), mid = y + h;
    const ops = [`${num(from)} ${num(mid)} m`];
    for (let x = from, up = true; x < to - 0.01; x += step, up = !up) { const z = Math.min(to, x + step), cx = (x + z) / 2, cy = up ? mid - h : mid + h; ops.push(`${num(cx)} ${num(cy)} ${num(cx)} ${num(cy)} ${num(z)} ${num(mid)} c`); }
    c.stroke(color, t, ops.join(' '));
    return;
  }
  bar(y);
}

/**
 * The background, then the borders, of a table cell or a paragraph: each side a quadrilateral from the outer
 * corners to the inner ones, so two sides meet on the diagonal, as browsers draw them. A
 * side the page cuts is open.
 */
/** What `draw` puts, turned about a point. */
function turned(c: Content, deg: number, x: number, y: number, draw: () => void) {
  const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  c.apart(() => { c.op(`${num(cos, 6)} ${num(sin, 6)} ${num(-sin, 6)} ${num(cos, 6)} ${num(x - cos * x + sin * y)} ${num(y - sin * x - cos * y)} cm`); draw(); });
}

/** What is put on the page behind its text, or over it: a box with its lines, turned as a whole. */
function drawPlaced(c: Content, geo: Geometry, layout: Layout, k: number, lines: PlacedLine[], left: number, top: number, behind: boolean) {
  for (const o of layout.overlaysOf(k)) {
    if (o.z < 0 !== behind) continue;
    if (o.image) { drawImage(c, o.image.image, o.image.box, left + o.image.x, top + o.image.y); continue; }
    const draw = () => {
      for (const cp of o.cells) drawCell(c, cp, left, top);
      for (const f of o.inside ?? []) drawImage(c, f.image, f.box, left + f.x, top + f.y);
      for (const pl of lines) if (pl.over === o.table) drawLine(c, geo, layout, pl, left, top);
    };
    if (o.turn) turned(c, o.turn, left + o.box.x + o.box.width / 2, top + o.box.y + o.box.height / 2, draw); else draw();
  }
}

/** A picture at its size: one of pixels, or a drawing, which goes in as lines and curves. */
function drawPicture(c: Content, src: string, x: number, y: number, w: number, h: number, fade = 1) {
  src = c.drawnSrc(src);
  const s = src.startsWith('data:image/svg+xml') ? readSvg(src) : null;
  if (!s) { const im = c.images.get(src); if (im) c.op(placeImage(im, x, y, w, h)); return; }
  const m = svgFit(s, w, h), mm = (a: readonly number[]) => a.map((n) => num(n, 6)).join(' ');
  c.apart(() => {
    c.op(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re W n`);
    c.op(`${mm([m[0], m[1], m[2], m[3], x + m[4], y + m[5]])} cm`);
    for (const it of s.items) {
      // Its unit square goes where the matrix says, its top at 0.
      if (it.kind === 'image') { const im = c.images.get(it.href); if (im) c.op(`q ${mm(it.m)} cm ${placeImage(im, 0, 0, 1, 1)} Q`); continue; }
      if (it.kind === 'text') continue;
      const fill = parseColor(it.fill ?? undefined), stroke = it.width > 0 ? parseColor(it.stroke ?? undefined) : null;
      if (!fill && !stroke) continue;
      const path = it.steps.map((t) => (t[0] === 'Z' ? 'h' : `${t.slice(1).map((n) => num(n as number)).join(' ')} ${{ M: 'm', L: 'l', C: 'c' }[t[0]]}`)).join(' ');
      const see = it.fillOpacity < 1 || it.strokeOpacity < 1 ? `/${c.images.state(it.fillOpacity * fade, it.strokeOpacity * fade)} gs ` : '', { inks } = c.images;
      const line = stroke ? `${inks.stroke(stroke)} ${num(it.width)} w ${{ butt: 0, round: 1, square: 2 }[it.cap]} J ${{ miter: 0, round: 1, bevel: 2 }[it.join]} j 4 M ${it.dash ? `[${it.dash.map((n) => num(n)).join(' ')}] 0 d ` : ''}` : '';
      c.op(`q ${see}${fill ? `${inks.fill(fill)} ` : ''}${line}${path} ${fill && stroke ? 'B' : fill ? 'f' : 'S'}${fill && it.evenOdd ? '*' : ''} Q`);
    }
  });
}

/** An image in its box: turned about the middle of its border box, cut to its frame, its border over it. */
function drawImage(c: Content, im: InlineImage, box: ImageBox, x: number, y: number) {
  const b = im.border ?? {}, w = (k: keyof Sides) => b[k]?.width ?? 0;
  const at = { x: x + box.image.x, y: y + box.image.y, width: box.image.width, height: box.image.height };
  const bx = at.x - w('left'), by = at.y - w('top'), bw = at.width + w('left') + w('right'), bh = at.height + w('top') + w('bottom');
  const a = ((im.rotate ?? 0) * Math.PI) / 180, sx = im.mirror?.x ? -1 : 1, sy = im.mirror?.y ? -1 : 1, turned = a !== 0 || sx < 0 || sy < 0;
  c.apart(() => {
    if (im.fade !== undefined) c.op(`/${c.images.state(im.fade, im.fade)} gs`);
    if (turned) {
      const cx = bx + bw / 2, cy = by + bh / 2, m = [Math.cos(a) * sx, Math.sin(a) * sx, -Math.sin(a) * sy, Math.cos(a) * sy];
      c.op(`${m.map((n) => num(n, 6)).join(' ')} ${num(cx - m[0] * cx - m[2] * cy)} ${num(cy - m[1] * cx - m[3] * cy)} cm`);
    }
    {
      const [t, r, bo, l] = im.view ?? [0, 0, 0, 0], W = at.width / (1 - l - r), H = at.height / (1 - t - bo);
      c.op('q');
      if (im.view) c.op(`${num(at.x)} ${num(at.y)} ${num(at.width)} ${num(at.height)} re W n`);
      drawPicture(c, im.src, at.x - l * W, at.y - t * H, W, H, im.fade);
      c.op('Q');
    }
    sides(c, b, bx, by, bw, bh);
    // Its colors, by what is laid over it: no color of its own takes the color out, black or a dodge makes it darker or lighter as `brightness()` does.
    const over = (alpha: number, grey: number, blend?: 'Saturation' | 'ColorDodge') => c.op(`q /${c.images.state(alpha, 1, blend)} gs ${c.images.inks.fill({ r: grey, g: grey, b: grey })} ${num(bx)} ${num(by)} ${num(bw)} ${num(bh)} re f Q`);
    if (im.tone?.grey) over(im.tone.grey, 0.5, 'Saturation');
    if (im.tone && im.tone.light < 1) over(1 - im.tone.light, 0);
    if (im.tone && im.tone.light > 1) over(1, 1 - 1 / im.tone.light, 'ColorDodge');
  });
}

function drawCell(c: Content, cp: PageBox, left: number, top: number) {
  const x = left + cp.x, y = top + cp.y, w = cp.width, h = cp.height;
  const bg = cp.background ? parseColor(cp.background) : null;
  if (bg) c.area(bg, `${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`);
  sides(c, { ...cp.border, ...(cp.openTop ? { top: undefined } : {}), ...(cp.openBottom ? { bottom: undefined } : {}) }, x, y, w, h);
}

/** The four sides of a box, inside its edges. Solid ones meet on the diagonal; a dotted or a dashed one is a line down its middle, and a double one two thirds of its width in lines. */
function sides(c: Content, b: { top?: CellBorder; right?: CellBorder; bottom?: CellBorder; left?: CellBorder }, x: number, y: number, w: number, h: number) {
  const t = b.top?.width ?? 0, r = b.right?.width ?? 0, bo = b.bottom?.width ?? 0, l = b.left?.width ?? 0;
  const at = (k: number) => ({ x0: x + l * k, x1: x + w - r * k, y0: y + t * k, y1: y + h - bo * k });
  const side = (s: CellBorder | undefined, corners: (e: ReturnType<typeof at>) => [number, number, number, number], middle: [number, number, number, number]) => {
    const rgb = s && s.width ? parseColor(s.color) : null;
    if (!s || !rgb) return;
    if (s.style === 'dotted' || s.style === 'dashed') { c.dashed(rgb, s.width, s.style, [middle]); return; }
    for (const [from, to] of s.style === 'double' && s.width >= 3 ? [[0, 1 / 3], [2 / 3, 1]] : [[0, 1]]) {
      const [a, z] = [corners(at(from)), corners(at(to))];
      c.area(rgb, [[a[0], a[1]], [a[2], a[3]], [z[2], z[3]], [z[0], z[1]]].map((p, i) => `${num(p[0])} ${num(p[1])} ${i ? 'l' : 'm'}`).join(' ') + ' h f');
    }
  };
  side(b.top, (e) => [e.x0, e.y0, e.x1, e.y0], [x, y + t / 2, x + w, y + t / 2]);
  side(b.right, (e) => [e.x1, e.y0, e.x1, e.y1], [x + w - r / 2, y, x + w - r / 2, y + h]);
  side(b.bottom, (e) => [e.x0, e.y1, e.x1, e.y1], [x, y + h - bo / 2, x + w, y + h - bo / 2]);
  side(b.left, (e) => [e.x0, e.y0, e.x0, e.y1], [x + l / 2, y, x + l / 2, y + h]);
}

interface Drawable<P> { p: P; x: number; width: number; rtl: boolean; space: boolean; text: string; /** What else must be one for words to go together. */ key: string; style: TextStyle; ctx: ReturnType<typeof contextScript>; alone: boolean }
/**
 * A word that goes into a phrase: Hebrew letters, signs inside it, and one sign at each end at
 * most. With numbers, signs alone or several of them together, and in Arabic, readers put the
 * parts of a phrase in another order than the text's (scripts/pdf-read.ts).
 */
const HEBREW_WORD = /^\p{P}?(?:[\u05d0-\u05ea][\p{M}\u034f\u200d]*|\p{P}(?=[\u05d0-\u05ea]))+\p{P}?$/u;

/**
 * The pieces of a line, given in reading order, in the order they are drawn. A right-to-left phrase, words
 * of one font with a space between, is drawn from left to right as one: readers put such a run in order
 * themselves, with its spaces, and lose the space (pdf.js) or part the words (PDFKit) where the pen goes back
 * after every word. Only where they do: a reader takes a change of font, or a space wider than 0.6 of
 * the size, as the start of something new, and keeps those in the order drawn. There the part on the right is first.
 */
function inPhrases<P>(c: Content, items: Drawable<P>[]): { p: P; silent: boolean }[] {
  const out: { p: P; silent: boolean }[] = [], faceOf = (d: Drawable<P>) => (d.rtl && !d.alone && !d.space && HEBREW_WORD.test(d.text) ? c.oneFace(d.text, d.style, d.ctx) : undefined);
  for (let i = 0; i < items.length;) {
    const first = items[i], face = faceOf(first);
    // Readers weigh a space against the size the font is written in, and take no account of `Tz`.
    const em = face === undefined ? 0 : c.sizeIn(face, first.style);
    let z = i + 1, last = first;
    if (face !== undefined) while (z + 1 < items.length) {
      const s = items[z], w = items[z + 1], gap = last.x - w.x - w.width + Math.abs(first.style.spacing ?? 0);
      if (!s.space || s.alone || !s.rtl || w.style !== first.style || w.key !== first.key || faceOf(w) !== face || gap < 0.11 * em || gap > 0.58 * em) break;
      last = w; z += 2;
    }
    // A space from another font would be a change of font: the room it leaves says it.
    for (let k = z - 1; k >= i; k--) out.push({ p: items[k].p, silent: z > i + 1 && items[k].space && (items[k].style !== first.style || c.oneFace(' ', items[k].style, null) !== face) });
    i = z;
  }
  return out;
}

/**
 * A margin box's line (a running head, a page number): cut into pieces of one word and
 * one bidi level, laid out in visual order from the box's left edge, each measured as the
 * layout measured the line. They are drawn in logical order, so readers keep the words
 * in order.
 */
function drawBox(c: Content, layout: Layout, box: PlacedBox, ts: TextStyle) {
  let x = box.x;
  const placed = visualPieces(box.text, box.dir).map((p) => {
    const ctx = p.space ? null : contextScript(box.text, p.start);
    const w = layout.shaper.width(box.text.slice(p.start, p.end), ts, ctx);
    const at = x;
    x += w;
    return { ...p, x: at, width: w, ctx };
  });
  placed.sort((a, b) => a.start - b.start);
  const drawn = inPhrases(c, placed.map((p) => ({ p, x: p.x, width: p.width, rtl: p.rtl, space: p.space, text: box.text.slice(p.start, p.end), key: '', style: ts, ctx: p.ctx, alone: false })));
  for (const layer of ['under', 'text'] as const) for (const { p, silent } of drawn) if (!silent) c.text(box.text, p.start, p.end, ts, p.ctx, p.x, box.top + box.baseline, box.style, p.rtl, p.rtl ? 'rtl' : 'ltr', false, layer);
}

const decodeSafe = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
type LinkTarget = { kind: 'ref' | 'note'; id: string };
/** Where a link out of the document may go. */
const OUT = /^(?:https?:\/\/|mailto:|tel:)[^\s\u0000-\u001f]+$/i;

/** Link annotations for the page references, the note calls and the links on a line. */
function linksOf(layout: Layout, pl: PlacedLine, o: { left: number; top: number }, H: number, side: PageTurn | undefined, destOf: (t: LinkTarget) => Value | null): Value[] {
  const b = layout.doc.get(pl.block);
  const out: Value[] = [];
  for (const r of b.runs ?? []) {
    const href = hrefIn(r.style), out_ = href !== undefined && OUT.test(href);
    if (!r.ref?.target && !r.note && !href) continue;
    if (r.end <= pl.line.start || r.start >= pl.line.end) continue;
    const us = pl.units.filter((u) => u.start >= r.start && u.start < r.end);
    if (!us.length) continue;
    const x1 = Math.min(...us.map((u) => u.x)), x2 = Math.max(...us.map((u) => u.x + u.width));
    const d = out_ ? null : destOf(r.ref?.target ? { kind: 'ref', id: r.ref.target } : r.note ? { kind: 'note', id: r.note } : { kind: 'ref', id: decodeSafe(href!.replace(/^#/, '')) });
    if (!d && !out_) continue;
    // Of a line on its side: where its box comes when it is turned.
    const t = pl.turn, at = (x: number, y: number) => { if (!t) return { x, y }; const s = t.deg === 90 ? 1 : -1; return { x: t.x - s * (y - t.y), y: t.y + s * (x - t.x) }; };
    const p = at(x1, pl.y), q = at(x2, pl.y + pl.height), l = Math.min(p.x, q.x), r_ = Math.max(p.x, q.x), y1 = o.top + Math.min(p.y, q.y), y2 = t ? o.top + Math.max(p.y, q.y) : y1 + pl.height;
    const u = side && turnedPoint(side, o.left + l, y1), v = side && turnedPoint(side, o.left + r_, y2), box = u && v ? [Math.min(u.x, v.x), H - Math.max(u.y, v.y), Math.max(u.x, v.x), H - Math.min(u.y, v.y)] : [o.left + l, H - y2, o.left + r_, H - y1];
    out.push({ Type: name('Annot'), Subtype: name('Link'), Border: [0, 0, 0], ...(out_ ? { A: { S: name('URI'), URI: new Raw(`(${encodeURI(href!).replace(/%25(?=[0-9A-F]{2})/gi, '%').replace(/[()\\]/g, (c) => `\\${c}`)})`) } } : { Dest: d }),
      Rect: box.map((v) => Number(num(v * PT, 2))) });
  }
  return out;
}

/** Bookmarks from h1–h6, nested by level (§12.3.3). */
function writeOutlines(pdf: PdfWriter, layout: Layout, destOf: (block: number) => Value): Ref | undefined {
  interface Item { ref: Ref; title: string; dest: Value; level: number; kids: Item[] }
  const root: Item = { ref: new Ref(0), title: '', dest: null, level: 0, kids: [] };
  const stack = [root];
  for (const b of layout.doc.blocks) {
    const m = /^h([1-6])$/.exec(b.type);
    if (!m || b.note !== undefined) continue;
    // With its number, which is not in its text.
    const title = `${b.text.trim() && b.format?.marker ? `${b.format.marker} ` : ''}${saidOf(b)}`.replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
    if (!title) continue;
    const level = Number(m[1]);
    while (stack[stack.length - 1].level >= level) stack.pop();
    const item: Item = { ref: pdf.alloc(), title, dest: destOf(b.id), level, kids: [] };
    stack[stack.length - 1].kids.push(item);
    stack.push(item);
  }
  if (!root.kids.length) return undefined;
  root.ref = pdf.alloc();
  const count = (it: Item): number => it.kids.reduce((s, k) => s + 1 + count(k), 0);
  const write = (it: Item, parent: Item) => {
    const sib = parent.kids, i = sib.indexOf(it);
    pdf.add({
      Title: new Str(it.title), Parent: parent.ref, Dest: it.dest, Prev: sib[i - 1]?.ref, Next: sib[i + 1]?.ref,
      First: it.kids[0]?.ref, Last: it.kids[it.kids.length - 1]?.ref, Count: it.kids.length ? count(it) : undefined,
    }, it.ref);
    for (const k of it.kids) write(k, it);
  };
  for (const k of root.kids) write(k, root);
  return pdf.add({ Type: name('Outlines'), First: root.kids[0].ref, Last: root.kids[root.kids.length - 1].ref, Count: count(root) }, root.ref);
}

const BLACK: Rgb = { r: 0, g: 0, b: 0 };
/** The error function (Abramowitz and Stegun, 7.1.26). */
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
}
interface Drawn { g: Glyph; t: string | null; /** A point or an accent whose text its letter has: drawn as a shape, for a reader parts a word at a sign of its own. */ shape?: true }
/** Words already shaped: a book repeats the same ones. */
interface Words { of: WeakMap<TextStyle, Map<string, Drawn[]>>; held: number }

/** A page's content stream, with the text state kept so each operator is written once. */
class Content {
  private ops: string[] = [];
  private color = '';
  private over = false;
  private inText = false;
  /** Shapes that go with the text written so far, in its color. */
  private pending: string[] = [];
  private font = '';
  private size = -1;

  constructor(readonly fonts: Fonts, private readonly layout: Layout, readonly images: Images, private readonly words: Words) {}
  drawnSrc(src: string): string { return this.layout.drawnSrc(src); }

  op(s: string) { this.endText(); this.black(false); this.ops.push(s); }
  /** Whether what is drawn from here on is printed over what is under it: black text alone is. */
  private black(on: boolean) { if (on !== this.over) { if (this.pending.length) this.endText(); this.over = on; this.ops.push(`/${this.images.over(on)} gs`); } }

  fill(c: Rgb) {
    const s = this.images.inks.fill(c);
    if (s === this.color) return;
    if (this.pending.length) this.endText();
    this.color = s;
    this.ops.push(s);
  }

  /** A path filled with a color, which may let what is under it show. */
  area(c: Rgb, path: string) {
    if (c.a !== undefined) { this.op(`q /${this.images.state(c.a, 1)} gs ${this.images.inks.fill(c)} ${path} Q`); return; }
    this.fill(c);
    this.op(path);
  }

  /** What is drawn with a state of its own (a turn, a cut), which goes with it. */
  apart(draw: () => void) { this.op('q'); draw(); this.op('Q'); this.color = ''; }

  /** A path of lines or curves, in a color and a width. Nothing of it stays for what is drawn next. */
  stroke(c: Rgb, width: number, path: string, more = '') { this.op(`q ${c.a === undefined ? '' : `/${this.images.state(1, c.a)} gs `}${this.images.inks.stroke(c)} ${num(width)} w ${more}${path} S Q`); }
  /** Lines of dots or dashes, the steps stretched so that each line ends as it starts, as browsers draw them. */
  dashed(c: Rgb, width: number, style: 'dotted' | 'dashed', lines: [number, number, number, number][]) {
    const on = style === 'dotted' ? (width > 2 ? 0 : width) : width * (width > 2 ? 2 : 3), off = style === 'dotted' ? (width > 2 ? 2 * width : width) : on;
    for (const [x0, y0, x1, y1] of lines) {
      const len = Math.hypot(x1 - x0, y1 - y0), round = style === 'dotted' && width > 2, inner = round ? len - width : len;
      if (inner <= 0) continue;
      const n = Math.max(1, Math.round((inner - on) / (on + off))), gap = Math.max(0.1, (inner - on - n * on) / n), k = round ? width / 2 / len : 0;
      this.stroke(c, width, `${num(x0 + (x1 - x0) * k)} ${num(y0 + (y1 - y0) * k)} m ${num(x1 - (x1 - x0) * k)} ${num(y1 - (y1 - y0) * k)} l`, `${round ? '1 J ' : ''}[${num(on)} ${num(gap)}] 0 d `);
    }
  }

  private endText() { if (this.inText) { this.ops.push('ET'); this.inText = false; this.font = ''; this.size = -1; } if (this.pending.length) { this.ops.push(...this.pending); this.pending = []; } }

  /**
   * text[a, z) in one style, its left edge at x and its baseline at y (page px). The glyphs
   * are the shaper's, in visual order; each gets the text of its cluster for ToUnicode.
   */
  text(text: string, a: number, z: number, style: TextStyle, context: ReturnType<typeof contextScript>, x: number, y: number, inline: InlineStyle | undefined, rtl: boolean, order?: 'ltr' | 'rtl', /** Its kashidas and wide letters are drawn, and are not in the text. */ drawnOut = false, /** What is under the text: its shadows. */ layer: 'text' | 'under' = 'text') {
    if (layer === 'under' && !inline?.shadow) return;
    const seq = this.seqOf(text.slice(a, z), style, context, rtl, order, drawnOut);
    if (!seq.length) return;
    const own = parseColor(inline?.color ?? '#000'), clear = !own && /^(transparent$|#(...0|.{6}00)$|(rgb|hsl)a?\()/i.test(inline?.color ?? ''), ink = own ?? BLACK;
    const color = (v: string) => (/^currentcolor$/i.test(v) ? own : parseColor(v)), edge = inline?.stroke ? { width: parseFloat(inline.stroke), color: color(inline.stroke.replace(/^\S+ /, '')) } : undefined;
    if (layer === 'under') {
      // The first shadow is on top (CSS Text Decoration 3, §4).
      for (const f of shadowsOf(inline?.shadow).reverse()) { const rgb = color(f.color); if (rgb) this.shadow(seq, style, x + f.x, y + f.y, f.blur, rgb); }
      return;
    }
    const line = edge?.color && edge.width ? edge.color : null;
    if (!clear) this.images.inks.letters(ink, style.size);
    if (!line && ink.a === undefined && !clear) { this.black(this.images.inks.over(ink)); this.fill(ink); this.show(seq, style, x, y, true); return; }
    this.looked(ink.a ?? 1, line?.a ?? 1, () => {
      this.ops.push(...(clear ? [] : [this.images.inks.fill(ink)]), ...(line ? [`${this.images.inks.stroke(line)} ${num(edge!.width)} w`] : []), `${line ? (clear ? 1 : 2) : clear ? 3 : 0} Tr`);
      this.show(seq, style, x, y);
    });
  }

  /** The one font all of a right-to-left word is drawn in, in one go from left to right. None: a word in parts. */
  oneFace(part: string, style: TextStyle, context: ReturnType<typeof contextScript>): number | undefined {
    const seq = this.seqOf(part, style, context, true, 'rtl').filter((d) => d.t !== null), face = seq[0]?.g.face;
    const letters = seq.filter((d) => d.g.advance > 0);
    // A sign with no width of its own (the end of a verse, in some fonts) stands on the word's edge: a reader may put it in the next word.
    if (seq.some((d) => !(d.g.advance > 0) && /[^\p{M}\s]/u.test(d.t!))) return undefined;
    return seq.every((d) => d.g.face === face) && letters.every((d, i) => !i || d.g.x >= letters[i - 1].g.x - 0.19 * style.size) ? face : undefined;
  }

  /** The size a word of this style is written in with that font of its stack. */
  sizeIn(face: number, style: TextStyle): number { return this.fonts.size(style.stack.faces[face], style.size); }

  private seqOf(part: string, style: TextStyle, context: ReturnType<typeof contextScript>, rtl: boolean, order?: 'ltr' | 'rtl', drawnOut?: boolean): Drawn[] {
    let table = this.words.of.get(style);
    if (!table) this.words.of.set(style, (table = new Map()));
    const key = `${drawnOut ? 'k' : ''}${rtl ? 'r' : 'l'}${order ?? ''} ${context ?? ''} ${part}`;
    let seq = table.get(key);
    if (!seq) {
      if (++this.words.held > 20000) { this.words.of = new WeakMap([[style, (table = new Map())]]); this.words.held = 1; }
      table.set(key, (seq = this.shape(part, style, context, rtl, order)));
      if (drawnOut) for (const d of seq) if (d.t) d.t = d.t.replace(/\u0640/g, '').replace(/[\ufb21-\ufb28]/g, (c) => 'אדהכלםרת'[c.charCodeAt(0) - 0xfb21]);
    }
    return seq;
  }
  /** Text drawn with a state of its own. */
  private looked(fill: number, stroke: number, draw: () => void) {
    this.endText();
    this.black(false);
    this.ops.push('q', ...(fill < 1 || stroke < 1 ? [`/${this.images.state(fill, stroke)} gs`] : []));
    draw();
    this.endText();
    this.ops.push('Q');
    this.color = '';
  }

  /**
   * A shadow of text. PDF has no blur: a blurred one is the letters under lines along
   * their edges, each layer narrower than the one before, that together cover as much at each
   * distance from a stem as a Gaussian of half the blur does. It is not text for readers.
   */
  private shadow(seq: Drawn[], style: TextStyle, x: number, y: number, blur: number, c: Rgb) {
    const { inks } = this.images, silent = seq.map((d) => (d.t === null ? d : { g: d.g, t: '' })), all = c.a ?? 1;
    const layers: { out: number; a: number }[] = [];
    if (blur < 0.3) layers.push({ out: 0, a: 1 });
    else {
      const N = Math.min(8, Math.max(3, Math.round(blur * 1.5))), s = (blur / 2) * Math.SQRT2, stem = 0.11 * style.size, cover = (d: number) => 0.5 * (erf((d + stem) / s) - erf(d / s));
      let under = 0;
      for (let i = N; i >= 0; i--) { const out = (blur * i) / N, want = i ? cover(out - blur / N / 4) : erf(stem / 2 / s), a = 1 - (1 - want) / (1 - under); if (a > 0.004) { layers.push({ out, a }); under = Math.max(under, want); } }
    }
    for (const l of layers) this.looked(l.a * all, l.a * all, () => {
      this.ops.push(inks.fill(c), ...(l.out ? [`${inks.stroke(c)} ${num(2 * l.out)} w 1 J 1 j`] : []), `${l.out ? 2 : 0} Tr`);
      this.show(silent, style, x, y);
    });
  }

  private show(seq: readonly Drawn[], style: TextStyle, x: number, y: number, shapes = false) {
    // Letters of no size draw nothing.
    if (!(style.size > 0)) return;
    if (!this.inText) { this.ops.push('BT'); this.inText = true; }
    let tj: string[] = [];
    let pen = 0, rise = 0, lean = false;
    const wide = style.stretch ?? 1;
    if (wide !== 1) this.ops.push(`${num(wide * 100)} Tz`);
    const flush = () => { if (tj.length) { this.ops.push(`[${tj.join('')}] TJ`); tj = []; } };
    let started = false;
    // A glyph that stands for no letter of its own holds a word joiner, which readers skip: one
    // with no text at all is read as its number in the font.
    seq.forEach(({ g, t, shape }) => {
      if (t === null) return; // not drawn: an invisible control
      const face = style.stack.faces[g.face];
      if (shape && shapes) {
        const res = this.fonts.shape(face, g.glyph), k = (this.fonts.size(face, style.size) * (g.small ?? 1)) / this.fonts.info(face).unitsPerEm;
        if (res) this.pending.push(`q ${num(k * wide, 6)} 0 ${style.stack.slanted[g.face] ? num(k / 4, 6) : '0'} ${num(-k, 6)} ${num(x + g.x)} ${num(y - g.y)} cm /${res} Do Q`);
        return;
      }
      t ||= '\u2060';
      const { res, code } = this.fonts.use(face, g.glyph, t);
      const size = this.fonts.size(face, style.size) * (g.small ?? 1);
      const slanted = !!style.stack.slanted[g.face];
      if (res !== this.font || size !== this.size) {
        flush();
        this.ops.push(`/${res} ${num(size)} Tf`);
        this.font = res; this.size = size;
      }
      if (!started || slanted !== lean) {
        flush();
        // Text space: y up, so the matrix flips the page's y-down space back. Italic text in an upright face leans by a quarter, as browsers slant it.
        this.ops.push(`1 0 ${slanted ? '0.25' : '0'} -1 ${num(x + g.x)} ${num(y)} Tm`);
        pen = x + g.x; started = true; lean = slanted;
      }
      if (g.y !== rise) { flush(); this.ops.push(`${num(g.y)} Ts`); rise = g.y; }
      const want = x + g.x;
      const off = ((pen - want) * 1000) / (size * wide);
      // Nearly every glyph stands where the one before it ended.
      const adj = Math.abs(off) < 0.0004 ? 0 : Number(num(off, 3));
      if (adj) tj.push(String(adj));
      pen -= (adj * size * wide) / 1000;
      tj.push('<' + code.toString(16).padStart(4, '0').toUpperCase() + '>');
      pen += (this.fonts.width(face, g.glyph) * size * wide) / 1000;
    });
    flush();
    if (rise) this.ops.push('0 Ts');
    if (wide !== 1) this.ops.push('100 Tz');
  }

  /** The glyphs of a word in the order they are drawn, each with its text (null: not drawn). The same wherever the word stands. */
  private shape(part: string, style: TextStyle, context: ReturnType<typeof contextScript>, rtl: boolean, order?: 'ltr' | 'rtl'): Drawn[] {
    const glyphs = this.layout.shaper.glyphs(part, style, context, order);
    if (!glyphs.length) return [];
    // Characters no face draws (measured at no width, and reported) stand for no glyph.
    const none = new Set<number>();
    for (const run of style.stack.runs(part)) if (run.face < 0) for (let i = run.start; i < run.end; i++) none.add(i);
    const texts = glyphTexts(part, glyphs, rtl, (f, cp) => this.fonts.info(style.stack.faces[f]).cmap.get(cp), none);
    // Each glyph where the shaper put it, in visual order inside a run of one face. In a
    // right-to-left piece the runs go from right to left: extractors (pdf.js) take a run
    // of one font as one item and order right-to-left text inside an item themselves, but
    // keep the items in the order they are drawn.
    const runs: number[][] = [];
    glyphs.forEach((g, i) => { const last = runs[runs.length - 1]; if (last && glyphs[last[0]].face === g.face && glyphs[last[0]].run === g.run) last.push(i); else runs.push([i]); });
    if (rtl) runs.reverse();
    const starts = [...new Set(glyphs.map((g) => g.cluster))].sort((p, q) => p - q);
    const seq: Drawn[] = [];
    for (const run of runs) {
      const ts = run.map((i) => texts[i]);
      // One letter with its point is one cluster, and says nothing of the direction.
      const from = glyphs[run[0]].cluster, to = glyphs[run[run.length - 1]].cluster, runRtl = from === to ? rtl : from > to;
      if (runRtl) {
        // Points of no width that open the run, left to right, before their letter: pdf.js
        // gives a point no width, and text that moves back after a glyph of no width starts
        // a new item, so the point would stand alone, at the word's other end. Their text
        // goes to the letter (as visual order), and they stand for a space, which reads as
        // the space after the word.
        let m = 0;
        while (m < run.length - 1 && glyphs[run[m]].advance === 0 && glyphs[run[m]].cluster === glyphs[run[m + 1]].cluster && ts[m]) m++;
        if (m && ts[m] !== null) { ts[m] = ts.slice(0, m).join('') + ts[m]; for (let q = 0; q < m; q++) ts[q] = ' '; }
        // A point after a direction mark (as Word writes a holam) is a cluster of its own,
        // with the mark's hidden glyph between it and the letter to its right, which comes
        // before it: the same.
        for (let q = 0; q < run.length; q++) {
          const t = ts[q];
          if (!t || t === ' ' || glyphs[run[q]].advance !== 0 || !/^\p{M}+$/u.test(t)) continue;
          let n = q + 1;
          while (n < run.length && ts[n] === null) n++;
          if (n === q + 1 || n >= run.length || !ts[n] || ts[n] === ' ' || glyphs[run[n]].advance === 0 || glyphs[run[n]].cluster >= glyphs[run[q]].cluster) continue;
          ts[n] = t + ts[n];
          ts[q] = ' ';
        }
      }
      // Two marks on an Arabic letter (a shadda and its vowel): the second is drawn back from the
      // first, which starts a new item. Their text goes to the letter, and readers skip them (below).
      if (runRtl && ts.some((t) => t && /[\u0620-\u064a\u0671-\u06d3]/.test(t))) for (let q = 0; q < run.length;) {
        let z = q + 1;
        while (z < run.length && glyphs[run[z]].cluster === glyphs[run[q]].cluster) z++;
        const at = run.findIndex((g, n) => n >= q && n < z && glyphs[g].advance > 0 && ts[n] !== null);
        if (z - q > 2 && at >= 0) { const all = ts.slice(q, z).map((t) => (t === ' ' ? '' : t ?? '')).join(''); for (let n = q; n < z; n++) if (ts[n] !== null) ts[n] = n === at ? all : ''; }
        q = z;
      }
      // A right-to-left run with no right-to-left letter (brackets, punctuation, digits'
      // neighbours) is not reversed by readers: it goes in logical order.
      // The points and accents of a Hebrew or an Arabic letter: a reader puts a space at a sign that stands by itself, or
      // starts a new piece there. Their text goes with the letter, and they are drawn as shapes.
      const shapes = new Set<number>();
      if (runRtl && this.fonts.manyTexts(style.stack.faces[glyphs[run[0]].face])) for (let q = 0; q < run.length;) {
        let z = q + 1;
        while (z < run.length && glyphs[run[z]].cluster === glyphs[run[q]].cluster) z++;
        const own = [...Array(z - q).keys()].map((n) => n + q).filter((n) => ts[n] !== null), signs = own.filter((n) => glyphs[run[n]].advance === 0 && /^[\p{M} ]*$/u.test(ts[n]!)), at = own.filter((n) => !signs.includes(n));
        if (signs.length && at.length === 1 && /[\u05d0-\u05ea\ufb1d-\ufb4f\u0620-\u064a\u066e-\u06d3]/.test(ts[at[0]]!)) {
          // The letter last, for the word is turned over by who reads it; and its signs before it in the order of the
          // document, which is not the one they are drawn in. PDFium (Chrome, Edge) gives them back so, and looks for
          // them so. pdf.js turns them over too, which is the same text (Unicode, canonical order), and looks for either.
          const c = glyphs[run[q]].cluster, end = starts.find((s) => s > c) ?? part.length, said: string[] = [];
          for (let i = c; i < end;) { const ch = String.fromCodePoint(part.codePointAt(i)!); if (!none.has(i) && !isIgnorableChar(ch.codePointAt(0)!)) said.push(ch); i += ch.length; }
          // Only signs whose order says something (two accents over one letter) are turned over, for pdf.js.
          const [letter, ...marks] = said, over = [...marks].reverse();
          ts[at[0]] = ((letter + marks.join('')).normalize('NFD') === (letter + over.join('')).normalize('NFD') ? marks : over).join('') + letter;
          for (const n of signs) { ts[n] = ''; shapes.add(n); }
        }
        q = z;
      }
      const reverse = runRtl && !ts.some((t) => t && /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/.test(t));
      let idx = run.map((_, k) => k);
      if (reverse) idx.reverse();
      // Kerning may draw a letter back under the one to its left (a kaf over a re). A reader that finds
      // the text moving back by more than a fifth of its size starts a new item there, and keeps the
      // items in the order drawn: so the part on the right, which is read first, is drawn first.
      else if (runRtl) {
        const parts: number[][] = [[]];
        let end = -Infinity;
        for (let k = 0; k < run.length;) {
          let z = k + 1;
          while (z < run.length && glyphs[run[z]].cluster === glyphs[run[k]].cluster) z++;
          // The letters alone: a point stands where its letter has it, and readers know it.
          const letters = idx.slice(k, z).map((n) => glyphs[run[n]]).filter((g) => this.fonts.width(style.stack.faces[g.face], g.glyph) > 1);
          if (letters.length) {
            const last = letters[letters.length - 1];
            if (letters[0].x - end < -0.19 * style.size) parts.push([]);
            end = last.x + (this.fonts.width(style.stack.faces[last.face], last.glyph) * style.size) / 1000;
          }
          for (; k < z; k++) parts[parts.length - 1].push(k);
        }
        idx = parts.reverse().flat();
      }
      for (const k of idx) seq.push({ g: glyphs[run[k]], t: reverse && ts[k] ? [...ts[k]!].reverse().join('') : ts[k], ...(shapes.has(k) ? { shape: true } : {}) });
    }
    return seq;
  }

  finish(): string { this.endText(); return this.ops.join('\n'); }
}

/**
 * The text each glyph stands for, for ToUnicode, or null for a glyph not drawn. Inside a
 * cluster, each character goes to the glyph the font maps it to (its cmap), and what is
 * left (the characters of a ligature, a letter with its point drawn as one glyph) goes
 * to the first glyph in logical order that took none, else to the first. A glyph of a
 * right-to-left cluster with more than one character holds them in visual order:
 * extractors reverse right-to-left text character by character (pdf.js does), which
 * brings them back to logical order. A character no font has comes as glyph 0, the
 * font's box: it is drawn, and keeps its character for search and copy. A character
 * in `undrawn` (no face in the stack has it) stands for no glyph.
 */
export function glyphTexts(text: string, glyphs: Glyph[], rtl: boolean, nominal: (face: number, cp: number) => number | undefined = () => undefined, undrawn: Set<number> = new Set()): (string | null)[] {
  const out: (string | null)[] = new Array(glyphs.length).fill('');
  const starts = [...new Set(glyphs.map((g) => g.cluster))].sort((p, q) => p - q);
  const ends = new Map(starts.map((c, i) => [c, starts[i + 1] ?? text.length])), endOf = (c: number) => ends.get(c)!;
  const groups: [number, number][] = [];
  for (let i = 0; i < glyphs.length;) {
    let j = i + 1;
    while (j < glyphs.length && glyphs[j].cluster === glyphs[i].cluster) j++;
    groups.push([i, j]);
    i = j;
  }
  groups.forEach(([i, j], k) => {
    const c = glyphs[i].cluster;
    // The direction of this cluster: clusters fall from left to right in right-to-left text.
    const next = groups[k + 1], prev = groups[k - 1];
    const r = next ? glyphs[next[0]].cluster < c : prev ? glyphs[prev[0]].cluster > c : rtl;
    let idx = Array.from({ length: j - i }, (_, n) => i + n);
    if (r) idx.reverse();
    const all: string[] = [];
    for (let i = c; i < endOf(c);) {
      const n = text.codePointAt(i)! > 0xffff ? 2 : 1;
      if (!undrawn.has(i)) all.push(text.slice(i, i + n));
      i += n;
    }
    const chars = all.filter((ch) => !isIgnorableChar(ch.codePointAt(0)!));
    if (!chars.length) { idx.forEach((n) => (out[n] = null)); return; }
    // An invisible control in the cluster (a direction mark before a point, as Word writes
    // a holam) comes out of HarfBuzz as the space glyph with no advance: not drawn.
    if (chars.length < all.length) {
      const hidden = idx.filter((n) => glyphs[n].advance === 0 && nominal(glyphs[n].face, 0x20) === glyphs[n].glyph);
      hidden.forEach((n) => (out[n] = null));
      idx = idx.filter((n) => !hidden.includes(n));
      if (!idx.length) return;
    }
    const got = new Map<number, string[]>(idx.map((n) => [n, []]));
    const left: string[] = [];
    for (const ch of chars) {
      const n = idx.find((m) => got.get(m)!.length === 0 && nominal(glyphs[m].face, ch.codePointAt(0)!) === glyphs[m].glyph);
      if (n === undefined) left.push(ch); else got.get(n)!.push(ch);
    }
    // One letter again and again (tatweel, in more than one form): one to each glyph, for a reader
    // that finds no text in a glyph passes over its width too, and misplaces what follows.
    const free = idx.filter((m) => !got.get(m)!.length);
    if (left.length > 1 && left.length === free.length && left.every((ch) => ch === left[0])) free.forEach((m, q) => got.set(m, [left[q]]));
    else if (left.length) {
      const n = idx.find((m) => !got.get(m)!.length) ?? idx[0];
      // Keep the cluster's logical order inside the glyph.
      const mine = got.get(n)!;
      got.set(n, chars.filter((ch) => mine.includes(ch) || left.includes(ch)));
    }
    // Glyphs drawn in another order than the letters (the Devanagari i, before its consonant),
    // or fewer letters than glyphs: read glyph by glyph the text would be wrong, so the letters
    // are given out in their own order. When there are too few, a glyph of no width goes without.
    if (!r && idx.length > 1 && (idx.some((n) => !got.get(n)!.length) || idx.map((n) => got.get(n)!.join('')).join('') !== chars.join(''))) {
      let spare = idx.length - chars.length;
      const holders = idx.filter((n) => !(spare > 0 && glyphs[n].advance === 0 && spare--));
      idx.forEach((n) => got.set(n, []));
      holders.forEach((n, m) => got.set(n, m === holders.length - 1 ? chars.slice(m) : chars.slice(m, m + 1)));
    }
    for (const n of idx) {
      const t = got.get(n)!;
      out[n] = (r ? [...t].reverse() : t).join('');
    }
  });
  return out;
}
