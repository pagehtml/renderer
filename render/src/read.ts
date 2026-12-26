// What a screen reader reads of a page. The drawn lines are cut where
// the engine breaks them, and say nothing of headings, lists or tables; so they are hidden from
// it, and it reads this: the page's text in the order of the document, in elements with the
// roles it has there. Nobody sees it. Each paragraph lies where its lines are drawn, so the
// reader's frame and its clicks fall on the text itself.
import { altOf } from '../../document/src/image';
import { type Block, type CellPos } from '../../document/src/model';
import type { Geometry, Layout, PlacedLine } from '../../layout/src/index';

export const READ_CSS = `.pp-read, .pp-read div { position: static; }
.pp-read { position: absolute; color: transparent; pointer-events: none; user-select: none; -webkit-user-select: none; }
.pp-read .pp-said { position: absolute; overflow: hidden; margin: 0; font-size: 12px; line-height: 1.2; white-space: pre-wrap; }`;

const make = (role: string, attrs: Record<string, string | number> = {}) => {
  const el = document.createElement('div');
  if (role) el.setAttribute('role', role);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
};

/** The text of a block from one place to another: a span for another language, an image by its words, a note's call as a link. */
function say(into: HTMLElement, b: Block, from: number, to: number) {
  const lang = b.format?.base.lang;
  if (lang) into.lang = lang;
  const put = (text: string, l?: string) => {
    if (!text) return;
    if (!l || l === lang) { into.append(text); return; }
    const s = document.createElement('span');
    s.lang = l;
    s.textContent = text;
    into.append(s);
  };
  const runs = b.runs?.length ? b.runs : null;
  if (!runs) put(b.text.slice(from, to));
  for (const r of runs ?? []) {
    const a = Math.max(from, r.start), z = Math.min(to, r.end);
    if (z <= a) continue;
    if (r.image) {
      const alt = altOf(r.image), i = document.createElement('span');
      if (!alt) continue;
      i.setAttribute('role', 'img');
      i.setAttribute('aria-label', alt);
      into.append(i);
    } else if (r.note !== undefined) {
      const c = document.createElement('span');
      c.setAttribute('role', 'doc-noteref');
      c.textContent = b.text.slice(a, z);
      into.append(c);
    } else put(b.text.slice(a, z), r.style.lang);
  }
}

/** Page k for a screen reader. The element goes in the page, over its content box. */
export function readElement(layout: Layout, geo: Geometry, k: number): HTMLElement {
  const root = document.createElement('div');
  root.className = 'pp-read';
  const { turn } = layout.pageAt(k);
  if (turn) root.style.cssText = `transform-origin:${turn.x}px ${turn.y}px;transform:rotate(${turn.deg}deg)`;
  const { doc } = layout;
  // The rows a table shows again at the top of a page were read already.
  const again = new Set(layout.pageAt(k).slices.filter((s) => s.repeat).map((s) => s.block));
  // A block in two columns is one.
  const parts = new Map<number, PlacedLine[]>();
  for (const l of geo.linesOfPage(k)) { if (again.has(l.block)) continue; const p = parts.get(l.block); if (p) p.push(l); else parts.set(l.block, [l]); }

  const rows = new Map<CellPos['table'], Map<number, HTMLElement>>(), cells = new Map<CellPos, HTMLElement>(), tables = new Map<CellPos['table'], HTMLElement>();
  /** The cell's element, in its row and its table: made with what is in it. */
  const inCell = (c: CellPos, out: HTMLElement): HTMLElement => {
    const has = cells.get(c);
    if (has) return has;
    const T = c.table;
    let table = tables.get(T);
    if (!table) {
      table = make('table', { 'aria-rowcount': T.rows, 'aria-colcount': T.cols, dir: T.dir });
      tables.set(T, table);
      rows.set(T, new Map());
      (T.parent ? inCell(T.parent, out) : out).append(table);
    }
    const mine = rows.get(T)!;
    let row = mine.get(c.row);
    if (!row) {
      row = make('row', { 'aria-rowindex': c.row + 1 });
      mine.set(c.row, row);
      table.append(row);
      // The row whole, so a cell with nothing in it is one too.
      for (const x of T.cells.filter((y) => y.row === c.row).sort((x, y) => x.col - y.col)) {
        const el = make(x.row < T.headRows ? 'columnheader' : 'cell', { 'aria-colindex': x.col + 1, ...(x.colSpan > 1 && { 'aria-colspan': x.colSpan }), ...(x.rowSpan > 1 && { 'aria-rowspan': x.rowSpan }) });
        cells.set(x, el);
        row.append(el);
      }
    }
    return cells.get(c)!;
  };

  let list: HTMLElement | null = null, listIn: HTMLElement | null = null, note: string | undefined, noteEl: HTMLElement | null = null;
  for (const [id, lines] of parts) {
    const b = doc.get(id), i = doc.indexOf(id);
    const own = b.note ?? b.endnote;
    if (own === undefined) noteEl = null;
    // The role of one endnote is out of ARIA's use: it is a note.
    else if (!noteEl || note !== own) { noteEl = make(b.note === undefined ? 'note' : 'doc-footnote'); root.append(noteEl); }
    note = own;
    let at = noteEl ?? root;
    if (b.cell) at = inCell(b.cell, at);
    const marker = b.format?.marker;
    if (marker !== undefined) {
      if (!list || listIn !== at) { list = make('list'); listIn = at; at.append(list); }
      at = list;
    } else list = null;
    const level = /^h([1-6])$/.exec(b.type)?.[1];
    const el = marker !== undefined ? make('listitem') : level ? make('heading', { 'aria-level': level }) : make('paragraph');
    el.className = 'pp-said';
    el.dir = b.dir;
    el.dataset.block = String(id);
    const first = lines[0], here = lines.filter((l) => l.dx === first.dx), last = here[here.length - 1];
    el.style.cssText = `left:${(layout.style(i).insetLeft ?? 0) + (first.dx ?? 0)}px;top:${first.y}px;width:${layout.width(i, first.dx)}px;height:${last.y + last.height - first.y}px`;
    // The marker is not in the text. Not of a paragraph that goes on from the page before.
    if (marker && first.index === 0) el.append(`${marker} `);
    say(el, b, first.line.start, lines[lines.length - 1].line.end);
    at.append(el);
  }
  return root;
}
