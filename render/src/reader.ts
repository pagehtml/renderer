// Reading and navigation in the browser: a bar on top (title, contents,
// previous and next, the page number out of the total, the view), three views (continuous scroll, one page, two pages side
// by side as in an open book), a side panel with the headings, keyboard and touch. It shows pages the layout already made: it
// never changes a line or a page.
import { directionIn } from '../../document/src/direction';
import { hrefIn } from '../../document/src/marks';
import { saidOf } from '../../document/src/image';
import { Geometry, pageOfTarget, type Layout, type RunningHeads } from '../../layout/src/index';
import { RENDER_CSS } from './line';
import { PRINT_CSS, printable } from './print';
import { readerWords } from './reader-words';
import { drawPage, PageView } from './view';

export type ViewMode = 'scroll' | 'single' | 'spread';

const BAR = 44;
/** Where a link out of the document may go. */
export const OUT = /^(?:https?:\/\/|mailto:|tel:)/i;
const unescaped = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const NARROW = 720;
/** The sign of PageHTML (brand/pagehtml/color.svg), for the tab of a browser: of the window that shows the file, and not written in the file. */
export const SIGN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><path fill="#0E8F86" d="M212 96H812V560L512 690 212 560z"/><path fill="#17324D" d="M212 656L512 786 812 656V928H212z"/></svg>';
/** What this renderer is made of, with the licences: node/self-part.ts puts it here. */
declare const __PP_NOTICES: string | undefined;

const CSS = `
:host { all: initial; position: fixed; inset: 0; z-index: 2147483647; background: #8a8a8a; font: 14px system-ui, -apple-system, "Segoe UI", sans-serif; color: #eee; }
.pp-bar { position: absolute; top: 0; left: 0; right: 0; height: ${BAR}px; display: flex; align-items: center; gap: 8px; padding: 0 10px; box-sizing: border-box; background: #222; z-index: 3; }
.pp-bar button, .pp-bar select, .pp-bar input { font: inherit; color: #eee; background: #3a3a3a; border: 1px solid #555; border-radius: 4px; height: 30px; padding: 0 8px; }
.pp-bar button:disabled { opacity: .35; }
.pp-bar input { width: 4.5em; text-align: center; direction: ltr; }
.pp-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.pp-of { white-space: nowrap; direction: ltr; font-variant-numeric: tabular-nums; }
.pp-range { color: #f8b4b4; white-space: nowrap; }
.pp-range:empty { display: none; }
.pp-area { position: absolute; top: ${BAR}px; left: 0; right: 0; bottom: 0; overflow: hidden; touch-action: pan-y; }
.pp-scroller { position: absolute; inset: 0; overflow: auto; }
.pp-stage { position: absolute; inset: 0; display: flex; align-items: flex-start; justify-content: center; }
.pp-spread { display: flex; gap: 0; transform-origin: top center; margin-top: 16px; }
/* The bar's colours stop here: a page is black on white unless its text says otherwise. */
.pp-page { position: relative; background: #fff; color: #000; box-shadow: 0 1px 6px rgba(0,0,0,.35); }
.pp-content { position: absolute; }
.pp-toc { position: absolute; top: ${BAR}px; bottom: 0; width: min(340px, 85vw); background: #fafafa; color: #222; overflow: auto; box-shadow: 0 0 12px rgba(0,0,0,.4); z-index: 2; padding: 8px 0; box-sizing: border-box; }
[hidden] { display: none !important; }
.pp-toc a { display: flex; gap: 8px; padding: 6px 14px; color: inherit; text-decoration: none; cursor: pointer; }
.pp-toc a:hover { background: #e8e8e8; }
.pp-toc a[aria-current="true"] { background: #dde7f7; font-weight: 600; }
.pp-toc .pp-n { margin-inline-start: auto; color: #666; font-variant-numeric: tabular-nums; }
.pp-line { cursor: auto; }
.pp-about { position: absolute; top: ${BAR + 16}px; left: 50%; transform: translateX(-50%); width: min(640px, 92vw); max-height: calc(100% - ${BAR + 32}px); box-sizing: border-box; padding: 16px; overflow: auto; background: #fafafa; color: #222; box-shadow: 0 0 12px rgba(0,0,0,.4); z-index: 4; }
.pp-about pre { white-space: pre-wrap; direction: ltr; text-align: left; font: 12px/1.5 ui-monospace, monospace; }
.pp-about button { font: inherit; }
`;

export interface ReaderState {
  mode: ViewMode;
  /** The current page, 0-based: the one in the middle (scroll), shown, or chosen in the spread. */
  page: number;
  total: number;
  /** The pages on screen now, in reading order. */
  shown: number[];
  /** Left to right as drawn: the page at the left first. */
  drawnLeftToRight: number[];
  prevDisabled: boolean;
  nextDisabled: boolean;
  tocOpen: boolean;
  /** The heading whose chapter the current page is in, or -1. */
  chapter: number;
  range: string;
  label: string;
}

export class Reader {
  readonly root: ShadowRoot;
  readonly geo: Geometry;
  readonly rtl: boolean;
  private mode: ViewMode = 'scroll';
  private cur = 0;
  private view: PageView;
  private scroller: HTMLElement;
  private stage: HTMLElement;
  private area: HTMLElement;
  private toc: HTMLElement;
  private about: HTMLElement;
  private input: HTMLInputElement;
  private of: HTMLElement;
  private range: HTMLElement;
  private prev: HTMLButtonElement;
  private next: HTMLButtonElement;
  private select: HTMLSelectElement;
  private headings: { id: number; text: string; level: number; page: number; el: HTMLAnchorElement }[] = [];

  constructor(host: HTMLElement, readonly layout: Layout, readonly heads: RunningHeads, title: string, lang = '') {
    this.geo = new Geometry(layout);
    const blocks = layout.doc.blocks;
    this.rtl = blocks.filter((b) => b.dir === 'rtl').length * 2 >= blocks.length;
    const right = this.rtl, say = readerWords(lang, right);
    this.root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS + RENDER_CSS + PRINT_CSS;
    const bar = el('div', 'pp-bar');
    bar.dir = right ? 'rtl' : 'ltr';
    bar.lang = say.lang;
    const tocBtn = button(say.contents, () => this.toggleToc());
    tocBtn.setAttribute('aria-label', say.contents);
    this.prev = button(right ? '→' : '←', () => this.step(-1));
    this.prev.setAttribute('aria-label', say.previous);
    this.next = button(right ? '←' : '→', () => this.step(1));
    this.next.setAttribute('aria-label', say.next);
    this.input = document.createElement('input');
    this.input.inputMode = 'numeric';
    this.input.setAttribute('aria-label', say.page);
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') this.jumpTo(this.input.value);
      if (e.key === 'Escape') { this.input.blur(); this.updateBar(); }
    });
    this.of = el('span', 'pp-of');
    this.range = el('span', 'pp-range');
    this.select = document.createElement('select');
    this.select.setAttribute('aria-label', say.view);
    for (const [v, t] of [['scroll', say.scroll], ['single', say.page], ['spread', say.pair]] as const) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = t;
      this.select.appendChild(o);
    }
    this.select.addEventListener('change', () => this.setMode(this.select.value as ViewMode));
    const says = say.about, aboutBtn = button('ⓘ', () => this.toggleAbout());
    aboutBtn.setAttribute('aria-label', says);
    aboutBtn.title = says;
    // Of the renderer, and not of the document: it is on none of its pages.
    this.about = el('div', 'pp-about');
    this.about.hidden = true;
    this.about.tabIndex = -1;
    this.about.dir = directionIn(say.lang);
    this.about.lang = say.lang;
    this.about.setAttribute('role', 'dialog');
    this.about.setAttribute('aria-label', says);
    const head = el('h2', ''), what = el('p', ''), all = el('pre', '');
    head.textContent = says;
    what.textContent = say.aboutText;
    all.textContent = typeof __PP_NOTICES === 'string' ? __PP_NOTICES : '';
    this.about.append(head, what, all, button(say.close, () => { this.toggleAbout(false); aboutBtn.focus(); }));
    const titleEl = el('span', 'pp-title');
    titleEl.textContent = title;
    // A frame that shows a file may not be allowed to open the window of the browser, and its button would do nothing.
    const prints = window === window.top && typeof print === 'function' ? [button(say.print, () => print())] : [];
    for (const b of prints) { b.className = 'pp-print'; b.title = say.printHint; }
    bar.append(tocBtn, titleEl, this.prev, this.input, this.of, this.next, this.range, this.select, ...prints, aboutBtn);
    this.area = el('div', 'pp-area');
    this.scroller = el('div', 'pp-scroller');
    this.stage = el('div', 'pp-stage');
    this.stage.hidden = true;
    this.area.append(this.scroller, this.stage);
    this.toc = el('nav', 'pp-toc');
    this.toc.hidden = true;
    this.toc.dir = right ? 'rtl' : 'ltr';
    this.toc.style[right ? 'right' : 'left'] = '0';
    this.root.append(style, bar, this.area, this.toc, this.about);
    // The name a browser gives to the PDF.
    if (title && !document.title) document.title = title;
    if (!document.querySelector('link[rel~="icon"]')) {
      const icon = document.createElement('link');
      icon.rel = 'icon'; icon.type = 'image/svg+xml'; icon.href = `data:image/svg+xml,${encodeURIComponent(SIGN)}`;
      document.head.append(icon);
    }
    printable(this.root, layout, this.geo, heads);
    this.buildToc();
    this.view = new PageView(this.scroller, layout, heads, this.geo);
    this.scroller.addEventListener('scroll', () => {
      if (this.mode !== 'scroll') return;
      const c = this.view.current();
      if (c !== this.cur) { this.cur = c; this.updateBar(); }
    }, { passive: true });
    this.area.addEventListener('click', (e) => this.onClick(e));
    this.listenKeys();
    this.listenSwipe();
    addEventListener('resize', () => { if (this.mode !== 'scroll') this.drawStage(); });
    this.updateBar();
  }

  get pages(): number { return this.layout.pages.length; }

  /** The pages of the spread page k is in: the first alone, then 2–3, 4–5… (1-based), in reading order; from the first, when the book opens at one. */
  spreadOf(k: number): number[] {
    const p = Math.max(0, k), f = this.layout.facing(p);
    return f < 0 ? [p] : [Math.min(p, f), Math.max(p, f)];
  }

  private shown(): number[] {
    if (this.mode === 'single') return [this.cur];
    if (this.mode === 'spread') return this.spreadOf(this.cur);
    const [a, b] = this.view.inSight();
    return Array.from({ length: b - a }, (_, i) => a + i);
  }

  state(): ReaderState {
    const shown = this.shown();
    const drawn = this.mode === 'scroll' ? shown : this.rtl ? [...shown].reverse() : shown;
    const ch = this.chapterOf(this.cur);
    return {
      mode: this.mode, page: this.cur, total: this.pages, shown, drawnLeftToRight: drawn,
      prevDisabled: this.prev.disabled, nextDisabled: this.next.disabled, tocOpen: !this.toc.hidden,
      chapter: ch >= 0 ? this.headings[ch].id : -1, range: this.range.textContent ?? '', label: this.input.value,
    };
  }

  setMode(m: ViewMode) {
    const keep = this.cur;
    this.mode = m;
    this.select.value = m;
    this.scroller.hidden = m !== 'scroll';
    this.stage.hidden = m === 'scroll';
    this.goTo(keep);
  }

  /** Show page k (0-based) and make it the current page. */
  goTo(k: number) {
    this.cur = Math.max(0, Math.min(this.pages - 1, k));
    if (this.mode === 'scroll') this.view.goTo(this.cur);
    else this.drawStage();
    this.updateBar();
  }

  /** Previous or next: a page, or a spread. In a spread the current page becomes the first of the new one in reading order. */
  step(d: 1 | -1) {
    if (this.mode === 'spread') {
      const s = this.spreadOf(this.cur);
      const k = d > 0 ? s[s.length - 1] + 1 : s[0] - 1;
      if (k < 0 || k >= this.pages) return;
      this.goTo(this.spreadOf(k)[0]);
    } else {
      const k = this.cur + d;
      if (k >= 0 && k < this.pages) this.goTo(k);
    }
  }

  /** A number typed in the page field: its place from the start of the file. Out of range: stay, and say what the range is. */
  jumpTo(text: string) {
    const n = Number(text.trim());
    if (!Number.isInteger(n) || n < 1 || n > this.pages) {
      this.range.textContent = `1–${this.pages}`;
      this.input.value = String(this.cur + 1);
      return;
    }
    this.range.textContent = '';
    // Done typing: the field shows the current page again as the reader moves.
    this.input.blur();
    this.goTo(n - 1);
  }

  toggleAbout(open = this.about.hidden) {
    this.about.hidden = !open;
    if (open) this.about.focus();
  }

  toggleToc(open = this.toc.hidden) {
    this.toc.hidden = !open;
    if (open) this.markChapter();
  }

  private drawStage() {
    const pages = this.spreadOrSingle();
    const wrap = el('div', 'pp-spread');
    wrap.style.direction = this.rtl ? 'rtl' : 'ltr';
    for (const k of pages) wrap.appendChild(drawPage(this.layout, this.geo, this.heads, k));
    const aw = this.area.clientWidth - 32, ah = this.area.clientHeight - 32;
    const sizes = pages.map((k) => this.heads.size(k));
    const scale = Math.min(aw / sizes.reduce((w, s) => w + s.width, 0), ah / Math.max(...sizes.map((s) => s.height)));
    wrap.style.transform = `scale(${scale > 0 ? scale : 1})`;
    this.stage.replaceChildren(wrap);
  }

  private spreadOrSingle(): number[] {
    return this.mode === 'spread' ? this.spreadOf(this.cur) : [this.cur];
  }

  private updateBar() {
    const n = this.pages;
    if (this.root.activeElement !== this.input) this.input.value = String(this.cur + 1);
    this.of.textContent = `/ ${n}`;
    const shown = this.mode === 'spread' ? this.spreadOf(this.cur) : [this.cur];
    this.prev.disabled = shown[0] <= 0;
    this.next.disabled = shown[shown.length - 1] >= n - 1;
    if (!this.toc.hidden) this.markChapter();
  }

  private buildToc() {
    const doc = this.layout.doc;
    doc.blocks.forEach((b) => {
      const m = /^h([1-6])$/.exec(b.type);
      if (!m || b.note !== undefined || !b.text.trim()) return;
      const a = document.createElement('a');
      const t = el('span', 'pp-t');
      t.textContent = saidOf(b).replace(/\n/g, ' ');
      const page = this.layout.pageOfBlock(b.id);
      const num = el('span', 'pp-n');
      num.textContent = String(page + 1);
      a.append(t, num);
      a.style.paddingInlineStart = `${14 + (Number(m[1]) - 1) * 14}px`;
      a.addEventListener('click', () => {
        this.goTo(page);
        if (innerWidth < NARROW) this.toggleToc(false);
      });
      this.toc.appendChild(a);
      this.headings.push({ id: b.id, text: t.textContent, level: Number(m[1]), page, el: a });
    });
  }

  private chapterOf(k: number): number {
    let c = -1;
    for (let i = 0; i < this.headings.length && this.headings[i].page <= k; i++) c = i;
    return c;
  }

  private markChapter() {
    const c = this.chapterOf(this.cur);
    this.headings.forEach((h, i) => h.el.setAttribute('aria-current', String(i === c)));
  }

  /** A page reference in the text takes the reader to its target. */
  private onClick(e: Event) {
    const line = (e.target as HTMLElement).closest?.('.pp-line') as HTMLElement | null;
    if (!line?.dataset.block) return;
    const b = this.layout.doc.get(Number(line.dataset.block)), href = this.linkAt(e as MouseEvent, line, b.id);
    if (href && OUT.test(href)) { open(href, '_blank', 'noopener,noreferrer'); return; }
    const target = href?.startsWith('#') ? unescaped(href.slice(1)) : b.runs?.find((r) => r.ref?.target)?.ref?.target;
    if (!target) return;
    const page = pageOfTarget(this.layout, target, undefined, this.geo);
    if (page !== undefined) this.goTo(page);
  }

  /** The link under a click: the runs of a line are not elements of their own, so by the places of the words. */
  private linkAt(e: MouseEvent, line: HTMLElement, block: number): string | undefined {
    const runs = this.layout.doc.get(block).runs?.filter((r) => hrefIn(r.style) !== undefined && !r.ref);
    const k = Number((line.closest('[data-page]') as HTMLElement | null)?.dataset.page), pl = runs?.length && !Number.isNaN(k) ? this.geo.linesOfPage(k).find((l) => l.block === block && l.index === Number(line.dataset.line)) : undefined;
    if (!pl) return undefined;
    const box = line.closest('[data-page]')!.querySelector<HTMLElement>('.pp-content')!, at = box.getBoundingClientRect(), way = this.heads.turn(k)?.deg;
    const x = way === 90 ? (e.clientY - at.top) * (box.offsetWidth / at.height || 1) : way ? (at.bottom - e.clientY) * (box.offsetWidth / at.height || 1) : (e.clientX - at.left) * (box.offsetWidth / at.width || 1);
    const u = pl.units.find((one) => x >= one.x && x < one.x + one.width), r = u && runs!.find((one) => u.start >= one.start && u.end <= one.end);
    return r && hrefIn(r.style);
  }

  private listenKeys() {
    addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (!this.about.hidden) { if (e.key === 'Escape') { this.toggleAbout(false); e.preventDefault(); } return; }
      const fwd = this.rtl ? 'ArrowLeft' : 'ArrowRight', back = this.rtl ? 'ArrowRight' : 'ArrowLeft';
      if (e.key === 'Escape' && !this.toc.hidden) { this.toggleToc(false); e.preventDefault(); return; }
      if (e.key === 'PageDown' || e.key === fwd) { this.step(1); e.preventDefault(); }
      else if (e.key === 'PageUp' || e.key === back) { this.step(-1); e.preventDefault(); }
      else if (e.key === 'Home') { this.goTo(0); e.preventDefault(); }
      else if (e.key === 'End') { this.goTo(this.pages - 1); e.preventDefault(); }
    });
  }

  /** A horizontal swipe in the one-page and two-page views: toward the reading direction's back goes forward. */
  private listenSwipe() {
    let x0 = 0, y0 = 0, on = false;
    this.area.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') { x0 = e.clientX; y0 = e.clientY; on = true; } });
    this.area.addEventListener('pointerup', (e) => {
      if (!on || e.pointerType !== 'touch') return;
      on = false;
      if (this.mode === 'scroll') return;
      const dx = e.clientX - x0, dy = e.clientY - y0;
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy)) return;
      // A Hebrew book: swipe right to go on. Left to right: swipe left.
      this.step((dx > 0) === this.rtl ? 1 : -1);
    });
  }
}

function el(tag: string, cls: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  return e;
}

function button(text: string, on: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = text;
  b.addEventListener('click', on);
  return b;
}
