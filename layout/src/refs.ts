// Page references (`target-counter(attr(href url), page)`): the text of each is the number
// of the page its target is on, known only once the pages are. Writing the numbers can move
// lines, and so pages, so the layout settles in rounds: write every number that is wrong,
// lay out again from the first block that changed, until no number changes.
import { cleanNumbers } from '../../document/src/serialize';
import { countedAt, countsOf, targetText } from '../../document/src/fields';
import { formatCounter, type CounterStyle } from '../../document/src/page';
import { normalRuns, type Block, type Doc, type Run } from '../../document/src/model';
import { Geometry } from './geometry';
import type { Layout } from './layout';

export interface RefsResult {
  /** Rounds of writing and laying out; 0 when every number was right. */
  rounds: number;
  /** Numbers written, over all rounds. */
  written: number;
  /** Every number is right. False only when the rounds ran out (a number that keeps moving its own target): those that do not settle show what the file says. */
  stable: boolean;
  /** Blocks whose text changed: an editor redraws them and keeps the caret where it was. */
  changed: number[];
}

/** Where each id points: its block and the offset in it. */
export function anchorsOf(layout: Layout): Map<string, { block: number; offset: number }> {
  const out = new Map<string, { block: number; offset: number }>();
  for (const b of layout.doc.blocks) for (const a of b.anchors ?? []) if (!out.has(a.id)) out.set(a.id, { block: b.id, offset: a.offset });
  return out;
}

/** The page (0-based) an id is on: the page of the line that holds its offset. Undefined for an id not in the document. */
export function pageOfTarget(layout: Layout, id: string, anchors = anchorsOf(layout), geo = new Geometry(layout)): number | undefined {
  const a = anchors.get(id);
  if (!a) return undefined;
  const lines = layout.lines(layout.doc.indexOf(a.block));
  let li = lines.findIndex((l, i) => a.offset < (lines[i + 1]?.start ?? Infinity));
  if (li < 0) li = lines.length - 1;
  return geo.pageOfLine(a.block, Math.max(0, li));
}

/** The text of block `from` is, or has in it by references to texts, that of block `what`. */
export function holds(doc: Doc, from: number, what: number, blockOf: (id: string) => number | undefined): boolean {
  const seen = new Set<number>(), todo = [from];
  for (let at = todo.pop(); at !== undefined; at = todo.pop()) {
    if (at === what) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const r of doc.get(at).runs ?? []) if (r.ref?.what === 'text') { const to = blockOf(r.ref.target); if (to !== undefined) todo.push(to); }
  }
  return false;
}

/** What a field shows now. Undefined: it stays as it is. */
function fieldText(layout: Layout, b: Block, r: Run, anchors: ReturnType<typeof anchorsOf>, geo: Geometry, before: Map<Run, string>): string | undefined {
  const { target, style, what } = r.ref!, clean = cleanNumbers(layout.doc);
  if (what === 'count') return undefined;
  if (what === 'all') return formatCounter(layout.stands?.count ?? layout.pages.length, style, clean);
  if (r.ref!.what === 'string') return layout.stands?.string(target, r.ref!.which) || undefined;
  if (what === 'text') {
    const at = anchors.get(target)?.block;
    // A text cannot hold itself, not by way of another either.
    return at === undefined || holds(layout.doc, at, b.id, (id) => anchors.get(id)?.block) ? undefined : targetText(layout.doc, at);
  }
  if (what === 'here') {
    const lines = layout.lines(layout.doc.indexOf(b.id)), li = lines.findIndex((_l, i) => r.start < (lines[i + 1]?.start ?? Infinity));
    return formatCounter(layout.pageNumber(geo.pageOfLine(b.id, Math.max(0, li))), style, clean);
  }
  const page = pageOfTarget(layout, target, anchors, geo);
  return page === undefined ? undefined : (before.get(r) ?? '') + formatCounter(layout.pageNumber(page), style, clean);
}

/** What each reference to a page says before its number: the chapter's (`target-counter()` of another counter). */
function prefixes(doc: Doc, anchors: ReturnType<typeof anchorsOf>): Map<Run, string> {
  const all = doc.blocks.flatMap((b) => (b.runs ?? []).flatMap((r) => { const p = r.ref && !r.ref.what ? r.ref.prefix : undefined, at = p && anchors.get(r.ref!.target); return at ? [{ r, block: at.block, parts: p! }] : []; }));
  return all.length ? new Map(countedAt(doc, all).map((t, i) => [all[i].r, t])) : new Map();
}

const COUNTS: CounterStyle[] = ['decimal', 'hebrew', 'lower-roman', 'upper-roman', 'lower-alpha', 'upper-alpha', 'pagehtml-daf'];
/** The signs of footnotes counted from the start of each page, in the way the first of them is written. One that is no number stays. Gives the blocks that changed. */
function numberNotes(layout: Layout, geo: Geometry, byPage = true): number[] {
  const { doc } = layout, clean = cleanNumbers(doc), out: number[] = [], first = new Map<string, Block>(), given = new Map<string, string>();
  for (const b of doc.blocks) if (b.note !== undefined && !first.has(b.note)) first.set(b.note, b);
  // Each area of the page has a count of its own.
  interface Count { style?: CounterStyle; page: number; n: number; all: Set<string> }
  const counts = new Map<string, Count>();
  for (const b of doc.blocks) {
    if (b.note !== undefined) continue;
    b.runs?.forEach((r, k) => {
      const note = r.note !== undefined && first.get(r.note);
      if (!note) return;
      const sign = b.text.slice(r.start, r.end);
      const area = note.format?.noteArea ?? '', c = counts.get(area) ?? counts.set(area, { page: -1, n: 0, all: new Set() }).get(area)!;
      c.style ??= COUNTS.find((s) => formatCounter(1, s) === sign.trim());
      if (!c.style) return;
      if (!c.all.size) for (let i = 1; i <= 1000; i++) { c.all.add(formatCounter(i, c.style)); if (clean) c.all.add(formatCounter(i, c.style, true)); }
      if (!c.all.has(sign.trim())) return;
      const had = given.get(r.note!);
      // A note called from two places is one, with the number of the first.
      if (had !== undefined) { if (sign.trim() !== had) { doc.setRefText(b.id, k, had); out.push(b.id); } return; }
      const lines = layout.lines(doc.indexOf(b.id)), li = lines.findIndex((_l, i) => r.start < (lines[i + 1]?.start ?? Infinity)), at = geo.pageOfLine(b.id, Math.max(0, li));
      if (at !== c.page && (byPage || c.page < 0)) { c.page = at; c.n = 0; }
      const want = formatCounter(++c.n, c.style, clean);
      given.set(r.note!, want);
      if (sign.trim() === want) return;
      // The sign stands at the start of the note too.
      const own = note.runs?.findIndex((x) => note.text.slice(x.start, x.end).trim() === sign.trim() && !note.text.slice(0, x.start).trim()) ?? -1;
      doc.setRefText(b.id, k, want);
      out.push(b.id);
      if (own >= 0) { doc.setRefText(note.id, own, want); out.push(note.id); return; }
      // Or it is the first word of its text, with nothing of its own around it.
      const from = note.text.length - note.text.trimStart().length, i = note.runs?.findIndex((x) => x.start <= from && x.end > from) ?? -1, x = note.runs?.[i], end = from + sign.trim().length;
      if (!x || x.ref || x.note !== undefined || x.image || x.end < end || note.text.slice(from, end) !== sign.trim() || !/^[\s.,:;)\]]/.test(note.text.slice(end))) return;
      note.runs!.splice(i, 1, { ...x, end: from }, { ...x, start: from, end }, { ...x, start: end });
      doc.setRefText(note.id, i + 1, want);
      note.runs = normalRuns(note.runs!);
      out.push(note.id);
    });
  }
  return out;
}

/** Layouts whose notes are counted from the start of each page. */
const byPage = new WeakSet<Layout>();

/**
 * Write the page number of every reference, and lay out again until they hold. Those that never do (a number whose
 * width moves its own target there and back) say what they said before: a guess is not written over it.
 */
export function fillReferences(layout: Layout, maxRounds = 8): RefsResult {
  const res: RefsResult = { rounds: 0, written: 0, stable: true, changed: [] };
  const changedAll = new Set<number>();
  /** What each reference said before the first round, and those that go back to it since they do not settle (core.md, number-stable). */
  const stored = new Map<Run, string>(), kept = new Set<Run>();
  for (let left = maxRounds; ; left--) {
    const anchors = anchorsOf(layout);
    const geo = new Geometry(layout);
    const changed: number[] = [], moving: { id: number; r: Run }[] = [];
    // The counters are of the text and not of its pages.
    for (const c of countsOf(layout.doc)) {
      const b = layout.doc.get(c.block), r = b.runs![c.run];
      if (b.text.slice(r.start, r.end) === c.text) continue;
      layout.doc.setRefText(b.id, c.run, c.text);
      res.written++;
      if (!changed.includes(b.id)) changed.push(b.id);
    }
    const before = prefixes(layout.doc, anchors);
    for (const b of layout.doc.blocks) {
      if (!b.runs?.some((r) => r.ref && r.ref.what !== 'count')) continue;
      let touched = false;
      for (let k = 0; k < b.runs.length; k++) {
        const r = b.runs[k];
        if (!r.ref || kept.has(r)) continue;
        const want = fieldText(layout, b, r, anchors, geo, before);
        if (!want || b.text.slice(r.start, r.end) === want) continue;
        if (!stored.has(r)) stored.set(r, b.text.slice(r.start, r.end));
        layout.doc.setRefText(b.id, k, want);
        res.written++;
        touched = true;
        moving.push({ id: b.id, r });
      }
      if (touched && !changed.includes(b.id)) changed.push(b.id);
    }
    // Numbered by page until now: from the first to the last again.
    const by = !!layout.page.noteRestart, renumber = by || byPage.has(layout);
    if (by) byPage.add(layout); else byPage.delete(layout);
    if (renumber) for (const id of numberNotes(layout, geo, by)) { res.written++; if (!changed.includes(id)) changed.push(id); }
    if (!changed.length) break;
    if (left <= 0) {
      res.stable = false;
      if (!moving.length) break;
      for (const { id, r } of moving) { kept.add(r); const k = layout.doc.get(id).runs!.indexOf(r); if (k >= 0) layout.doc.setRefText(id, k, stored.get(r)!); }
      left = maxRounds;
    }
    res.rounds++;
    for (const id of changed) changedAll.add(id);
    layout.update({ changed, removed: [] });
  }
  res.changed = [...changedAll];
  return res;
}
