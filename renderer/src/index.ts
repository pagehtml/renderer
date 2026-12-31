// The pages of a PageHTML file for a program of anyone. Few names, and all of them written in types.ts: what is behind them
// may change with no word to whoever uses this.
import { CHECKPOINTS_TYPE, PART_END, PART_START, toBase64, withoutPart, type EmbeddedFont } from '../../document/src/write';
import { fontFormatOf } from '../../document/src/fonts';
import { readHtml } from '../../document/src/parse';
import { withoutCode } from '../../document/src/code';
import { Geometry, hasBrotliDecoder, holdsFloats, RunningHeads, setBrotliDecoder, sfntToWoff, turnedBox, woff2ToSfnt } from '../../layout/src/index';
import { fontsIn, withSomeFont } from './fonts';
import { laidOut, NO_BROTLI, notDoneIn, textOf } from './laid';
import type { Api, Line } from './types';

export type * from './types';
export { NoFontError } from './laid';

/** The renderer that goes into a file, as HTML. The build puts it here (render/node/self-part.ts). */
declare const __PAGEHTML_PART: string | undefined;

/** As it is seen: no soft hyphen, no place of an image, and no space at the end of a line. */
const seen = (s: string) => s.replace(/[\u00ad\ufffc]/g, '').replace(/[ \n]+$/, '');

export const paginate: Api['paginate'] = (file, options = {}) => {
  const laid = laidOut(textOf(file), options), { r, layout } = laid, { doc } = layout, heads = new RunningHeads(layout, r.page), geo = new Geometry(layout);
  const pages = layout.pages.map((_, k) => {
    const page = layout.pageAt(k), at = heads.contentOrigin(k), { width, height } = heads.size(k), notes = new Set((page.notes ?? []).map((s) => s.block));
    const whole = heads.turn(k);
    const lines = geo.linesOfPage(k).filter((pl) => pl.seen !== 0 && !holdsFloats(doc.get(pl.block), pl.line)).map((pl): Line => {
      const its = geo.piecesOf(pl).filter((p) => !p.space && p.width > 0), left = its.length ? Math.min(...its.map((p) => p.x)) : pl.left, right = its.length ? Math.max(...its.map((p) => p.x + p.width)) + (pl.hyphen?.width ?? 0) : left;
      // A line on its side is told by the box it takes on the sheet.
      const own = turnedBox(pl.turn, { x: left, y: pl.y, width: right - left, height: pl.height }), box = turnedBox(whole, { ...own, x: at.left + own.x, y: at.top + own.y }), turned = ((whole?.deg ?? 0) + (pl.turn?.deg ?? 0)) % 360;
      return { text: seen(doc.get(pl.block).text.slice(pl.line.start, pl.line.end)), ...box, baseline: at.top + pl.y + pl.baseline, ...(turned ? { turned } : {}), ...(notes.has(pl.block) ? { note: true as const } : {}) };
    }).sort((a, b) => (Math.abs(a.y - b.y) > 0.05 ? a.y - b.y : a.x - b.x));
    return { number: layout.pageNumber(k), side: layout.isRight(k) ? ('right' as const) : ('left' as const), width, height, lines, margins: heads.boxes(k).map((b) => ({ name: b.name, text: b.text.trim() })) };
  });
  const headings = doc.blocks.flatMap((b, i) => { const level = /^h([1-6])$/.exec(b.type)?.[1]; return level && layout.lines(i).length ? [{ text: seen(b.text), level: Number(level), page: geo.pageOfLine(b.id, 0) }] : []; });
  return { pages, headings, ...notDoneIn(laid) };
};

export const embed: Api['embed'] = (file) => {
  if (typeof __PAGEHTML_PART !== 'string') throw new Error('the renderer is put in by the build: use the built package');
  let html = withSomeFont(withoutPart(textOf(file)));
  // A renderer in a file has no Brotli of its own, so it cannot read WOFF2: a copy as WOFF comes after such a font.
  const own = fontsIn(readHtml(html)), is = (a: EmbeddedFont, b: EmbeddedFont) => a.family === b.family && a.weight === b.weight && a.style === b.style && a.unicodeRange === b.unicodeRange;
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
