import { langScript, scriptOf, type PageBox as BoxPiece, type PlacedBox } from '../../layout/src/index';
import { borderArt } from '../../document/src/borderart';
import { linesCss, linesOf } from '../../document/src/letters';
import { linesDrawn } from '../../document/src/model';
import { inHebrewDigits, joinLetters, smallCaps } from './line';

/** The page box and where the content box sits inside its margins, px. */
export interface PageBox { width: number; height: number; top: number; left: number }

/** An empty page: the page box, and inside it the content box that lines are placed in. `turn`: about its middle, of a page written on its side. */
export function pageElement(index: number, box: PageBox, content: { width: number; height: number }, turn?: 90 | 270): { page: HTMLElement; content: HTMLElement } {
  const page = document.createElement('div');
  page.className = 'pp-page';
  page.style.cssText = `width:${box.width}px;height:${box.height}px`;
  page.dataset.page = String(index);
  const inner = document.createElement('div');
  inner.className = 'pp-content';
  inner.style.cssText = `left:${box.left}px;top:${box.top}px;width:${content.width}px;height:${content.height}px${turn ? `;transform:rotate(${turn}deg)` : ''}`;
  page.appendChild(inner);
  return { page, content: inner };
}

/**
 * The line above the footnotes: a third of the column
 * wide, at the side where the notes' lines start, at the top the layout gave it.
 */
export function noteRuleElement(top: number, width: number, dir: 'rtl' | 'ltr', area: { rule: number; ruleWidth: number }): HTMLElement {
  const el = document.createElement('div');
  el.className = 'pp-note-rule';
  const w = width * area.ruleWidth;
  el.style.cssText = `position:absolute;top:${top}px;${dir === 'rtl' ? 'right' : 'left'}:0;width:${w}px;height:0;border-top:${area.rule}px solid currentColor`;
  return el;
}

/**
 * A margin box's text (a running head, a page number), where the layout placed it on the
 * page, in its own style. One line, never wrapped; the width is the engine's, kept on the
 * element so a measuring tool can compare it with the browser's.
 */
export function marginBoxElement(b: PlacedBox, fallback: string[]): HTMLElement {
  const el = document.createElement('div');
  el.className = 'pp-line pp-head';
  el.dataset.box = b.name;
  el.dir = b.dir;
  const s = b.style;
  const fam = [...(inHebrewDigits(s.fontFamily, b.text, b.text, 0, s.lang) ?? s.fontFamily), ...fallback].map((x) => `"${x}"`).join(', ');
  el.style.cssText = `position:absolute;left:${b.x}px;top:${b.top}px;line-height:${b.height}px;font-family:${fam};font-size:${s.fontSize}px;font-weight:${s.fontWeight};font-style:${s.fontStyle};font-kerning:${s.fontKerning === 'none' ? 'none' : 'normal'};${s.letterSpacing ? `letter-spacing:${s.letterSpacing}px;` : ''}${s.shadow ? `text-shadow:${s.shadow};` : ''}${s.stroke ? `-webkit-text-stroke:${s.stroke};` : ''}color:${s.color}${s.caps ? `;${s.caps === 'upper' ? 'text-transform:uppercase' : ''}` : ''}${linesDrawn(s) === 'none' ? '' : `;${linesCss(linesOf(linesDrawn(s))).join(';')}`}`;
  // Text with no letter (a page number) takes the script of its language, as the engine measured it.
  if (!scriptOf(b.text.codePointAt(0) ?? 0)) { const ctx = langScript(s.lang || 'he'); if (ctx) el.dataset.ctx = ctx; }
  // The page around may be in another language, and WebKit picks the digits' form by it.
  if (s.lang) el.lang = s.lang;
  el.textContent = b.text;
  if (s.letterSpacing) joinLetters(el);
  if (s.caps === 'small') smallCaps(el);
  el.dataset.width = String(b.width);
  return el;
}

/** Drawings around a page: lines among them are drawn as they are. */
export function artElement(c: BoxPiece): HTMLElement {
  const b = c.border ?? {}, plain = Object.fromEntries(Object.entries(b).filter(([, s]) => s && !s.art)), el = cellElement({ ...c, border: plain }), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(c.width)); svg.setAttribute('height', String(c.height));
  svg.style.cssText = `position:absolute;left:${-(plain.left?.width ?? 0)}px;top:${-(plain.top?.width ?? 0)}px;overflow:visible`;
  for (const p of borderArt(b, c.width, c.height)) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', p.steps.map(([k, ...n]) => k + (n as number[]).map((v) => +v.toFixed(3)).join(' ')).join(''));
    path.setAttribute('fill', p.color);
    svg.append(path);
  }
  el.append(svg);
  return el;
}

/**
 * The background and borders of a table cell or a paragraph, under the lines: its border box where the
 * layout placed it on the page. A side the page cuts is open (box-decoration-break: slice).
 */
export function cellElement(c: BoxPiece): HTMLElement {
  const el = document.createElement('div');
  el.className = 'pp-cell';
  const b = c.border ?? {};
  const side = (name: 'top' | 'right' | 'bottom' | 'left', open?: true) => {
    const s = b[name];
    return s && !open ? `border-${name}:${s.width}px ${s.style ?? 'solid'} ${s.color};` : '';
  };
  el.style.cssText = `position:absolute;box-sizing:border-box;left:${c.x}px;top:${c.y}px;width:${c.width}px;height:${c.height}px;`
    + (c.background ? `background-color:${c.background};` : '')
    + side('top', c.openTop) + side('right') + side('bottom', c.openBottom) + side('left');
  return el;
}
