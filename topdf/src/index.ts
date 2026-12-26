// A PDF of a PageHTML file, for a program of anyone. Few names, and all of them written in types.ts: what is behind them may
// change with no word to whoever uses this.
import { RunningHeads, setBrotliDecoder } from '../../layout/src/index';
import { writePdf } from '../../pdf/src/pdf';
import { loadSubsetter, type Subsetter } from '../../pdf/src/subset';
import { laidOut, notDoneIn, textOf } from '../../renderer/src/laid';
import { pressPdf } from './press';
import type { Api } from './types';

export type * from './types';
export { NoFontError } from '../../renderer/src/laid';

let wasm: Parameters<Api['useSubsetter']>[0] | undefined, subsetter: Promise<Subsetter> | undefined;
export const useSubsetter: Api['useSubsetter'] = (of) => { wasm = of; subsetter = undefined; };
export const useBrotli: Api['useBrotli'] = (decode) => setBrotliDecoder(decode);

interface Node { tagName?: string; value?: string; attrs?: { name: string; value: string }[]; childNodes?: Node[] }
/** The title and the language that the file itself says. A title inside a drawing is of the drawing. */
function saidOf(root: Node): { title?: string; lang?: string } {
  const html = root.childNodes?.find((n) => n.tagName === 'html'), head = html?.childNodes?.find((n) => n.tagName === 'head'), title = head?.childNodes?.find((n) => n.tagName === 'title');
  return { title: title?.childNodes?.map((c) => c.value ?? '').join('').trim() || undefined, lang: html?.attrs?.find((a) => a.name === 'lang')?.value.trim() || undefined };
}

export const toPdf: Api['toPdf'] = async (file, options = {}) => {
  const laid = laidOut(textOf(file), options), { r, layout } = laid;
  if (wasm && !subsetter) { subsetter = Promise.resolve(typeof wasm === 'function' ? wasm() : wasm).then(loadSubsetter); subsetter.catch(() => { subsetter = undefined; }); }
  const how = { heads: new RunningHeads(layout, r.page), subset: await subsetter, bookmarks: options.bookmarks, links: options.links, producer: '@pagehtml/pdf', ...saidOf(r.tree.root as Node) };
  return { ...(options.print ? pressPdf(layout, options.print, r.page, how) : { bytes: writePdf(layout, how), findings: [] }), pages: layout.pages.length, ...notDoneIn(laid) };
};
