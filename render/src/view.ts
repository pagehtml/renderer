// Only the pages on screen are in the page. The view is a
// scrolling box as tall as all the pages; the pages in sight, and one on each side, are
// drawn in it at their place, and the rest are not there. After an edit, `refresh` draws
// again the pages in sight that the edit reached.
import { pageSize } from '../../document/src/page';
import { CARDS, type Cards, Geometry, marginsOf, NOTE_AREA, type Layout, type PlacedElement, type PlacedLine, type RunningHeads } from '../../layout/src/index';
import { blockElement, floatElement } from './line';
import { readElement } from './read';
import { artElement, cellElement, marginBoxElement, noteRuleElement, pageElement } from './page';

export interface ViewOptions {
  /** Space between pages, and above the first, px. */
  gap?: number;
  /** Pages drawn beyond each edge of the screen. */
  overscan?: number;
  /** What a screen reader calls page `number` (view.ts gives each page its text for one). Missing: the pages are read as they are drawn. */
  pageName?: (number: number) => string;
  /** A page was drawn, for the first time or again: an editor puts its caret and selection on it. */
  onDraw?: (page: number, el: HTMLElement) => void;
}

/** One page, drawn: its margin boxes, its lines (a block's lines on the page are one box), the line above its notes. */
export function drawPage(layout: Layout, geo: Geometry, heads: RunningHeads, k: number): HTMLElement {
  const origin = heads.contentOrigin(k);
  const { page, content } = pageElement(k, { ...heads.size(k), ...origin }, { width: layout.contentWidth(k), height: layout.contentHeight(k) }, heads.turn(k)?.deg);
  dressPage(page, heads, k);
  for (const b of heads.boxes(k)) page.appendChild(besideText(marginBoxElement(b, layout.resolver?.fonts.fallback ?? []), b.turn));
  // Under the text, as Word has them: one may reach into it (a watermark).
  for (const e of heads.elements(k)) page.insertBefore(besideText(runningElement(e), e.turn), content);
  const pg = layout.pageAt(k), into = turnedPage(layout, k, content);
  drawBlocks(layout, geo, k, into);
  const own = layout.noteRules(k);
  if (own) for (const b of own) into.appendChild(cellElement(b)).classList.add('pp-note-rule');
  else if (pg.noteRule !== undefined && pg.notes?.length) into.appendChild(noteRuleElement(pg.noteRule, pg.turn?.width ?? layout.contentWidth(k), layout.doc.get(pg.notes[0].block).dir, NOTE_AREA));
  return page;
}

/** The color of a page's paper and the line around it, under what is on the page. */
export function dressPage(page: HTMLElement, heads: RunningHeads, k: number) {
  const paper = heads.paper(k), frame = heads.frame(k);
  if (paper) { page.style.backgroundColor = paper; page.style.setProperty('print-color-adjust', 'exact'); page.style.setProperty('-webkit-print-color-adjust', 'exact'); }
  if (frame) { const el = Object.values(frame.border ?? {}).some((s) => s.art) ? artElement(frame) : cellElement(frame); el.className = 'pp-edge'; page.prepend(el); }
}

/** A running element where it stands on the page. Its blocks are of a document of their own: what looks for a line of the text passes over them. */
export function runningElement(e: PlacedElement): HTMLElement {
  const el = document.createElement('div');
  el.className = 'pp-running';
  el.dataset.box = e.box;
  el.style.cssText = `position:absolute;left:${e.x}px;top:${e.y}px;width:${e.width}px;height:${e.height}px`;
  drawBlocks(e.layout, e.geo, 0, el);
  for (const x of el.querySelectorAll<HTMLElement>('[data-block]')) { x.dataset.of = x.dataset.block; delete x.dataset.block; }
  return el;
}

/** The comments beside page k: a line from the text each speaks of, and its card. The box is as tall as the page. */
export function cardsElement(cards: Cards, k: number, height: number): HTMLElement {
  const el = document.createElement('div'), left = cards.side === 'left', at = Math.min(k, cards.main.pages.length - 1);
  el.className = 'pp-cards';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = `position:absolute;${left ? 'right' : 'left'}:100%;top:0;width:${CARDS.width + 2 * CARDS.edge}px;height:${height}px`;
  const put = (cls: string, css: string, id?: string) => { const x = document.createElement('div'); x.className = cls; x.style.cssText = `position:absolute;${css}`; if (id !== undefined) x.dataset.comment = id; el.appendChild(x); return x; };
  for (const c of cards.on(k)) {
    if (c.line !== undefined) {
      const m = marginsOf(cards.heads.kind(at)), side = left ? m.left : m.right, y0 = Math.min(c.line, c.y + 10), h = Math.abs(c.line - c.y - 10);
      // Out of the margin of the page along the line, and to the card.
      put('pp-lead', `${left ? 'right' : 'left'}:${-side}px;top:${c.line}px;width:${side + CARDS.edge / 2}px;border-top:1px dotted ${c.color}`);
      if (h > 0.5) put('pp-lead', `${left ? 'right' : 'left'}:${CARDS.edge / 2}px;top:${y0}px;height:${h}px;border-${left ? 'right' : 'left'}:1px dotted ${c.color}`);
      put('pp-lead', `${left ? 'right' : 'left'}:${CARDS.edge / 2}px;top:${c.y + 10}px;width:${CARDS.edge / 2}px;border-top:1px dotted ${c.color}`);
    }
    const card = put('pp-card', `left:${CARDS.edge}px;top:${c.y}px;width:${c.width}px;height:${c.height}px;box-sizing:border-box;background:#fff;border:0.75px solid #c9ced6;border-${left ? 'right' : 'left'}:3px solid ${c.color}`, c.id);
    const text = runningElement(c.element);
    text.style.left = `${left ? CARDS.pad : CARDS.pad + 1}px`; text.style.top = `${CARDS.pad}px`;
    card.appendChild(text);
  }
  return el;
}

/** What is drawn straight in it stands turned about a point of the page. */
function turned(t: { deg: number; x: number; y: number }): HTMLElement {
  const el = document.createElement('div');
  el.className = 'pp-turned';
  el.style.cssText = `position:absolute;left:0;top:0;width:0;height:0;transform-origin:${t.x}px ${t.y}px;transform:rotate(${t.deg}deg)`;
  return el;
}

/** What stands beside the text of a page written on its side, turned with it. */
export function besideText(el: HTMLElement, turn: { deg: number; x: number; y: number } | undefined): HTMLElement {
  if (!turn) return el;
  const into = turned(turn);
  into.appendChild(el);
  return into;
}

/** Where what is on page k is drawn: its content, or in it the page of a table on its side, which is drawn straight and turned whole. */
export function turnedPage(layout: Layout, k: number, content: HTMLElement): HTMLElement {
  const { turn } = layout.pageAt(k);
  return turn ? content.appendChild(turned(turn)) : content;
}

/** What goes past the edge of its page is not seen: it is there for the cut, or it is on the facing page. `turned`: its box is not where it is drawn. */
function cutToPage(el: HTMLElement, box: { x: number; y: number; width: number; height: number }, page: { x: number; y: number; width: number; height: number }, turned: boolean) {
  const past = [page.y - box.y, box.x + box.width - page.x - page.width, box.y + box.height - page.y - page.height, page.x - box.x];
  if (!turned && past.every((v) => v <= 0.01)) return;
  // From the element, whose corner may be off the box's by its border.
  const x = parseFloat(el.style.left), y = parseFloat(el.style.top), l = page.x - x, t = page.y - y;
  el.style.clipPath = `polygon(${[[l, t], [l + page.width, t], [l + page.width, t + page.height], [l, t + page.height]].map((p) => p.map((v) => `${v}px`).join(' ')).join(', ')})`;
}

/** What is put on a page behind its text, or over it: pictures, and boxes with their lines. */
export function drawPlaced(layout: Layout, k: number, content: HTMLElement, behind: boolean, all: PlacedLine[], drawLines = (lines: PlacedLine[], into: HTMLElement) => blocks(layout, lines, into)) {
  for (const o of layout.overlaysOf(k)) {
    if (o.z < 0 !== behind) continue;
    if (o.image) { const el = floatElement(o.image, layout); el.classList.add('pp-placed'); cutToPage(el, o.box, layout.paperOf(k).page, !!o.image.image.rotate); if (behind) el.classList.add('pp-behind'); content.appendChild(el); continue; }
    let into = content;
    if (o.turn) content.appendChild(into = turned({ deg: o.turn, x: o.box.x + o.box.width / 2, y: o.box.y + o.box.height / 2 }));
    for (const c of o.cells) into.appendChild(cellElement(c));
    for (const p of o.inside ?? []) into.appendChild(floatElement(p, layout));
    drawLines(all.filter((l) => l.over === o.table), into);
  }
}

/** The boxes and the lines of a page, in its content. */
function drawBlocks(layout: Layout, geo: Geometry, k: number, content: HTMLElement) {
  const pg = layout.pageAt(k), all = pg.turn ? geo.linesOfPage(k).map(({ turn: _t, ...l }) => l) : geo.linesOfPage(k);
  drawPlaced(layout, k, content, true, all);
  // Table cells' and paragraphs' backgrounds and borders first, under the text (CSS 2.1, Appendix E).
  for (const c of layout.boxesOf(pg)) content.appendChild(cellElement(c));
  for (const f of layout.floatsOf(pg)) content.appendChild(floatElement(f, layout));
  blocks(layout, all.filter((l) => !l.over), content);
  drawPlaced(layout, k, content, false, all);
}
function blocks(layout: Layout, lines: PlacedLine[], content: HTMLElement) {
  for (let a = 0; a < lines.length;) {
    let z = a + 1;
    // One box per block and column.
    while (z < lines.length && lines[z].block === lines[a].block && lines[z].dx === lines[a].dx) z++;
    const el = blockElement(layout.doc, layout, lines.slice(a, z)), t = lines[a].over ? undefined : lines[a].turn;
    content.appendChild(t ? turned(t) : el);
    if (t) content.lastChild!.appendChild(el);
    a = z;
  }
}

export class PageView {
  readonly sizer: HTMLElement;
  readonly gap: number;
  readonly overscan: number;
  onDraw?: ViewOptions['onDraw'];
  private pageName?: ViewOptions['pageName'];
  private drawn = new Map<number, HTMLElement>();
  private frame = 0;
  /** The comments beside the pages, or none. */
  private cards: Cards | null = null;
  showCards(cards: Cards | null) { this.cards = cards; this.refresh(0); }
  get cardsShown(): boolean { return !!this.cards; }
  private get room(): number { return this.cards ? CARDS.width + 2 * CARDS.edge : 0; }
  private lens = { scale: 1, pairs: false };
  /** How large the pages are drawn: 1 is their own size. */
  get scale(): number { return this.lens.scale; }
  /** Facing pages stand side by side, as in an open book. Comments beside the pages leave no room for it. */
  get pairs(): boolean { return this.lens.pairs && !this.cards; }
  /** Another size, or pairs. What was at the top of the screen stays there; with `at`, a place on the screen, what is under it. */
  look(lens: { scale?: number; pairs?: boolean }, at?: { x: number; y: number }) {
    const next = { ...this.lens, ...lens };
    if (next.scale === this.lens.scale && next.pairs === this.lens.pairs) return;
    // A gesture is many looks at one place: a part of a pixel that a scroll drops at each would add up.
    const kept = this.held, same = at && kept && kept.at.x === at.x && kept.at.y === at.y && kept.el.isConnected && kept.top === this.scroller.scrollTop && kept.left === this.scroller.scrollLeft;
    const held = at && (same ? kept : this.under(at));
    const k = Math.max(0, Math.min(this.layout.pages.length - 1, this.pageUnder(this.scroller.scrollTop + this.gap))), into = (this.scroller.scrollTop - this.pageTop(k)) / this.scale;
    const turned = next.pairs !== this.lens.pairs;
    this.lens = next;
    if (turned) { for (const el of this.drawn.values()) el.remove(); this.drawn.clear(); }
    this.resize();
    // The same pages at another size are not made again: a gesture changes it at every frame.
    for (const [j, el] of this.drawn) this.stand(j, el);
    this.scroller.scrollTop = held ? this.scroller.scrollTop + this.off(held).y : this.pageTop(k) + into * this.scale;
    if (held) this.scroller.scrollLeft += this.off(held).x;
    this.held = held && { ...held, top: this.scroller.scrollTop, left: this.scroller.scrollLeft };
    this.update();
  }
  private held?: { el: HTMLElement; x: number; y: number; at: { x: number; y: number }; top: number; left: number };
  /** The page at this place of the screen, or the nearest, and where in it, in its own units. */
  private under({ x, y }: { x: number; y: number }) {
    let best: { el: HTMLElement; x: number; y: number; at: { x: number; y: number } } | undefined, near = Infinity;
    for (const el of this.drawn.values()) {
      const r = el.getBoundingClientRect(), far = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (far < near) { near = far; best = { el, x: (x - r.left) / this.scale, y: (y - r.top) / this.scale, at: { x, y } }; }
    }
    return best;
  }
  /** How far it is now from where it was. */
  private off(h: { el: HTMLElement; x: number; y: number; at: { x: number; y: number } }) { const r = h.el.getBoundingClientRect(); return { x: r.left + h.x * this.scale - h.at.x, y: r.top + h.y * this.scale - h.at.y }; }
  /** The scale at which the pages, or a pair of them, fill a width. */
  fit(width: number): number { return width / (this.widest * (this.pairs ? 2 : 1) + this.room); }
  /** The scale at which the tallest page is as high as this. */
  fitHeight(height: number): number { return height / Math.max(1, ...(this.tops ? this.layout.pages.map((_, k) => this.heads.size(k).height) : [pageSize(this.heads.setup).height])); }
  /** The first of the pages that stand beside page k: of a pair, the first page is alone. */
  private rowStart(k: number): number { return this.pairs && k > 0 && !this.layout.opensPair(k) ? k - 1 : k; }
  private onScroll = () => { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.update(); }); };

  constructor(readonly scroller: HTMLElement, readonly layout: Layout, readonly heads: RunningHeads, readonly geo = new Geometry(layout), opts: ViewOptions = {}) {
    this.gap = opts.gap ?? 16;
    this.overscan = opts.overscan ?? 1;
    this.onDraw = opts.onDraw;
    this.pageName = opts.pageName;
    this.sizer = document.createElement('div');
    this.sizer.className = 'pp-pages';
    this.sizer.style.cssText = 'position:relative;margin:0 auto';
    scroller.appendChild(this.sizer);
    scroller.addEventListener('scroll', this.onScroll, { passive: true });
    this.resize();
    this.update();
  }

  /** Of pages of several sizes, or in pairs: the top of each, and of what is under the last. */
  private tops: number[] | null = null;
  private widest = 0;

  /** The height a page takes in the view, with the gap above it, when all are of one size. */
  private get step(): number { return pageSize(this.heads.setup).height * this.scale + this.gap; }

  /** Top of page k in the scrolling box, px. */
  pageTop(k: number): number { return this.around.top + (this.tops?.[k] ?? this.gap + k * this.step); }
  private around = { top: 0, bottom: 0 };
  /** Empty room over the first page and under the last, px of the screen. */
  makeRoom(around: { top: number; bottom: number }) {
    if (around.top === this.around.top && around.bottom === this.around.bottom) return;
    this.around = { ...around };
    this.resize();
    for (const [k, el] of this.drawn) this.stand(k, el);
    this.update();
  }

  /** The page at this height of the scrolling box: the gap under a page is the page's. Not held to the pages there are. */
  private pageUnder(y: number): number {
    y -= this.around.top;
    if (!this.tops) return Math.floor((y - this.gap) / this.step);
    let a = 0, z = this.tops.length - 1;
    while (a < z) { const m = (a + z + 1) >> 1; if (this.tops[m] <= y) a = m; else z = m - 1; }
    return a;
  }

  /** The pages in sight: [first, one past the last]. */
  inSight(): [number, number] {
    const n = this.layout.pages.length;
    const top = this.scroller.scrollTop, bottom = top + this.scroller.clientHeight;
    const from = this.rowStart(Math.max(0, this.pageUnder(top)));
    const to = Math.min(n, this.tops ? this.pageUnder(bottom) + 1 : Math.ceil((bottom - this.around.top - this.gap) / this.step));
    return [from, Math.max(from, to)];
  }

  /** The page whose middle is nearest the middle of the screen. */
  current(): number {
    const mid = this.scroller.scrollTop + this.scroller.clientHeight / 2;
    return this.rowStart(Math.max(0, Math.min(this.layout.pages.length - 1, this.pageUnder(mid + this.gap / 2))));
  }

  private resize() {
    this.tops = null;
    this.widest = pageSize(this.heads.setup).width;
    const n = this.layout.pages.length, { scale, pairs } = this;
    if (!this.heads.oneSize || pairs) {
      const tops: number[] = [];
      this.widest = 0;
      let top = this.gap, deep = 0;
      for (let k = 0; k < n; k++) {
        const { width, height } = this.heads.size(k);
        if (this.rowStart(k) === k && k) { top += deep * scale + this.gap; deep = 0; }
        tops.push(top);
        deep = Math.max(deep, height);
        this.widest = Math.max(this.widest, width);
      }
      this.tops = [...tops, top + deep * scale + this.gap];
    }
    this.sizer.style.width = `${(this.widest * (pairs ? 2 : 1) + this.room) * scale}px`;
    // For whoever keeps the sides of the box clear.
    this.scroller.style.setProperty('--pp-wide', this.sizer.style.width);
    const over = (this.cards?.count ?? 0) - n;
    this.sizer.style.height = `${this.pageTop(n) + (over > 0 ? over * (this.heads.size(n - 1).height + this.gap) * scale : 0) + this.around.bottom}px`;
  }

  /** Draw the pages in sight and their neighbours; take away the others. */
  update() {
    const [a, b] = this.inSight();
    const from = Math.max(0, a - this.overscan), to = Math.min(this.layout.pages.length, b + this.overscan * (this.pairs ? 2 : 1));
    for (const [k, el] of this.drawn) if (k < from || k >= to) { el.remove(); this.drawn.delete(k); }
    for (let k = from; k < to; k++) {
      if (this.drawn.has(k)) continue;
      const el = drawPage(this.layout, this.geo, this.heads, k);
      this.stand(k, el);
      if (this.pageName) this.readable(k, el);
      if (this.cards) this.beside(k, el);
      // In the order of the document: a page above the ones drawn goes before them.
      const after = [...this.drawn].filter(([j]) => j > k).sort((x, y) => x[0] - y[0])[0]?.[1];
      this.sizer.insertBefore(el, after ?? null);
      this.drawn.set(k, el);
      this.onDraw?.(k, el);
    }
  }

  /** The corner of page k in the box that holds the pages, px. */
  placeOf(k: number): { left: number; top: number } {
    const { scale, pairs } = this, free = this.widest - (this.tops ? this.heads.size(k).width : this.widest);
    // Of a pair, each touches the fold.
    return { left: ((this.cards?.side === 'left' ? this.room : 0) + (pairs ? (this.layout.isRight(k) ? this.widest : free) : free / 2)) * scale, top: this.pageTop(k) };
  }

  /** Where page k stands, and its size. */
  private stand(k: number, el: HTMLElement) {
    const { scale } = this, { left, top } = this.placeOf(k);
    el.style.position = 'absolute';
    el.style.top = `${top}px`;
    el.style.left = `${left}px`;
    el.style.transform = scale !== 1 ? `scale(${scale})` : '';
    el.style.transformOrigin = scale !== 1 ? '0 0' : '';
  }

  private beside(k: number, el: HTMLElement) {
    const { height } = this.heads.size(k), n = this.layout.pages.length;
    el.appendChild(cardsElement(this.cards!, k, height));
    // What no page had room for stands under the last.
    if (k === n - 1) for (let i = n; i < this.cards!.count; i++) { const more = cardsElement(this.cards!, i, height); more.style.top = `${(i - k) * (height + this.gap)}px`; el.appendChild(more); }
  }

  /** The page's text for a screen reader (read.ts), and what is drawn out of its way. */
  private readable(k: number, el: HTMLElement) {
    for (const c of el.children) c.setAttribute('aria-hidden', 'true');
    const read = readElement(this.layout, this.geo, k), box = el.querySelector<HTMLElement>('.pp-content')!.style;
    read.style.cssText = `left:${box.left};top:${box.top};width:${box.width};height:${box.height}${box.transform ? `;transform:${box.transform}` : ''}`;
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', this.pageName!(this.layout.pageNumber(k)));
    el.append(read);
  }

  /** Page k's element while it is drawn. */
  pageElement(k: number): HTMLElement | undefined { return this.drawn.get(k); }

  /** The pages drawn now. */
  drawnNow(): number[] { return [...this.drawn.keys()]; }

  /**
   * After an update of the layout: pages from `fromPage` on may differ (and when the page
   * count changed, every one after them is another page). Those in sight are drawn again.
   */
  refresh(fromPage: number, toPage = Infinity) {
    this.cards?.moved(this.geo);
    // A page may say how the one after it starts.
    if (this.heads.looksAhead) fromPage--;
    const before = `${this.sizer.style.width} ${this.tops?.join() ?? this.sizer.style.height}`;
    this.resize();
    const countChanged = before !== `${this.sizer.style.width} ${this.tops?.join() ?? this.sizer.style.height}`;
    for (const [k, el] of this.drawn) {
      if (k >= fromPage && (countChanged || k < toPage) || k >= this.layout.pages.length) { el.remove(); this.drawn.delete(k); }
    }
    // What the comments of a page take is of those before it too.
    if (this.cards) for (const [k, el] of this.drawn) { el.querySelectorAll('.pp-cards').forEach((x) => x.remove()); this.beside(k, el); }
    // The running heads may follow from any page before (string-set): pages in sight past
    // the edit are drawn again even when their lines stayed.
    this.update();
  }

  /** Scroll so that page k is at the top. */
  goTo(k: number) {
    this.scroller.scrollTop = this.pageTop(Math.max(0, Math.min(k, this.layout.pages.length - 1))) - this.gap;
    this.update();
  }

  /** Page k is brought in sight, when it is not. */
  show(k: number) {
    const s = this.scroller, top = this.pageTop(k), end = top + this.heads.size(k).height * this.scale + this.gap;
    if (top - this.gap < s.scrollTop) s.scrollTop = top - this.gap; else if (end > s.scrollTop + s.clientHeight) s.scrollTop = end - s.clientHeight;
    this.update();
  }

  /** Pages in the document now (for a measure of memory: only those in sight should be). */
  get drawnPages(): number { return this.drawn.size; }

  destroy() {
    this.scroller.removeEventListener('scroll', this.onScroll);
    if (this.frame) cancelAnimationFrame(this.frame);
    this.sizer.remove();
    this.drawn.clear();
  }
}
