// Tabs: a paragraph with a tab in it is broken line by line,
// as a tab's width is known only when what is before it on its line is, and for a stop the
// text ends or centers on, what is after it too.
import type { TabStop } from '../../document/src/model';
import { INF, itemize, resorts, spaceWidth, measure, type Item, type Line, type LineTab, type ParagraphSpec, type ParagraphTabs } from './linebreak';
import type { Shaper } from './shape';

const EPS = 0.01;

/**
 * The stop a tab at `x` goes to, both from the block's start edge: the first of the
 * paragraph's own past it, of which the edge itself is one under a hanging first line; past
 * them all, the next of those at every `size`.
 */
export function nextStop(t: ParagraphTabs, x: number): TabStop {
  const own = t.stops.find((s) => s.at - t.origin > x + EPS);
  if (t.hanging && x < -EPS && !(own && own.at - t.origin < 0)) return { at: 0, align: 'start' };
  if (own) return { ...own, at: own.at - t.origin };
  if (t.size <= 0) return { at: Infinity, align: 'start' };
  return { at: (Math.floor((x + t.origin + EPS) / t.size) + 1) * t.size - t.origin, align: 'start' };
}

/** Width of text[a, b), its spaces at their own width. */
function wide(p: ParagraphSpec, shaper: Shaper, a: number, b: number): number {
  let w = 0;
  for (let k = a; k < b;) {
    if (p.text[k] === ' ' || p.text[k] === '\u00a0') { w += spaceWidth(p, shaper, k++); continue; }
    let e = k;
    while (e < b && p.text[e] !== ' ' && p.text[e] !== '\u00a0') e++;
    w += measure(p, shaper, k, e);
    k = e;
  }
  return w;
}

/**
 * What of the text after a tab is on the side of its start from the decimal sign of its first number.
 * A number is written left to right in every text, so from right to left that is its fraction, and a
 * number with none starts at the stop. With no number at all, all of the text.
 */
function whole(p: ParagraphSpec, shaper: Shaper, from: number): number {
  const rest = /^[^\t\n]*/.exec(p.text.slice(from))![0];
  const m = /\d(?:[\d.,]*\d)?/.exec(rest);
  if (!m) return Infinity;
  const a = from + m.index, z = a + m[0].length, sign = /[.,](?=\d+$)/.exec(m[0]);
  // A comma or a point with three digits after it, when the other sign or none is there too, parts thousands.
  const thousands = sign && m[0].length - sign.index === 4 && (sign[0] === ',' || (m[0].match(/\./g)!.length > 1));
  const at = sign && !thousands ? a + sign.index : z;
  return p.dir === 'rtl' ? wide(p, shaper, from, a) + wide(p, shaper, at, z) : wide(p, shaper, from, at);
}

/** One line as it fills: where its tabs stand and how wide they are. */
class Filling {
  /** The width of what is before the last tab, and of what is after it. */
  private x = 0;
  private after = 0;
  private stop: TabStop | null = null;
  private before = 0;
  readonly tabs: LineTab[] = [];
  spaces = 0;
  stretch = 0;
  limit: number;
  constructor(private readonly p: ParagraphSpec, private readonly shaper: Shaper, private readonly width: number) { this.limit = width; }

  /** The width of the last tab, given what is after it now. */
  private tab(): number {
    const s = this.stop;
    if (!s) return 0;
    const room = s.at - this.x;
    if (s.align === 'start') return Math.max(0, room);
    const back = s.align === 'end' ? this.after : s.align === 'center' ? this.after / 2 : Math.min(this.before, this.after);
    return Math.max(0, Math.min(room - back, this.limit - this.x - this.after));
  }
  get end(): number { return this.x + this.tab() + this.after; }
  /** The text after the last tab may be spread: it starts at its stop. */
  get spreads(): boolean { return !this.stop || this.stop.align === 'start'; }

  add(it: Item) {
    if (it.type === 'penalty') return;
    if (it.type === 'glue') { if (it.stretch < INF) { this.after += it.width; this.spaces++; this.stretch += it.stretch; } return; }
    if (!it.tab) { this.after += it.width; return; }
    this.close();
    this.x = this.end;
    this.after = 0;
    this.spaces = 0;
    this.stretch = 0;
    const t = this.p.tabs!, edge = this.width + t.room;
    let s = nextStop(t, this.x);
    // Past the end of the line there is no stop: the tab fills what is left of it. One that text
    // ends on, or a stop between the paragraph's end edge and its column's, is still there.
    if (s.at > edge + EPS) s = { ...s, at: Number.isFinite(this.width) ? (s.align === 'start' ? Math.max(this.x, this.limit) : edge) : this.x };
    if (s.at > this.limit) this.limit = s.align === 'start' ? edge : s.at;
    this.stop = s;
    this.before = s.align === 'decimal' ? whole(this.p, this.shaper, it.end) : 0;
    this.tabs.push({ at: it.start, width: 0, ...(s.leader ? { leader: s.leader } : {}) });
  }
  /** Settle the last tab's width. */
  close() { if (this.stop) this.tabs[this.tabs.length - 1].width = this.tab(); }
}

const legal = (items: Item[], i: number) => { const it = items[i]; return it.type === 'penalty' ? it.penalty < INF : it.type === 'glue' && i > 0 && items[i - 1].type === 'box'; };

/** A paragraph with tabs, line by line. */
export function breakTabs(p: ParagraphSpec, shaper: Shaper, width: number, items: Item[] = itemize(p, shaper)): Line[] {
  const lines: Line[] = [], mayPart = resorts(p, width);
  for (let from = 0; from < items.length;) {
    while (from < items.length - 1 && items[from].type !== 'box' && !(items[from].type === 'penalty' && (items[from] as { penalty: number }).penalty === -INF)) from++;
    let f = new Filling(p, shaper, width), at = -1, resort = -1, i = from;
    for (; i < items.length; i++) {
      const it = items[i], forced = it.type === 'penalty' && it.penalty === -INF;
      const may = mayPart && it.type === 'penalty' && !!it.resort;
      if ((may || legal(items, i)) && at < 0 && resort >= 0 && f.end > f.limit + EPS) { at = resort; break; }
      if (may) resort = i;
      if (legal(items, i)) {
        if (f.end + (it.type === 'penalty' ? it.width : 0) > f.limit + EPS && at >= 0) break;
        at = i;
        if (forced) break;
      }
      f.add(it);
    }
    // The line as it is, up to its break, without the space the break takes.
    let z = at;
    while (z > from && items[z - 1].type !== 'box') z--;
    f = new Filling(p, shaper, width);
    let start = -1, end = 0;
    for (let k = from; k < z; k++) { const it = items[k]; f.add(it); if (it.type === 'box' && it.end > it.start) { if (start < 0) start = it.start; end = it.end; } }
    f.close();
    const brk = items[at], last = at === items.length - 1;
    const forced = !last && brk.type === 'penalty' && brk.penalty === -INF;
    const gap = Math.max(0, width - f.end - (brk.type === 'penalty' ? brk.width : 0)), prev = lines.length ? lines[lines.length - 1].end : 0;
    const fills = !last && !forced && f.spreads && f.spaces > 0;
    lines.push({
      start: start < 0 ? prev : start, end: start < 0 ? prev : end, natural: f.end + (brk.type === 'penalty' ? brk.width : 0), spaces: f.spaces,
      wordSpacing: fills ? gap / f.spaces : 0, ratio: fills && f.stretch ? gap / f.stretch : 0, last,
      ...(forced ? { forced } : {}), ...(f.tabs.length ? { tabs: f.tabs } : {}), ...(brk.type === 'penalty' && brk.hyphen ? { hyphen: brk.width } : {}),
    });
    from = at + 1;
  }
  return lines;
}
