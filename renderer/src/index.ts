// The pages of a PageHTML file for a program of anyone. Few names, and all of them written in types.ts: what is behind them
// may change with no word to whoever uses this.
import { CHECKPOINTS_TYPE, PART_END, PART_START, toBase64, withoutPart, type EmbeddedFont } from '../../document/src/write';
import { Doc } from '../../document/src/model';
import { fontFormatOf } from '../../document/src/fonts';
import { readHtml } from '../../document/src/parse';
import { withoutCode } from '../../document/src/code';
import { type ReadResult } from '../../document/src/html';
import { ownFonts } from '../../document/src/fonts';
import { fillReferences, FontLibrary, Geometry, Layout, loadFace, pageGeometry, hasBrotliDecoder, RunningHeads, setBrotliDecoder, sfntToWoff, Shaper, StyleResolver, woff2ToSfnt } from '../../layout/src/index';
import type { Api, Line, Options } from './types';

export type * from './types';
export class NoFontError extends Error { constructor() { super('no font of the file can be read, so its lines cannot be measured: give one in options.fonts'); this.name = 'NoFontError'; } }

/** The renderer that goes into a file, as HTML. The build puts it here (render/node/self-part.ts). */
declare const __PAGEHTML_PART: string | undefined;

const NO_BROTLI = 'it is WOFF2, which needs a Brotli decoder: give one to useBrotli()';
const textOf = (file: Uint8Array | string) => (typeof file === 'string' ? file : new TextDecoder().decode(file));

/** The fonts to measure with, and what is wrong with those that cannot be read: their text is measured with another. */
function fontsOf(own: EmbeddedFont[], given: Options['fonts'] = []): { lib: FontLibrary; unread: string[] } {
  const lib = new FontLibrary([...new Set(given.map((f) => f.family))]);
  let read = 0;
  const unread: string[] = [];
  const add = (family: string, weight: number, style: string, src: Parameters<typeof loadFace>[0]) => { try { lib.add(family, weight, style as 'normal' | 'italic', loadFace(src)); read++; } catch (e) { unread.push(`the font ${family} ${weight} cannot be read: ${fontFormatOf(new Uint8Array(src.data)) === 'woff2' && !hasBrotliDecoder() ? NO_BROTLI : (e as Error).message}`); } };
  // Of two faces of a family that have a character, the last defined is drawn: those given come before the file's.
  for (const f of given) add(f.family, f.weight ?? 400, f.italic ? 'italic' : 'normal', { name: f.family, data: f.data });
  for (const f of own) add(f.family, f.weight, f.style, { name: `${f.family} ${f.weight} ${f.style}`, data: f.data, unicodeRange: f.unicodeRange, sizeAdjust: f.sizeAdjust });
  if (!read) throw Object.assign(new NoFontError(), { cause: unread.join('; ') || undefined });
  return { lib, unread };
}
function laidOut(html: string, options: Options): { r: ReadResult; layout: Layout; shaper: Shaper; settled: boolean; unread: string[] } {
  const r = readHtml(html), shaper = new Shaper(), { lib, unread } = fontsOf(ownFonts(r.tree), options.fonts);
  const layout = new Layout(new Doc(r.blocks), () => { throw new Error('no preset'); }, pageGeometry(r.page), shaper, 'optimal', new StyleResolver(lib));
  layout.breakAll(); layout.paginate();
  return { r, layout, shaper, unread, settled: fillReferences(layout).stable };
}
/** As it is seen: no soft hyphen, no place of an image, and no space at the end of a line. */
const seen = (s: string) => s.replace(/[\u00ad\ufffc]/g, '').replace(/[ \n]+$/, '');

export const paginate: Api['paginate'] = (file, options = {}) => {
  const { r, layout, shaper, settled, unread } = laidOut(textOf(file), options), { doc } = layout, heads = new RunningHeads(layout, r.page), geo = new Geometry(layout);
  const pages = layout.pages.map((_, k) => {
    const page = layout.pageAt(k), at = heads.contentOrigin(k), { width, height } = heads.size(k), notes = new Set((page.notes ?? []).map((s) => s.block));
    const lines = geo.linesOfPage(k).map((pl): Line => {
      const its = geo.piecesOf(pl).filter((p) => !p.space && p.width > 0), left = its.length ? Math.min(...its.map((p) => p.x)) : pl.left, right = its.length ? Math.max(...its.map((p) => p.x + p.width)) + (pl.hyphen?.width ?? 0) : left;
      return { text: seen(doc.get(pl.block).text.slice(pl.line.start, pl.line.end)), x: at.left + left, y: at.top + pl.y, width: right - left, height: pl.height, baseline: at.top + pl.y + pl.baseline, ...(notes.has(pl.block) ? { note: true as const } : {}) };
    }).sort((a, b) => a.y - b.y || a.x - b.x);
    return { number: layout.pageNumber(k), side: layout.isRight(k) ? ('right' as const) : ('left' as const), width, height, lines, margins: heads.boxes(k).map((b) => ({ name: b.name, text: b.text.trim() })) };
  });
  const headings = doc.blocks.flatMap((b, i) => { const level = /^h([1-6])$/.exec(b.type)?.[1]; return level && layout.lines(i).length ? [{ text: seen(b.text), level: Number(level), page: geo.pageOfLine(b.id, 0) }] : []; });
  return { pages, headings, missing: [...shaper.missing].map((c) => String.fromCodePoint(c)), notDone: [...r.report.keys(), ...unread, ...(settled ? [] : ['references to pages do not settle: some may say a page that is not theirs'])] };
};

export const embed: Api['embed'] = (file) => {
  if (typeof __PAGEHTML_PART !== 'string') throw new Error('the renderer is put in by the build: use the built package');
  let html = withoutPart(textOf(file));
  // A renderer in a file has no Brotli of its own, so it cannot read WOFF2: a copy as WOFF comes after such a font.
  const own = ownFonts(readHtml(html).tree), is = (a: EmbeddedFont, b: EmbeddedFont) => a.family === b.family && a.weight === b.weight && a.style === b.style && a.unicodeRange === b.unicodeRange;
  if (!hasBrotliDecoder() && own.some((f, i) => fontFormatOf(f.data) === 'woff2' && !own.some((g, j) => j > i && is(f, g)))) throw new Error(`a font of the file cannot be read: ${NO_BROTLI}`);
  const copies = own.filter((f, i) => fontFormatOf(f.data) === 'woff2' && !own.some((g, j) => j > i && is(f, g))).map((f) => `@font-face { font-family: ${JSON.stringify(f.family)}; font-weight: ${f.weight}; font-style: ${f.style}; src: url(data:font/woff;base64,${toBase64(sfntToWoff(woff2ToSfnt(f.data)))}) format("woff");${f.unicodeRange ? ` unicode-range: ${f.unicodeRange};` : ''}${f.sizeAdjust ? ` size-adjust: ${+(f.sizeAdjust * 100).toFixed(4)}%;` : ''} }`);
  if (copies.length) html = before(html, 'head', `<style>${copies.join('\n')}</style>`);
  const { layout } = laidOut(html, {});
  return before(html, 'body', `${PART_START}<script type="${CHECKPOINTS_TYPE}">${toBase64(layout.checkpoints())}</script>${__PAGEHTML_PART}${PART_END}`);
};
/** At the end of the head or of the body. The last end that is written is the one: a comment before it may say another. */
function before(html: string, name: 'head' | 'body', what: string): string {
  const ends = [...html.matchAll(new RegExp(`</${name}\\s*>`, 'gi'))], at = (name === 'head' ? ends[0] : ends[ends.length - 1])?.index;
  if (at === undefined) throw new Error(`the file has no </${name}>`);
  return html.slice(0, at) + what + html.slice(at);
}

/**
 * What a file in a frame may do: draw itself. What runs in it is taken off before the renderer goes in, for a script may leave
 * for another address, which no policy stops; and only the scripts of the renderer are let to run, by a word of this one frame.
 */
const policy = (word: string) => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${word}' 'strict-dynamic' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data:; font-src data:">`;
export const show: Api['show'] = (place, file) => {
  const frame = place.ownerDocument.createElement('iframe'), word = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''), html = embed(withoutCode(textOf(file)));
  frame.setAttribute('sandbox', 'allow-scripts allow-popups');
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
  frame.srcdoc = html.replace(/<head(?:\s[^>]*)?>/i, (h) => h + policy(word)).replace(__PAGEHTML_PART!, (part) => part.replaceAll('<script', `<script nonce="${word}"`));
  place.append(frame);
  return frame;
};

export const useBrotli: Api['useBrotli'] = (decode) => setBrotliDecoder(decode);
