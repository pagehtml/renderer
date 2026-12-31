// A file, read and laid out with the fonts that are in it: what every package here begins with.
import { Doc } from '../../document/src/model';
import { fontFormatOf } from '../../document/src/fonts';
import { readHtml } from '../../document/src/parse';
import { type EmbeddedFont } from '../../document/src/write';
import { type ReadResult } from '../../document/src/html';
import { fillReferences, FontLibrary, hasBrotliDecoder, Layout, loadFace, pageGeometry, Shaper, StyleResolver } from '../../layout/src/index';
import { DEFAULT_FONT, fontsIn, withSomeFont } from './fonts';
import type { Options, Pagination } from './types';

export class NoFontError extends Error { constructor() { super('no font of the file can be read, so its lines cannot be measured: give one in options.fonts'); this.name = 'NoFontError'; } }

export const NO_BROTLI = 'it is WOFF2, which needs a Brotli decoder: give one to useBrotli()';
export const textOf = (file: Uint8Array | string) => (typeof file === 'string' ? file : new TextDecoder().decode(file));

/** The fonts to measure with, and what is wrong with those that cannot be read: their text is measured with another. */
function fontsOf(own: EmbeddedFont[], given: Options['fonts'] = []): { lib: FontLibrary; unread: string[] } {
  const lib = new FontLibrary([...new Set([...given.map((f) => f.family), DEFAULT_FONT])]);
  let read = 0;
  const unread: string[] = [];
  const add = (family: string, weight: number, style: string, src: Parameters<typeof loadFace>[0]) => { try { lib.add(family, weight, style as 'normal' | 'italic', loadFace(src)); read++; } catch (e) { unread.push(`the font ${family} ${weight} cannot be read: ${fontFormatOf(new Uint8Array(src.data)) === 'woff2' && !hasBrotliDecoder() ? NO_BROTLI : (e as Error).message}`); } };
  // Of two faces of a family that have a character, the last defined is drawn: those given come before the file's.
  for (const f of given) add(f.family, f.weight ?? 400, f.italic ? 'italic' : 'normal', { name: f.family, data: f.data });
  for (const f of own) add(f.family, f.weight, f.style, { name: `${f.family} ${f.weight} ${f.style}`, data: f.data, unicodeRange: f.unicodeRange, sizeAdjust: f.sizeAdjust });
  if (!read) throw Object.assign(new NoFontError(), { cause: unread.join('; ') || undefined });
  return { lib, unread };
}
export interface Laid { r: ReadResult; layout: Layout; shaper: Shaper; settled: boolean; unread: string[] }
export function laidOut(html: string, options: Options): Laid {
  const r = readHtml(options.fonts?.length ? html : withSomeFont(html)), shaper = new Shaper(), { lib, unread } = fontsOf(fontsIn(r), options.fonts);
  const layout = new Layout(new Doc(r.blocks), () => { throw new Error('no preset'); }, pageGeometry(r.page), shaper, 'optimal', new StyleResolver(lib));
  layout.breakAll(); layout.paginate();
  return { r, layout, shaper, unread: lib.unknown.has('math') ? [...unread, 'equations are not drawn: no font in the file has the numbers of mathematics, such as STIX Two Math'] : unread, settled: fillReferences(layout).stable };
}
/** What did not come out as the file says it. */
export const notDoneIn = ({ r, shaper, unread, settled }: Laid): Pick<Pagination, 'missing' | 'notDone'> => ({
  missing: [...shaper.missing].map((c) => String.fromCodePoint(c)),
  notDone: [...r.report.keys(), ...unread, ...(settled ? [] : ['references to pages do not settle: some may say a page that is not theirs'])],
});
