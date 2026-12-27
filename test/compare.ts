import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'parse5';

/** What a result of a test is made of. */
export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** The rules of a suite, each as `module/rule`: the folders of its folders. */
export const rulesIn = (suite: string) => readdirSync(suite, { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => readdirSync(join(suite, d.name)).map((r) => `${d.name}/${r}`));

/** Where what a program gave is not what a test asks for: what the test names, and nothing of the rest. Lengths to a tenth of a pixel. Empty: it is. */
export function unlike(want: Json, got: unknown, at = ''): string[] {
  const no = [`${at || 'it'} is ${JSON.stringify(got)?.slice(0, 80)}, not ${JSON.stringify(want).slice(0, 80)}`];
  if (typeof want === 'number') return typeof got === 'number' && Math.abs(want - got) <= 0.1 ? [] : no;
  if (Array.isArray(want)) return !Array.isArray(got) ? no : got.length !== want.length ? [`${at} has ${got.length}, not ${want.length}`] : want.flatMap((w, i) => unlike(w, got[i], `${at}[${i}]`));
  if (want && typeof want === 'object') return !got || typeof got !== 'object' ? no : Object.entries(want).flatMap(([k, w]) => { const g = (got as Record<string, unknown>)[k]; return w === false ? (g ? [`${at}.${k} is there`] : []) : unlike(w, g, `${at}.${k}`); });
  return want === got ? [] : no;
}
/** Whether a program gave what a test asks for. */
export const holds = (want: Json, got: unknown) => !unlike(want, got).length;

interface Node { nodeName: string; value?: string; data?: string; attrs?: { name: string; value: string }[]; childNodes?: Node[]; content?: Node }
const isPart = (n: Node) => !!n.attrs?.some((x) => x.name === 'data-pagehtml-renderer');
/** The document of a file, as save-same has it: without the renderer part. `parts`: how many there are. */
function treeOf(html: string): { tree: Node; parts: number } {
  let parts = 0;
  const bare = (n: Node): Node => ({ ...n, childNodes: (n.childNodes ?? []).filter((c) => !isPart(c) || !++parts).map(bare) });
  const tree = bare(parse(html) as unknown as Node);
  return { tree, parts };
}
const NAME = 'data-pagehtml-block', text = (n: Node) => n.value ?? n.data;
/** Whether two trees are one document. The names of paragraphs that were added are no difference; a star is any name, and has to be there. */
function same(got: Node, want: Node): boolean {
  if (got.nodeName !== want.nodeName) return false;
  if (text(want) !== undefined) return text(got)!.replace(/\s+$/, '') === text(want)!.replace(/\s+$/, '');
  const g = new Map((got.attrs ?? []).map((x) => [x.name, x.value])), w = new Map((want.attrs ?? []).map((x) => [x.name, x.value]));
  for (const [k, v] of w) if (v === '*' && k === NAME ? !/^[0-7][\da-f]{7}$/.test(g.get(k) ?? '') : g.get(k) !== v) return false;
  for (const k of g.keys()) if (!w.has(k) && k !== NAME) return false;
  // White space between blocks may move with the renderer part.
  const kids = (n: Node) => (n.childNodes ?? []).filter((c, i, all) => !(c.nodeName === '#text' && !text(c)!.trim() && (!i || i === all.length - 1 || all[i - 1].nodeName !== '#text')));
  const a = kids(got), b = kids(want);
  return a.length === b.length && b.every((c, i) => same(a[i], c));
}
/** Whether two files are the same document, by save-same. */
export const sameFile = (got: string, want: string) => { const g = treeOf(got), w = treeOf(want); return g.parts <= 1 && w.parts <= 1 && same(g.tree, w.tree); };
