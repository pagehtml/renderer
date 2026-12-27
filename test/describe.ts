// What our programs make of a file, told in the words of the test suite.
// Another program that runs the suite writes its own of this, and nothing else of the suite is ours.
import { brotliDecompressSync } from 'node:zlib';
import { parse } from 'parse5';
import { altOf } from '../document/src/image';
import { apply, type Change } from '../document/src/change';
import { asContent, structureOf, unsettled } from '../document/src/structure';
import { Doc, type Block } from '../document/src/model';
import { embeddedFonts, treeOf } from '../document/src/fonts';
import { hiddenText } from '../document/src/hidden';
import { hrefIn } from '../document/src/marks';
import { inspect } from '../document/src/check';
import { nameBlocks } from '../document/src/blockid';
import { plainColor } from '../document/src/theme';
import { readHtml } from '../document/src/parse';
import { standalone } from '../document/src/standalone';
import { writeDoc } from '../document/src/serialize';
import { draws, embeddingOf, fillReferences, Geometry, holdsFloats, Layout, loadFace, markerAt, NOTE_AREA, pageGeometry, RunningHeads, setBrotliDecoder, Shaper, StyleResolver, turnedBox, woff2ToSfnt, woffToSfnt, type Quarter } from '../layout/src/index';
import { OUT } from '../render/src/reader';
import { fontsOfFile } from '../render/src/self';
import { FONTS } from './font';

setBrotliDecoder((b: Uint8Array) => new Uint8Array(brotliDecompressSync(b)));

export interface Box { x: number; y: number; width: number; height: number }
export interface Line extends Box { text: string; baseline: number; note?: true; hyphen?: true; marker?: { text: string; x: number; width: number }; turned?: number; cut?: true; words: { text: string; x: number; width: number; slanted?: true }[] }
export interface PageSaid {
  side: 'right' | 'left'; width: number; height: number; background: string | null;
  /** What stands at a place on the page, the lowest first. */
  placed: (Box & { behind?: true })[]; columnLines: Box[]; border?: Box & { sides: string };
  lines: Line[]; boxes: { name: string; text: string; x: number; y: number }[]; images: Box[]; frames: (Box & { background: string | null })[]; cells: Box[]; noteLine?: Box; noteLines?: Box[];
}
export interface Pages { reported: boolean; sealed: boolean; pages: PageSaid[] }

const shown = (s: string) => s.replace(/[\u00ad\ufffc]/g, '').replace(/[ \n]+$/, '');
const cssOf = (html: string) => [...html.matchAll(/<style>([^]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const faulty = (html: string) => inspect(html, { font: fontOf }).findings.some((f) => f.level === 'error');

function laidOut(html: string) {
  const r = readHtml(html), fonts = fontsOfFile(cssOf(html), ['Of the machine']);
  // What a file with no font in it is drawn in is ours to choose: the squares.
  if (!/@font-face/.test(html)) fonts.add('Of the machine', 400, 'normal', loadFace({ name: 'squares', data: FONTS.Square }));
  const doc = new Doc(r.blocks), shaper = new Shaper(), layout = new Layout(doc, () => { throw new Error('no preset'); }, pageGeometry(r.page), shaper, 'optimal', new StyleResolver(fonts));
  layout.breakAll(); layout.paginate();
  return { r, doc, shaper, layout, refs: fillReferences(layout) };
}

/** The line above the notes where the file does not ask for another, as it is drawn. */
const noteLineOf = (o: { left: number; top: number }, y: number, room: number, rtl: boolean): Box => { const width = room * NOTE_AREA.ruleWidth; return { x: o.left + (rtl ? room - width : 0), y: o.top + y, width, height: NOTE_AREA.rule }; };

export function pagesOf(html: string): Pages {
  const { r, doc, shaper, layout, refs } = laidOut(html), heads = new RunningHeads(layout, r.page), geo = new Geometry(layout);
  const pages = layout.pages.map((_, k): PageSaid => {
    const page = layout.pageAt(k), o = heads.contentOrigin(k), size = heads.size(k), notes = new Set((page.notes ?? []).map((s) => s.block)), images: Box[] = [];
    const whole = heads.turn(k), put = (b: Box, t?: Quarter): Box => { const r = turnedBox(t, b); return turnedBox(whole, { ...r, x: o.left + r.x, y: o.top + r.y }); };
    const over = layout.overlaysOf(k), rules = page.rules ?? [], frame = heads.frame(k);
    const lines = geo.linesOfPage(k).filter((pl) => pl.seen !== 0 && !holdsFloats(doc.get(pl.block), pl.line)).map((pl): Line => {
      const b = doc.get(pl.block), rtl = b.dir === 'rtl', m = markerAt(layout, pl), space = m ? shaper.width(' ', m.style) : 0;
      const words = geo.piecesOf(pl).filter((p) => !p.space && p.width > 0 && b.text[p.start] !== '\ufffc').map((p) => ({ text: shown(b.text.slice(p.start, p.end)), x: o.left + p.x, width: p.width, ...(p.style.stack.slanted.some(Boolean) ? { slanted: true as const } : {}) }));
      for (const run of b.runs ?? []) if (run.image && run.start >= pl.line.start && run.start < pl.line.end) { const at = geo.imageAt({ block: pl.block, offset: run.start }); if (at) images.push(put(at, pl.turn)); }
      const x0 = words.length ? Math.min(...words.map((p) => p.x)) : o.left + pl.left, x1 = words.length ? Math.max(...words.map((p) => p.x + p.width)) + (pl.hyphen?.width ?? 0) : x0;
      const deg = ((whole?.deg ?? 0) + (pl.turn?.deg ?? 0)) % 360, line = put({ x: x0 - o.left, y: pl.y, width: x1 - x0, height: pl.height }, pl.turn);
      return { text: shown(b.text.slice(pl.line.start, pl.line.end)), ...line, ...(deg ? { turned: deg } : {}), ...(pl.seen !== undefined && pl.seen < pl.height - 0.01 ? { cut: true as const } : {}), baseline: o.top + pl.y + pl.baseline, ...(notes.has(pl.block) ? { note: true as const } : {}), ...(pl.hyphen ? { hyphen: true as const } : {}), ...(m ? { marker: { text: m.text.trim(), x: o.left + m.x + (rtl ? space : 0), width: m.width - (/ $/.test(m.text) ? space : 0) } } : {}), words };
    }).sort((a, b) => (Math.abs(a.y - b.y) > 0.05 ? a.y - b.y : a.x - b.x));
    const place = (b: Box): Box => put({ x: b.x, y: b.y, width: b.width, height: b.height }, page.turn), said = layout.noteRules(k);
    return {
      side: layout.isRight(k) ? 'right' : 'left', width: size.width, height: size.height, background: heads.kind(k).background ?? null, lines, images,
      placed: over.map((b) => ({ ...place(b.box), ...(b.z < 0 ? { behind: true as const } : {}) })), columnLines: rules.map(place), ...(frame ? { border: { x: frame.x, y: frame.y, width: frame.width, height: frame.height, sides: Object.keys(frame.border ?? {}).join(' ') } } : {}),
      boxes: [...heads.boxes(k).map((b) => ({ name: b.name, text: b.text.trim(), x: b.x, y: b.top })), ...heads.elements(k).flatMap((e) => e.geo.linesOfPage(0).map((pl) => ({ name: e.box, text: shown(e.layout.doc.get(pl.block).text.slice(pl.line.start, pl.line.end)), x: e.x + pl.left, y: e.y + pl.y })))],
      frames: [...layout.boxesOf(page).filter((b) => !rules.includes(b)), ...over.flatMap((b) => b.cells)].map((b) => ({ ...place(b), background: b.background ? plainColor(b.background) : null })), cells: geo.cellsOfPage(k).map(place),
      ...(said ? { noteLines: said.map(place) } : page.noteRule !== undefined ? ((l) => ({ noteLine: l, noteLines: [l] }))(noteLineOf(o, page.noteRule, layout.contentWidth(k), doc.get(page.notes![0].block).dir === 'rtl')) : {}),
    };
  });
  return { reported: r.report.size > 0 || shaper.missing.size > 0 || !refs.stable || faulty(html), sealed: standalone(html).sealed, pages };
}

/** What a reader gives, with no pages. */
const unescaped = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
export interface Read { reported: boolean; edition: number | null; text: string[]; names: (string | null)[]; hidden: string[]; notes: { id: string; text: string; call: string }[]; links: { text: string; opens: string | null }[] }
export function readOf(html: string): Read {
  const s = structureOf(parse(html)), r = readHtml(html, undefined, { hidden: true }), out: Read = { reported: faulty(html), edition: s.editionFaults.length && s.edition === undefined ? null : s.edition ?? null, text: [], names: [], hidden: [], notes: [], links: [] };
  const ids = new Set<string>(), find = (n: { attrs?: { name: string; value: string }[]; childNodes?: unknown[] }) => { for (const a of n.attrs ?? []) if (a.name === 'id') ids.add(a.value); for (const c of n.childNodes ?? []) find(c as never); };
  find(parse(html) as never);
  const notes = new Map<string, string[]>(), calls = new Map<string, string>(), doc = new Doc(r.blocks);
  for (const b of doc.blocks) {
    let text = '';
    for (const run of b.runs ?? [{ start: 0, end: b.text.length, style: undefined }]) {
      const said = b.text.slice(run.start, run.end), href = hrefIn(run.style);
      if (b.format?.hidden || hiddenText(run.style)) { out.hidden.push(said); continue; }
      if ('image' in run && run.image) { text += altOf(run.image); continue; }
      text += said;
      if ('note' in run && run.note !== undefined && b.note === undefined) calls.set(run.note, (calls.get(run.note) ?? '') + said);
      else if (href !== undefined) out.links.push({ text: said, opens: OUT.test(href) || (href.startsWith('#') && ids.has(unescaped(href.slice(1)))) ? href : null });
    }
    if (b.note !== undefined) (notes.get(b.note) ?? notes.set(b.note, []).get(b.note)!).push(shown(text));
    else if (!b.format?.hidden && (text || !b.runs?.length)) { out.text.push(shown(text)); out.names.push(b.blockId ?? null); }
  }
  for (const [id, text] of notes) out.notes.push({ id, text: text.join('\n'), call: calls.get(id) ?? '' });
  return out;
}

/** An edit of a test: `find` is text that is in the file once, and what is done there. */
export type Edit = { find: string; insert?: string; do?: 'split' | 'join' } | { do: 'pages' };
/** What only an editor does (settle.ts): all changes taken or refused, or the file opened on a day. */
export type Settling = { do: 'accept' | 'reject' } | { do: 'open'; on: string };
/** The file as our editor writes it after an edit; null where it does not write over the file. */
export function savedAfter(html: string, edit: Edit): string | null {
  const paged = !('find' in edit), laid = paged ? laidOut(html) : undefined, r = laid?.r ?? readHtml(html), doc = laid?.doc ?? new Doc(r.blocks), root = treeOf(doc)?.root, s = structureOf(root ?? parse(html));
  if (unsettled(s).length) return null;
  if (!paged) {
    const b = doc.blocks.find((x) => x.text.includes(edit.find)); if (!b) throw new Error(`no "${edit.find}"`);
    const at = b.text.indexOf(edit.find) + edit.find.length;
    const change: Change = edit.do === 'split' ? { type: 'split', block: b.id, offset: at } : edit.do === 'join' ? { type: 'join', block: b.id } : { type: 'setText', block: b.id, text: b.text.slice(0, at) + (edit.insert ?? '') + b.text.slice(at) };
    apply(doc, change);
  }
  // As our editor does before every saving (block-id-give).
  nameBlocks(doc);
  return asContent(s, () => writeDoc(doc));
}

/** What a font of a file covers, and whether it may be there. */
export function fontOf(f: ReturnType<typeof embeddedFonts>[number]) {
  const face = loadFace({ name: f.family, data: f.data, unicodeRange: f.unicodeRange });
  const may = embeddingOf(f.format === 'woff' ? woffToSfnt(f.data) : f.format === 'woff2' ? woff2ToSfnt(f.data) : f.data);
  return { covers: (cp: number) => draws(face.covers, cp), embeddable: may.editable, unsure: !!may.unsure };
}
