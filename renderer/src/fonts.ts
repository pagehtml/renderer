// A document that carries no font cannot be measured, and its lines would end elsewhere on every computer. It is given one:
// Noto Serif, in the parts that its text needs.
import { parse } from 'parse5';
import { Doc } from '../../document/src/model';
import { fromBase64, withFonts, type EmbeddedFont } from '../../document/src/write';
import { GENERIC, type AppFace } from '../../document/src/fonts';
import { readHtml } from '../../document/src/parse';
import { type ReadResult } from '../../document/src/html';
import { chooseFonts, embeddedFonts, usage } from '../../document/src/fonts';
import { draws, loadFace } from '../../layout/src/index';

export const DEFAULT_FONT = 'Noto Serif';
/** Put in by the build (node/fonts.ts). */
declare const __PAGEHTML_FONTS: { weight: number; style: 'normal' | 'italic'; unicodeRange: string; data: string }[] | undefined;

let faces: AppFace[] | undefined;
const given = typeof __PAGEHTML_FONTS === 'undefined' ? [] : __PAGEHTML_FONTS;
// Hebrew has no italic there: its upright letters stand for it, or words in italic would be left with no font.
const upright = given.filter((f) => f.style === 'normal' && !given.some((g) => g.style === 'italic' && g.unicodeRange === f.unicodeRange)).map((f) => ({ ...f, style: 'italic' as const }));
const facesOf = (): AppFace[] => (faces ??= [...given, ...upright].map(({ data, ...what }) => {
  const bytes = fromBase64(data), { covers } = loadFace({ name: DEFAULT_FONT, data: bytes, unicodeRange: what.unicodeRange });
  return { family: DEFAULT_FONT, ...what, data: bytes, format: 'woff', covers: (cp) => draws(covers, cp), embeddable: true };
}));

interface Node { tagName?: string; value?: string; childNodes?: Node[]; sourceCodeLocation?: { startOffset: number } | null }
const sheets = (n: Node): string[] => (n.tagName === 'style' ? [(n.childNodes ?? []).map((c) => c.value ?? '').join('')] : (n.childNodes ?? []).flatMap(sheets));
/** Every font that the file carries, whichever program put it there. The reader leaves out those that a save of ours will choose again. */
export const fontsIn = (r: ReadResult): EmbeddedFont[] => embeddedFonts(sheets(r.tree.root as unknown as Node).filter((t) => t.includes('@font-face')).join('\n'));

/** Before the first sheet of the file, so that whatever the file says of its fonts comes after it. */
function withRule(html: string): string {
  const root = parse(html, { sourceCodeLocationInfo: true }) as unknown as Node, head = root.childNodes?.find((n) => n.tagName === 'html')?.childNodes?.find((n) => n.tagName === 'head');
  const at = head?.childNodes?.find((n) => n.tagName === 'style')?.sourceCodeLocation?.startOffset ?? html.search(/<\/head\s*>/i);
  return at < 0 ? html : `${html.slice(0, at)}<style>html { font-family: "${DEFAULT_FONT}"; }</style>\n${html.slice(at)}`;
}

/** The file as it is when it carries a font, whether or not it can be read here. Else with one, under the names that its text asks for. */
export function withSomeFont(html: string): string {
  let r = readHtml(html);
  if (fontsIn(r).length || !facesOf().length) return html;
  // Text that names no font at all would be drawn in the one that the browser is set to.
  if ([...usage(new Doc(r.blocks), r.page).values()].some(({ style }) => style.fontFamily.every((f) => GENERIC.has(f.toLowerCase())))) { html = withRule(html); r = readHtml(html); }
  return withFonts(html, chooseFonts(new Doc(r.blocks), { faces: (f) => (f.toLowerCase() === DEFAULT_FONT.toLowerCase() ? facesOf() : []), fallback: [DEFAULT_FONT], substitutes: [DEFAULT_FONT] }, [], r.page).fonts);
}
