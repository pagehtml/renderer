// Changes to a document. Every edit is one of these, so the layout knows which blocks to
// lay out again and an editor or a test can take any change back: `apply` returns the
// change that undoes it. Formatting is computed from the stylesheet (reform.ts);
// taking it back gives the blocks the look they had, without computing.
import { normalRuns, type Block, type CellPos, type Doc, type InlineStyle, type ListMark, type Run, type Wrap } from './model';
import { nextItem, paragraphStyles, withParagraphStyle } from './format';
import { elementOf, mainTree } from './serialize';
import { putCss, reform, renumbered, reformAll, restoreLooks, restyled, type Look1 } from './reform';
import type { PageSetup } from './page';
import { changeHead, type HeadEdit, changeSection, changeSide, putState, stateOf, type DocState, type SectionEdit, type SideEdit } from './sections';

export type Change =
  /** New text for a block. Without runs, they follow the edit (Doc.setText); with them, exactly these. */
  | { type: 'setText'; block: number; text: string; runs?: Run[]; anchors?: { id: string; offset: number }[] }
  /** Enter: the block splits at an offset. `rest` puts back a block that a join took; `id`, from Doc.newId, names the new block. */
  | { type: 'split'; block: number; offset: number; rest?: Block; runs?: Run[]; id?: number }
  /** The block and the one after it become one. */
  | { type: 'join'; block: number }
  /** A new block after another (null: first). With an id, that id (the inverse of a removal). */
  | { type: 'insert'; after: number | null; block: Omit<Block, 'id' | 'version'> & { id?: number } }
  | { type: 'remove'; block: number }
  /** Formatting of a stretch of text, over what its styles give it. */
  | { type: 'setRunStyle'; block: number; start: number; end: number; style: Partial<Omit<InlineStyle, 'key' | 'wrap' | 'lineHeight'>> }
  /** Other elements for blocks: a tag, classes, formatting in `style` (withStyle). `was`: the looks to put back, in the inverse. */
  | { type: 'setBlockStyle'; blocks: { block: number; element?: Wrap; list?: ListMark | null; /** As the file has it. */ unlist?: true; cell?: CellPos }[]; was?: Look1[] }
  /** Another text for the file's own `style` elements (stylesheetOf). */
  | { type: 'setStylesheet'; css: string[]; was?: Look1[] }
  /** A stretch of the text gets pages, a number or columns of its own (sections.ts). `state`: what to put back, in the inverse. */
  | { type: 'setSection'; edit?: SectionEdit | HeadEdit | SideEdit; state?: DocState };

export interface Applied {
  /** Blocks whose lines may differ now, new ones included. */
  changed: number[];
  /** Blocks that left the document. */
  removed: number[];
  /** The page setup, when the change gave another. */
  page?: PageSetup;
  inverse: Change;
}

const copyRuns = (r?: Run[]) => r?.map((x) => ({ ...x }));

export function apply(doc: Doc, c: Change): Applied {
  const out = change(doc, c);
  // The numbers after it: what a change of text does not touch.
  if (c.type !== 'setText' && c.type !== 'setRunStyle') for (const id of renumbered(doc)) if (!out.changed.includes(id)) out.changed.push(id);
  return out;
}

function change(doc: Doc, c: Change): Applied {
  switch (c.type) {
    case 'setText': {
      const b = doc.get(c.block);
      const inverse: Change = { type: 'setText', block: b.id, text: b.text, runs: copyRuns(b.runs), anchors: b.anchors?.map((a) => ({ ...a })) };
      doc.setText(b.id, c.text);
      if (c.runs) b.runs = copyRuns(c.runs);
      if (c.anchors) b.anchors = c.anchors.map((a) => ({ ...a }));
      return { changed: [b.id], removed: [], inverse };
    }
    case 'split': {
      const item = c.rest ? undefined : nextItem(doc, doc.get(c.block));
      const r = doc.split(c.block, c.offset, c.rest, c.runs, c.id);
      if (item && r.list === undefined) r.list = item;
      if (!c.rest) plain(doc, r);
      return { changed: [c.block, r.id], removed: [], inverse: { type: 'join', block: c.block } };
    }
    case 'join': {
      const a = doc.get(c.block);
      const at = a.text.length, runs = copyRuns(a.runs);
      const gone = doc.join(c.block);
      return { changed: [c.block], removed: [gone.id], inverse: { type: 'split', block: c.block, offset: at, rest: gone, runs } };
    }
    case 'setRunStyle': {
      const b = doc.get(c.block);
      const inverse: Change = { type: 'setText', block: b.id, text: b.text, runs: copyRuns(b.runs) };
      const runs: Run[] = [];
      for (const r of b.runs ?? []) {
        const x = Math.max(r.start, c.start), z = Math.min(r.end, c.end);
        if (z <= x && !(r.end === r.start && c.start === c.end)) { runs.push({ ...r }); continue; }
        if (x > r.start) runs.push({ ...r, end: x });
        runs.push({ ...r, start: x, end: z, style: restyled(doc, b, r.style, c.style) });
        if (z < r.end) runs.push({ ...r, start: z });
      }
      doc.setText(b.id, b.text);
      b.runs = normalRuns(runs);
      return { changed: [b.id], removed: [], inverse };
    }
    case 'setBlockStyle': {
      if (c.was) {
        const was = restoreLooks(doc, c.was);
        return { changed: was.map((l) => l.id), removed: [], inverse: { type: 'setBlockStyle', blocks: [], was } };
      }
      const was = reform(doc, c.blocks.map((x) => x.block), new Map(c.blocks.filter((x) => x.element).map((x) => [x.block, x.element!])), new Map(c.blocks.filter((x) => x.unlist || x.list !== undefined).map((x) => [x.block, x.unlist ? undefined : x.list])), undefined, new Map(c.blocks.filter((x) => x.cell).map((x) => [x.block, x.cell!])));
      return { changed: was.map((l) => l.id), removed: [], inverse: { type: 'setBlockStyle', blocks: [], was } };
    }
    case 'setStylesheet': {
      if (c.was) return putSheet(doc, c.css, c.was);
      const r = reformAll(doc, c.css);
      return { changed: r.was.map((l) => l.id), removed: [], page: mainTree(doc)?.page, inverse: { type: 'setStylesheet', css: r.css, was: r.was } };
    }
    case 'setSection': {
      const now = c.state && stateOf(doc);
      const r = c.edit ? ('head' in c.edit ? changeHead(doc, c.edit) : 'table' in c.edit ? changeSide(doc, c.edit) : changeSection(doc, c.edit)) : c.state && { changed: putState(doc, c.state), was: now!, page: c.state.tree.page };
      return { changed: r?.changed ?? [], removed: [], page: r?.page, inverse: { type: 'setSection', state: r?.was } };
    }
    case 'insert': {
      const b = doc.insert(c.after, c.block);
      plain(doc, b);
      return { changed: [b.id], removed: [], inverse: { type: 'remove', block: b.id } };
    }
    case 'remove': {
      const i = doc.indexOf(c.block);
      const after = i ? doc.blocks[i - 1].id : null;
      const b = doc.remove(c.block);
      const { version: _v, ...rest } = b;
      return { changed: [], removed: [b.id], inverse: { type: 'insert', after, block: { ...rest, runs: copyRuns(b.runs) } } };
    }
  }
}

/** A paragraph made after a heading, in a document with no paragraph to be like (newBlockAfter): the document's own paragraph, not one that looks as the heading. */
function plain(doc: Doc, b: Block) {
  if (b.type !== 'p' || !/^h[1-6]$/.test(elementOf(b)?.tag ?? '')) return;
  const style = paragraphStyles(doc).find((s) => s.tag === 'p') ?? { name: '', tag: 'p' };
  reform(doc, [b.id], new Map([[b.id, withParagraphStyle(b, style).element!]]));
}

/** The stylesheet that was, and with it the looks that were. */
function putSheet(doc: Doc, css: string[], looks: Look1[]): Applied {
  const before = putCss(doc, css);
  const was = restoreLooks(doc, looks);
  return { changed: was.map((l) => l.id), removed: [], page: mainTree(doc)?.page, inverse: { type: 'setStylesheet', css: before, was } };
}
