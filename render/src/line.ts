import { linesCss, linesOf, oneKind, SMALL_CAPS, writeLines } from '../../document/src/letters';
import { linesDrawn, sameLook, type Doc, type InlineImage, type InlineStyle, type Sides } from '../../document/src/model';
import { type ImageBox } from '../../document/src/image';
import { contextScript, emphasisOf, framesOf, gapsOf, readingsAt, roomsOf, WIDE, isJoined, langScript, leaderAt, markerAt, paragraphBidi, paragraphLevels, scriptOf, shiftOf, specOf, styleAt, type Layout, type PlacedFloat, type PlacedLine } from '../../layout/src/index';

/** The rules every drawn line needs. Goes in the page's <style>, after the @font-face rules. */
export const RENDER_CSS = `/* A paragraph's lines on a page are one block, and each line is an inline box in it that
   the browser puts on a row of its own. Lines as separate blocks are not found across by
   Chromium's and Firefox's find: a phrase must sit inside one block. */
.pp-block { position: absolute; font-size: 0; line-height: 0; white-space: normal; text-align: start; text-indent: 0; }
/* A kashida: drawn between two letters, and joined to them, out of the text. */
.pp-ks::before { content: attr(data-k); }
/* A wide letter: drawn over the letter of the text, which is there as wide as it, unseen, for copy and find. */
.pp-wl::before { content: attr(data-w); margin-left: calc(0px - var(--w)); letter-spacing: 0; }
.pp-wl > span { -webkit-text-fill-color: transparent; -webkit-text-stroke: 0; text-shadow: none; }
.pp-br { display: inline-block; width: 100%; height: 0; vertical-align: top; }
/* The line feed of a forced break, after its line and not in it: the end of an inline box
   cut by a line feed lands on the next row, where its line-height would set the row's depth
   from the font's ascent and descent, which Blink rounds (0.67px under an image's line). */
.pp-nl { white-space: pre; }
.pp-line { position: relative; white-space: pre; font-kerning: normal; font-synthesis: style; }
/* A list marker is drawn by CSS from an attribute of an empty element, not as text: a
   selection over the item would otherwise copy "1." into it. As an outside ::marker (CSS
   Lists 3): the marker and a space, ending at the block's start edge. */
.pp-marker { position: absolute; top: 0; white-space: pre; }
.pp-marker::before { content: attr(data-marker) " "; }
[dir="rtl"] > .pp-marker { left: 100%; }
[dir="ltr"] > .pp-marker { right: 100%; }
/* What is read above the text: its baseline is one font size under its top, and it is no part of the text. */
.pp-rt { position: absolute; white-space: pre; line-height: 0; pointer-events: none; user-select: none; }
.pp-rt::before { content: attr(data-rt); }
.pp-rt::after { content: ''; display: inline-block; height: 1em; }
.pp-marker.own::before, .pp-mk::before { content: attr(data-marker); }
.pp-marker.styled::before { content: none; }
/* A tab: a box as wide as the engine made it, and in it the character itself, which
   goes from the start of the box to its end: copied, found, and underlined as text. What fills
   the way to the stop is drawn from an attribute, over it and out of the text. */
.pp-tab { display: inline-block; direction: ltr; white-space: pre; line-height: 0; text-align: left; word-spacing: 0; }
.pp-tab[data-leader]::before { content: attr(data-leader); display: inline-block; width: 0; position: relative; left: var(--pp-at); text-decoration: none; }
/* Chromium draws no line under a tab: a hard space spread to the tab's width has it. */
.pp-tab[data-lined]::after { content: "\\a0"; position: relative; left: calc(-1 * var(--pp-w)); letter-spacing: var(--pp-space); text-decoration: var(--pp-line); }
.pp-sp { font-kerning: none; }
.pp-hy::after { content: '-'; display: inline-block; line-height: 0; }
/* A small capital: browsers make them of different sizes, and some take the font's own. */
.pp-small { font-size: ${SMALL_CAPS}em; text-transform: uppercase; }
/* A word in wide or narrow letters: a box as wide as the engine made it, and in it the word, drawn to that width from where it starts. */
.pp-wide, .pp-wide > span { display: inline-block; white-space: pre; line-height: 0; text-indent: 0; }
.pp-wide > span { transform-origin: 0 0; word-spacing: 0; }
.pp-wide[dir="rtl"] > span { transform-origin: 100% 0; }
/* The line box of a line (lineElement). */
.pp-strut { display: inline-block; width: 0; }
/* The script the line's first characters take from the paragraph before it (digits after
   Hebrew text are Hebrew digits). A line drawn alone has no text before it, so an
   invisible Hebrew letter gives the browser the same context the engine measured with. */
.pp-ctx::before { content: "\\5d0"; font-size: 0; line-height: 0; letter-spacing: 0; unicode-bidi: isolate; }
.pp-line[data-ctx="Hebr"]::before { content: "\\5d0"; font-size: 0; line-height: 0; unicode-bidi: isolate; }
.pp-line[data-ctx="Arab"]::before { content: "\\627"; font-size: 0; line-height: 0; unicode-bidi: isolate; }`;

/**
 * The lines of one block that sit on one page, as one box of the block's width: the lines
 * are inline boxes in it. Between two lines stands an empty box as wide as the block and
 * with no height: nothing fits on a row beside it, so each line gets a row of its own, and
 * it holds no text, so find and copy pass over it.
 */
export function blockElement(doc: Doc, layout: Layout, lines: PlacedLine[]): HTMLElement {
  const first = lines[0];
  const b = layout.shown(doc.indexOf(first.block));
  const bi = doc.indexOf(first.block);
  const el = document.createElement('div');
  el.className = 'pp-block';
  el.dir = b.dir;
  el.style.cssText = `top:${first.y}px;left:${(layout.style(bi).insetLeft ?? 0) + (first.dx ?? 0)}px;width:${layout.width(bi, first.dx)}px`;
  // In a box that cuts what goes past it.
  const cut = lines.find((l) => l.seen !== undefined);
  if (cut) el.style.clipPath = `inset(-99px -999px calc(100% - ${cut.y + cut.seen! - first.y}px) -999px)`;
  const st = layout.style(bi);
  if (first.index === 0 && st.marker) {
    // Before the lines and out of the flow. Inside the first line WebKit gives it a row.
    const f = b.format!.base;
    const fallback = layout.resolver?.fonts.fallback ?? [];
    const mk = document.createElement('span');
    const m = markerAt(layout, first)!;
    const own = st.markerInside || st.markerTail !== undefined, look = b.format!.markerStyle ?? (st.markerInside ? f : undefined);
    mk.className = `pp-marker${own && !look ? ' own' : ''}${look ? ' styled' : ''}`;
    mk.dataset.marker = own ? m.text : st.marker;
    mk.style.cssText = `line-height:${first.height}px;font-family:${[...(inHebrewDigits(f.fontFamily, m.text, m.text, 0, f.lang) ?? f.fontFamily), ...fallback].map((x) => `"${x}"`).join(', ')};font-size:${f.fontSize}px;font-weight:${f.fontWeight};font-kerning:${f.fontKerning}${f.letterSpacing && !look ? `;letter-spacing:${f.letterSpacing}px` : ''}`;
    if (st.markerInside) { mk.style.left = `${m.x - (layout.style(bi).insetLeft ?? 0) - (first.dx ?? 0)}px`; mk.style.right = 'auto'; }
    if (look) {
      // Digits with no letter before them take the script of the language, as the engine measured them.
      if (langScript(look.lang || 'he') === 'Hebr' && !contextScript(m.text, m.text.length)) { const c = document.createElement('span'); c.className = 'pp-ctx'; mk.appendChild(c); }
      const inner = document.createElement('span');
      inner.className = 'pp-mk';
      if (look.lang) inner.lang = look.lang;
      inner.dataset.marker = m.text;
      inner.style.cssText = `line-height:0;font-family:${[...(inHebrewDigits(look.fontFamily, m.text, m.text, 0, look.lang) ?? look.fontFamily), ...fallback].map((x) => `"${x}"`).join(', ')};font-size:${look.fontSize}px;font-weight:${look.fontWeight};font-style:${look.fontStyle};font-kerning:${look.fontKerning};color:${look.color}${look.letterSpacing ? `;letter-spacing:${look.letterSpacing}px` : ''}`;
      mk.appendChild(inner);
    }
    el.appendChild(mk);
  }
  for (const pl of lines) for (const f of framesOf(layout, pl)) {
    const box = document.createElement('div'), w = f.line.width;
    box.className = 'pp-around';
    box.style.cssText = `position:absolute;box-sizing:border-box;pointer-events:none;left:${f.x - w - (layout.style(bi).insetLeft ?? 0) - (first.dx ?? 0)}px;top:${pl.y - first.y + f.y - w}px;width:${f.width + 2 * w}px;height:${f.height + 2 * w}px;border:${w}px ${f.line.style ?? 'solid'} ${f.line.color}`;
    el.appendChild(box);
  }
  for (const pl of lines) {
    const m = emphasisOf(layout, pl);
    if (!m) continue;
    const box = document.createElement('div');
    box.className = 'pp-around';
    box.style.cssText = `position:absolute;pointer-events:none;left:${m.x - (layout.style(bi).insetLeft ?? 0) - (first.dx ?? 0)}px;top:${pl.y - first.y + m.y}px;width:${m.width}px;height:${m.height}px;background:url("${m.src}") 0 0 / 100% 100% no-repeat`;
    el.appendChild(box);
  }
  for (const pl of lines) for (const r of readingsAt(layout, pl)) {
    const rt = document.createElement('div'), s = r.look, all = [...s.fontFamily, ...(layout.resolver?.fonts.fallback ?? [])];
    rt.className = 'pp-rt';
    rt.dataset.rt = r.text;
    rt.dir = r.rtl ? 'rtl' : 'ltr';
    if (s.lang) rt.lang = s.lang;
    rt.style.cssText = `left:${r.x - (layout.style(bi).insetLeft ?? 0) - (first.dx ?? 0)}px;top:${pl.y - first.y + r.y - s.fontSize}px;font-family:${all.map((x) => `"${x}"`).join(', ')};font-size:${s.fontSize}px;font-weight:${s.fontWeight};font-style:${s.fontStyle};font-kerning:${s.fontKerning === 'none' ? 'none' : 'normal'};color:${s.color}`;
    el.appendChild(rt);
  }
  // Where the rows above have come to, from the block's top. A line at the other side of a float stands
  // in the row of the line before it, but has a row of its own here: it and those after it are drawn that much higher.
  let row = 0;
  lines.forEach((pl, i) => {
    const line = lineElement(doc, layout, pl), up = row - (pl.y - first.y);
    if (up > 0.01) line.style.top = `${-up}px`;
    el.appendChild(line);
    // A line that went down past a float: an empty row before it, as high as the way.
    const under = (lines[i + 1] ? lines[i + 1].y - first.y : 0) - row - pl.height, down = lines[i + 1] && under > 0.01 ? document.createElement('span') : null;
    if (down) { down.className = 'pp-br'; down.style.height = `${under}px`; }
    row += pl.height + (down ? under : 0);
    // After a forced break the text's own line feed breaks the row (.pp-nl).
    if (lineTail(b.text, pl) === '\n') { const nl = document.createElement('span'); nl.className = 'pp-nl'; nl.textContent = '\n'; el.appendChild(nl); if (down) el.appendChild(down); }
    else if (i < lines.length - 1 && !pl.line.forced) { const br = document.createElement('span'); br.className = 'pp-br'; el.appendChild(down ?? br); }
  });
  return el;
}

/**
 * A line of a document: an inline box of plain text, with a span for each run on it in its
 * computed style. It goes inside blockElement's box, and is placed sideways from the
 * block's start edge by what the engine computed (indent, centring, end alignment).
 */
export function lineElement(doc: Doc, layout: Layout, pl: PlacedLine): HTMLElement {
const b = layout.shown(doc.indexOf(pl.block));
const bi = doc.indexOf(pl.block);
const st = layout.style(bi);
  const f = b.format!;
  const el = document.createElement('span');
  el.className = `pp-line pp-${b.type}`;
  el.dir = b.dir;
  el.dataset.block = String(pl.block);
  el.dataset.line = String(pl.index);
  if (!scriptOf(b.text.codePointAt(pl.line.start) ?? 0)) {
    // A paragraph with no letter at all takes its language's script (profile, "Script and direction").
    const ctx = contextScript(b.text, pl.line.start) ?? langScript(b.runs?.[0]?.style.lang || 'he');
    if (ctx) el.dataset.ctx = ctx;
  }
  // Sideways from the block's start edge: its left edge for left-to-right, its right for
  // right-to-left, where the line's own right edge is anchored.
  const W = layout.width(bi, pl.dx), inset = (st.insetLeft ?? 0) + (pl.dx ?? 0);
  const total = pl.units.reduce((sum, u) => sum + u.width, pl.hyphen?.width ?? 0);
  const dx = b.dir === 'rtl' ? pl.left + total - (inset + W) : pl.left - inset;
  // The same chain the engine measures with: the run's families, then the book's fallbacks.
  const fallback = layout.resolver?.fonts.fallback ?? [];
  const fam = (list: string[]) => [...list, ...fallback].map((x) => `"${x}"`).join(', ');
  // The baseline is the engine's, not the browser's: from the font's ascent and descent each
  // browser takes whole pixels (up to 4px off with a small run in the line), and it does not
  // know a line made taller on one side (an image, raised words, `--pagehtml-line-height-min`). So the
  // line's own box gets no height, and an empty box of no width spans the engine's line box
  // from the baseline: its top `baseline` above it, its bottom `height - baseline` below.
  const para = specOf(layout.paragraph(bi, pl.dx), pl.line);
  const imageAt = (r: number) => para.runs?.[r]?.style.image;
  el.style.cssText = `left:${dx}px;line-height:0;word-spacing:${pl.line.wordSpacing}px;font-family:${fam(f.base.fontFamily)};font-size:${f.base.fontSize}px;font-weight:${f.base.fontWeight}`;
  const strut = document.createElement('span');
  strut.className = 'pp-strut';
  strut.style.cssText = `height:${pl.height}px;vertical-align:${-(pl.height - pl.baseline)}px`;
  el.appendChild(strut);
  const { start, end } = pl.line;
  // The engine's bidi levels, drawn as they are where the browser would not find them: a
  // drawn line is an isolate (it has dir), so alone the browser resolves the neutrals at its
  // edges (punctuation, an image) against the paragraph's direction, and leaves brackets
  // that pair across two lines unpaired. It also takes the sign of a note's call for a part of the sentence. The engine resolves the whole paragraph (UAX #9).
  // On such a line each stretch above the paragraph's level goes in nested isolates of its
  // direction, one per level, and the browser has nothing left to resolve. The text stays in
  // logical order, for copy and find. Only there: on every line, Firefox drew hundreds more
  // lines over half a pixel (profile, "Direction").
  const { levels, seams } = paragraphBidi(para);
  const baseLevel = b.dir === 'rtl' ? 1 : 0;
  const ownLevels = (() => {
    const own = paragraphLevels({ text: b.text.slice(start, end), dir: b.dir, style: para.style, indent: 0 });
    for (let i = start; i < end; i++) if (own[i - start] !== levels[i] || (i > start && seams?.has(i))) return false;
    return true;
  })();
  // A tab parts the directions as the end of a paragraph does (UAX #9, class S), but its box is to the browser a neutral like any other.
  const lastTab = pl.line.tabs?.at(-1)?.at ?? -1;
  const wide = b.runs!.some((r) => r.style.stretch && r.start < end && r.end > start);
  // A word in a box of its own is a neutral too.
  // So is the hyphen of a parted word, which goes with the letter before it.
  const isolate = wide || !ownLevels || (!!pl.hyphen && levels[end - 1] > baseLevel) || (lastTab >= 0 && levels.subarray(start, end).some((v) => v > baseLevel));
  const stack: { el: HTMLElement; level: number }[] = [{ el, level: baseLevel }];
  const at = (level: number): HTMLElement => {
    while (stack.length > 1 && stack[stack.length - 1].level > level) stack.pop();
    while (stack[stack.length - 1].level < level) {
      const lv = stack[stack.length - 1].level + 1;
      const iso = document.createElement('span');
      iso.dir = lv % 2 ? 'rtl' : 'ltr';
      stack[stack.length - 1].el.appendChild(iso);
      stack.push({ el: iso, level: lv });
    }
    return stack[stack.length - 1].el;
  };
  // Each run, cut where the level changes.
  const gaps = gapsOf(para), rooms = roomsOf(para);
  const parts: { k: number; s: number; e: number }[] = [], skips = b.runs!.map((r) => linesOf(linesDrawn(r.style, b.cell)).some((l) => l.words));
  for (let k = 0; k < b.runs!.length; k++) {
    const r = b.runs![k];
    if (r.end <= start || r.start >= end) continue;
    // One look in two elements of the file is one stretch here, as the engine measured it.
    while (k + 1 < b.runs!.length && sameLook(b.runs![k], b.runs![k + 1])) k++;
    const last = Math.min(end, b.runs![k].end);
    for (let s = Math.max(start, r.start), e = s; s < last; s = e) {
      e = s + 1;
      while (e < last && !gaps?.has(e - 1) && !rooms?.get(e - 1)?.[1] && !rooms?.get(e)?.[0] && b.text[s] !== '\t' && b.text[e] !== '\t' && (!skips[k] || (b.text[s] === ' ') === (b.text[e] === ' ')) && (!isolate || (Math.max(levels[e], baseLevel) === Math.max(levels[s], baseLevel) && !seams?.has(e)))) e++;
      parts.push({ k, s, e });
    }
  }
  for (const { k, s: from, e: to } of parts) {
    const r = b.runs![k];
    // A call beside a stretch of its level is in a box of its own.
    if (isolate && seams?.has(from)) at(Math.max(seams.get(from)!, baseLevel));
    const box = isolate ? at(Math.max(levels[from], baseLevel)) : el;
    const size = imageAt(k);
    if (r.image && size?.float) continue;
    if (r.image && size?.box) {
      const pic = imageElement(r.image, size.box, layout.drawnSrc(r.image.src));
      pic.style.display = 'inline-block';
      pic.style.position = 'relative';
      // Its margin box on the baseline, as the engine has it, whatever is in it.
      pic.style.verticalAlign = r.style.verticalAlign;
      box.appendChild(pic);
      continue;
    }
    if (r.image && size) {
      // The image at the size the engine gave it, on the baseline. Not text: copy skips it.
      const img = document.createElement('img');
      img.src = size.src ?? layout.drawnSrc(r.image.src);
      img.alt = '';
      img.draggable = false;
      // An equation: its drawing stands out of its box, which goes under the baseline.
      if (r.image.math) {
        const p = size.pad ?? 0;
        img.style.cssText = `width:${size.width + 2 * p}px;height:${size.height + 2 * p}px;margin:${-p}px;vertical-align:${shiftOf(r.style, b.format!.base.fontSize) - (size.depth ?? 0)}px;max-width:none`;
        box.appendChild(img);
        continue;
      }
      img.style.cssText = `width:${size.width}px;height:${size.height}px;vertical-align:${r.style.verticalAlign === 'baseline' ? 'baseline' : r.style.verticalAlign};max-width:none`;
      box.appendChild(img);
      continue;
    }
    const span = document.createElement('span');
    const s = r.style, spacing = (s.letterSpacing ?? 0) + (pl.line.letterSpacing ?? 0), drawn = linesOf(linesDrawn(s, b.cell)).filter((l) => !l.words || !/[ \t]/.test(b.text[from])), all = writeLines(drawn);
    // Lines of two kinds are drawn by two boxes of one font, the second in the first.
    const two = !oneKind(all), lines = two ? linesCss(drawn.slice(0, 1)).join(';') : drawn.length ? linesCss(drawn).join(';') : '';
    span.style.cssText = `font-family:${fam(s.fontFamily)};font-size:${s.fontSize}px;font-weight:${s.fontWeight};font-style:${s.fontStyle};font-kerning:${s.fontKerning === 'none' ? 'none' : 'normal'};line-height:0;${spacing ? `letter-spacing:${spacing}px;` : ''}${raisedCss(s, st.text.size)}${lines ? `${lines};` : ''}${s.shadow ? `text-shadow:${s.shadow};` : ''}${s.stroke ? `-webkit-text-stroke:${s.stroke};` : ''}${s.joins ? `font-variant-ligatures:${s.joins};` : ''}${s.figures ? `font-variant-numeric:${s.figures};` : ''}${s.sets ? `font-feature-settings:${s.sets.replace(/"/g, "'")};` : ''}${s.caps === 'upper' ? 'text-transform:uppercase;' : ''}${s.color && s.color !== '#000' ? `color:${s.color};` : ''}${s.backgroundColor && s.backgroundColor !== 'transparent' ? `background-color:${s.backgroundColor};` : ''}`;
    if (from < lastTab && pl.line.wordSpacing) span.style.wordSpacing = '0px';
    if (b.text[from] === '\t') {
      const u = pl.units.find((x) => x.start === from)!, tab = document.createElement('span'), fill = leaderAt(layout, pl, from);
      tab.className = 'pp-tab';
      tab.textContent = '\t';
      tab.style.cssText = `width:${u.width}px;tab-size:${u.width}px`;
      if (lines && u.width > 0) {
        tab.dataset.lined = '';
        tab.style.setProperty('--pp-line', lines.replace(/^text-decoration: /, '').replace(/;.*/, ''));
        tab.style.setProperty('--pp-w', `${u.width}px`);
        tab.style.setProperty('--pp-space', `${u.width - layout.shaper.width('\u00a0', para.runs?.find((x) => x.end > from)?.style ?? para.style)}px`);
      }
      if (fill) { tab.dataset.leader = fill.text; tab.style.setProperty('--pp-at', `${fill.x - u.x}px`); }
      span.appendChild(tab);
      box.appendChild(span);
      continue;
    }
    // A language of a script that has forms of its own for some (Marathi in Devanagari, Urdu in
    // Arabic): the engine shapes by it. The digits of Hebrew text are seen to below.
    const own = langScript(s.lang);
    // English too: digits after a Hebrew word in English text are the font's own, not the Hebrew ones.
    if (own !== 'Hebr' && s.lang) span.lang = s.lang;
    // With kerning on, a space beside a Latin letter goes in a span of its own with kerning
    // off: Chromium kerns the space against some letters (Frank Ruhl's "A"), WebKit, Firefox
    // and the engine do not. The text stays the same for copy and find.
    const part = b.text.slice(from, to);
    const pieces = s.fontKerning === 'none' ? [part] : part.split(/(?<=[A-Za-z\u00c0-\u024f]) | (?=[A-Za-z\u00c0-\u024f])/);
    // With a font apart for the digits of Hebrew text, digits of other text go back to the font's own.
    const he = inHebrewDigits(s.fontFamily, part, b.text, from, s.lang);
    if (he) span.style.fontFamily = fam(he);
    if (he) appendPlainDigits(span, part, b.text, from, s.lang, fam(s.fontFamily));
    else if (pieces.length === 1) appendDigitsInContext(span, part, b.text, from, b.text[from - 1] === '\t' || (lastTab >= 0 && box !== el && box.firstChild === null), !!s.stretch);
    else pieces.forEach((piece, i) => {
      if (i > 0) { const sp = document.createElement('span'); sp.className = 'pp-sp'; sp.textContent = ' '; span.appendChild(sp); }
      if (piece) appendText(span, piece);
    });
    if (spacing) { joinLetters(span, b.text, from); if (THAI_AM.test(part)) wholeClusters(span, spacing); }
    for (const k of pl.line.kashida ?? []) if (k.at > from && k.at < to) kashida(span, k.at - from, k.n);
    for (const k of pl.line.wide ?? []) if (k >= from && k < to) { const t = styleAt(para, k), more = t.spacing ?? 0; wideLetter(span, k - from, layout.shaper.width(WIDE[b.text[k]], t, 'Hebr') - more, layout.shaper.width(b.text[k], t, 'Hebr') - more, more); }
    if (s.caps === 'small') smallCaps(span);
    if (s.stretch) wideWords(span, part, isolate && levels[from] % 2 ? 'rtl' : 'ltr', s.stretch, spacing, lines, (word, at) => layout.shaper.width(word, styleAt(para, from + at), word === ' ' || word === '\u00a0' ? null : contextScript(b.text, from + at)));
    if (two) {
      const inner = document.createElement('span');
      inner.style.cssText = linesCss(drawn.slice(1)).join(';');
      inner.append(...span.childNodes);
      span.appendChild(inner);
    }
    // The room `text-autospace` puts after a letter: Chinese and Latin both go left to right.
    if (gaps?.has(to - 1) && to < end) span.style.paddingRight = `${gaps.get(to - 1)}px`;
    // The room of a reading wider than its text stands on both its sides.
    const before = rooms?.get(from)?.[0], after = rooms?.get(to - 1)?.[1], back = levels[from] % 2 === 1;
    if (before) span.style[back ? 'paddingRight' : 'paddingLeft'] = `${before}px`;
    if (after) span.style[back ? 'paddingLeft' : 'paddingRight'] = `${after + (to < end ? gaps?.get(to - 1) ?? 0 : 0)}px`;
    // The sign of a parted word: drawn, and not in the text for copy and find.
    if (pl.hyphen && to === end) { const hy = document.createElement('span'); hy.className = 'pp-hy'; span.appendChild(hy); }
    box.appendChild(span);
  }
  // The trailing space keeps a phrase across two lines findable and copied with a space.
  // Appended, not set: the last span may hold the spans of its spaces.
  // A line feed goes after the line, in blockElement.
  const tail = lineTail(b.text, pl);
  if (tail === ' ') {
    // Into the last span of text at the paragraph's level, not into an image (where a line
    // feed would be lost) nor into an isolate: at the end of a line it takes the paragraph's level.
    const last = el.lastElementChild as HTMLElement | null;
    (last && last.tagName === 'SPAN' && !last.classList.contains('pp-strut') && !last.classList.contains('pp-pic') && !last.dir && !last.querySelector('.pp-tab') ? last : el).append(tail);
    el.dataset.tail = '1';
  }
  return el;
}

/**
 * An image with a border or margins, or cut or turned: a box of its margin box's size, and in it
 * the image, whole behind its frame where some of it is cut off (no browser but Chromium has `object-view-box`).
 */
export function imageElement(im: InlineImage, box: ImageBox, src = im.src): HTMLElement {
  const outer = document.createElement('span'), frame = document.createElement('span'), img = document.createElement('img');
  outer.className = 'pp-pic';
  outer.style.cssText = `width:${box.width}px;height:${box.height}px;line-height:0;overflow:visible`;
  const b = im.border ?? {}, w = (k: keyof Sides) => b[k]?.width ?? 0, { x, y, width, height } = box.image;
  frame.style.cssText = `position:absolute;display:block;box-sizing:content-box;left:${x - w('left')}px;top:${y - w('top')}px;width:${width}px;height:${height}px;overflow:hidden${im.rotate ? `;rotate:${im.rotate}deg` : ''}${im.mirror ? `;scale:${im.mirror.x ? -1 : 1} ${im.mirror.y ? -1 : 1}` : ''}${im.fade !== undefined ? `;opacity:${im.fade}` : ''}${im.tone ? `;filter:grayscale(${im.tone.grey}) brightness(${im.tone.light})` : ''}${(['top', 'right', 'bottom', 'left'] as const).map((k) => (b[k] ? `;border-${k}:${b[k]!.width}px ${b[k]!.style ?? 'solid'} ${b[k]!.color}` : '')).join('')}`;
  const [t, r, bo, l] = im.view ?? [0, 0, 0, 0], W = width / (1 - l - r), H = height / (1 - t - bo);
  img.src = src;
  img.alt = '';
  img.draggable = false;
  img.style.cssText = `position:absolute;left:${-l * W}px;top:${-t * H}px;width:${W}px;height:${H}px;max-width:none`;
  frame.appendChild(img);
  outer.appendChild(frame);
  return outer;
}

/** A float on a page, from the corner of the content box. */
export function floatElement(f: PlacedFloat, layout: Layout): HTMLElement {
  const el = imageElement(f.image, f.box, layout.drawnSrc(f.image.src));
  el.classList.add('pp-float');
  el.style.position = 'absolute';
  el.style.left = `${f.x}px`;
  el.style.top = `${f.y}px`;
  return el;
}

/**
 * What the break at the end of a line took out of it: the space, or the forced break.
 * It goes back at the end of the drawn line, so a phrase across two lines is found, and
 * copied as it is in the text. A line broken where there is no space (after a maqaf or a
 * hyphen) gets nothing: a space there would be copied into the middle of a word.
 */
export function lineTail(text: string, pl: PlacedLine): string {
  const next = pl.line.last ? '' : text[pl.line.end] ?? '';
  return next === ' ' || next === '\n' ? next : '';
}

/** The same where digitsApart draws the digits of Hebrew text: each other number is put back in the font itself. */
function appendPlainDigits(span: HTMLElement, part: string, text: string, at: number, lang: string | undefined, plain: string) {
  let last = 0;
  for (const m of part.matchAll(/[0-9]+(?:[.,:/][0-9]+)*/g)) {
    if (ofHebrew(text, at + m.index!, lang)) continue;
    if (m.index! > last) appendText(span, part.slice(last, m.index));
    const d = document.createElement('span');
    d.lang = 'en';
    d.style.fontFamily = plain;
    d.textContent = m[0];
    span.appendChild(d);
    last = m.index! + m[0].length;
  }
  if (last < part.length) appendText(span, part.slice(last));
}
const ofHebrew = (text: string, at: number, lang: string | undefined) => (contextScript(text, at) ?? langScript(lang || 'he')) === 'Hebr';

/** The font of each family's digits for Hebrew text, by its name in small letters: only where the browser does not choose them (digits.ts). */
export const digitsApart = new Map<string, string>();
/** The families with those fonts before them, when a digit in `part` (at `at` in `text`) takes the Hebrew script; else null. */
export function inHebrewDigits(families: string[], part: string, text = part, at = 0, lang?: string): string[] | null {
  if (!digitsApart.size || langScript(lang || 'he') !== 'Hebr' || !families.some((f) => digitsApart.has(f.toLowerCase()))) return null;
  for (const m of part.matchAll(/[0-9]+/g)) if (ofHebrew(text, at + m.index!, lang)) return families.flatMap((f) => { const own = digitsApart.get(f.toLowerCase()); return own ? [own, f] : [f]; });
  return null;
}

/**
 * Text into a line's span, with digits that follow a Latin word in a span of lang="en":
 * the engine gives such digits the Latin script (they follow the letter before them), and
 * WebKit picks the script of letterless text by its language, not by its neighbours.
 */
function appendDigitsInContext(span: HTMLElement, part: string, text: string, at: number, alone = false, words = false) {
  let last = 0;
  for (const m of part.matchAll(/[0-9]+(?:[.,:/][0-9]+)*/g)) {
    const script = contextScript(text, at + m.index!);
    if (script === 'Hebr') {
      // Digits that take the Hebrew script from a letter further back, past a middle dot
      // (U+00B7): Chromium counts the dot as Latin (Latin is among its script extensions)
      // and gives the digits Latin. An invisible Hebrew letter right before them, from CSS,
      // so it is neither copied nor found. Only after the dot: elsewhere it makes Firefox
      // worse and changes nothing in Chromium.
      const before = text.slice(0, at + m.index!).replace(/[\s0-9]+$/, '').slice(-1);
      // Digits that open a piece after a tab, or an isolate, have no letter before them either.
      // And in a word with a box of its own, no letter outside it.
      if (before !== '\u00b7' && !(alone && !m.index) && !(words && !/[\u05d0-\u05ea][^ ]*$/.test(part.slice(0, m.index)))) continue;
      if (m.index! > last) appendText(span, part.slice(last, m.index));
      const c = document.createElement('span');
      c.className = 'pp-ctx';
      span.appendChild(c);
      last = m.index!;
      continue;
    }
    if (script !== 'Latn') continue;
    if (m.index! > last) appendText(span, part.slice(last, m.index));
    const d = document.createElement('span');
    d.lang = 'en';
    d.textContent = m[0];
    span.appendChild(d);
    last = m.index! + m[0].length;
  }
  if (last < part.length) appendText(span, part.slice(last));
}

/**
 * No `letter-spacing` on letters that join (Arabic), as the engine measures them: Chromium and
 * WebKit differ on it, and between versions.
 */
export function joinLetters(span: HTMLElement, text = span.textContent!, from = 0) {
  let at = from;
  const walk = document.createTreeWalker(span, NodeFilter.SHOW_TEXT), nodes: Text[] = [];
  while (walk.nextNode()) nodes.push(walk.currentNode as Text);
  for (const node of nodes) {
    const start = at;
    at += node.data.length;
    const context = contextScript(text, start), joins = [...node.data].length === node.data.length ? [...node.data].map((_c, i) => isJoined(text, start + i, context)) : null;
    if (!joins?.some(Boolean)) continue;
    // Stretches of the same kind; a mark goes with the letter before it.
    const out: { text: string; joined: boolean }[] = [];
    for (const [i, ch] of [...node.data].entries()) {
      const last = out.at(-1), joined = /\p{M}/u.test(ch) && last ? last.joined : joins[i];
      if (last && last.joined === joined) last.text += ch; else out.push({ text: ch, joined });
    }
    node.replaceWith(...out.map((x) => {
      if (!x.joined) return x.text;
      const el = document.createElement('span');
      el.style.letterSpacing = '0';
      el.textContent = x.text;
      return el;
    }));
  }
}

const THAI_AM = /[\u0e33\u0eb3]/;
/** A letter with a sara am after it: WebKit puts the space twice in it. So none is put in it, and it stands after it. */
function wholeClusters(span: HTMLElement, spacing: number) {
  for (const node of textsIn(span)) {
    const parts = node.data.split(/([\u0e01-\u0eff][\u0e31\u0e34-\u0e3a\u0e47-\u0e4e\u0eb1-\u0ebc\u0ec8-\u0ecd]*[\u0e33\u0eb3])/);
    if (parts.length < 2) continue;
    node.replaceWith(...parts.flatMap((x, i): (string | Node)[] => {
      if (!x || i % 2 === 0) return x ? [x] : [];
      const el = document.createElement('span');
      el.style.cssText = `letter-spacing:0;margin-right:${spacing}px`;
      el.textContent = x;
      return [el];
    }));
  }
}

/** Kashidas before a character of a span. */
function kashida(span: HTMLElement, at: number, n: number) {
  for (const node of textsIn(span)) {
    if (at >= node.data.length) { at -= node.data.length; continue; }
    const el = document.createElement('span');
    el.className = 'pp-ks';
    el.dataset.k = '\u0640'.repeat(n);
    if (at) node.splitText(at).before(el); else node.before(el);
    return;
  }
}

/** The letter at a place of a span drawn by the wide one, `wide` px, and itself `own`. */
function wideLetter(span: HTMLElement, at: number, wide: number, own: number, spacing: number) {
  for (const node of textsIn(span)) {
    if (at >= node.data.length) { at -= node.data.length; continue; }
    const rest = at ? node.splitText(at) : node;
    if (rest.data.length > 1) rest.splitText(1);
    const el = document.createElement('span'), in_ = document.createElement('span');
    el.className = 'pp-wl';
    el.dataset.w = WIDE[rest.data];
    el.style.setProperty('--w', `${wide}px`);
    in_.style.letterSpacing = `${wide - own + spacing}px`;
    rest.replaceWith(el);
    in_.append(rest);
    el.append(in_);
    return;
  }
}

/** `vertical-align` of raised text: a length over `super` or `sub` is one length with it. */
function raisedCss(s: InlineStyle, size: number): string {
  if (s.rise) return `vertical-align:${shiftOf(s, size)}px;`;
  return s.verticalAlign !== 'baseline' ? `vertical-align:${s.verticalAlign};` : '';
}

const textsIn = (span: HTMLElement) => { const walk = document.createTreeWalker(span, NodeFilter.SHOW_TEXT), nodes: Text[] = []; while (walk.nextNode()) nodes.push(walk.currentNode as Text); return nodes; };

/** The lower-case letters of a span as small capitals. */
export function smallCaps(span: HTMLElement) {
  for (const node of textsIn(span)) {
    const parts = node.data.split(/(\p{Lowercase}+)/u);
    if (parts.length < 2) continue;
    node.replaceWith(...parts.flatMap((x, i): (string | Node)[] => {
      if (!x) return [];
      if (i % 2 === 0) return [x];
      const el = document.createElement('span');
      el.className = 'pp-small';
      el.textContent = x;
      return [el];
    }));
  }
}

/** The words of a span in letters of another width, each in a box as wide as `width` says; the spaces between them stay text. */
function wideWords(span: HTMLElement, text: string, dir: 'rtl' | 'ltr', stretch: number, spacing: number, lines: string, width: (word: string, at: number) => number) {
  const holder = document.createDocumentFragment(), nodes = [...span.childNodes];
  let at = 0;
  for (const word of text.split(/([ \u00a0])/)) {
    if (!word) continue;
    const w = width(word, at), box = document.createElement('span');
    if (word === ' ' || word === '\u00a0') { box.textContent = word; box.style.letterSpacing = `${w - (w - spacing) / stretch}px`; } else {
      const inner = document.createElement('span');
      box.className = 'pp-wide';
      box.dir = dir;
      box.style.width = `${w}px`;
      inner.style.cssText = `transform:scaleX(${stretch})${spacing ? `;letter-spacing:${spacing / stretch}px` : ''}${lines ? `;${lines}` : ''}`;
      take(nodes, inner, word.length);
      box.appendChild(inner);
    }
    if (word === ' ' || word === '\u00a0') take(nodes, null, 1);
    holder.appendChild(box);
    at += word.length;
  }
  span.replaceChildren(holder);
}

/** The first `n` characters of what stands in these nodes, with the elements around them, into another; none: away. */
function take(nodes: Node[], into: Node | null, n: number) {
  while (n > 0 && nodes.length) {
    const node = nodes[0], len = node.textContent!.length;
    if (len <= n) { nodes.shift(); into?.appendChild(node); n -= len; continue; }
    if (node instanceof Text) { const rest = node.splitText(n); into?.appendChild(node); nodes[0] = rest; return; }
    const same = node.cloneNode(false), inner = [...node.childNodes];
    take(inner, into && same, n);
    into?.appendChild(same);
    (node as Element).replaceChildren(...inner);
    return;
  }
}

/**
 * Text into a span. A character that is not a letter (a direction mark, a full stop, a
 * space) right before a combining mark goes in a span of its own: the mark then has no
 * letter to sit on (Word writes a holam this way). Next to a direction mark WebKit draws a
 * dotted circle for it, about 12px; next to a full stop Chromium and WebKit give it 0.6px.
 * As the first character of a text node it gets no width, as in the engine and the format.
 */
function appendText(parent: HTMLElement, text: string) {
  let last = 0;
  for (const m of text.matchAll(/[^\p{L}\p{M}\p{N}](?=\p{M})/gu)) {
    if (m.index! > last) parent.append(text.slice(last, m.index));
    const mark = document.createElement('span');
    mark.textContent = m[0];
    parent.appendChild(mark);
    last = m.index! + 1;
  }
  if (last < text.length) parent.append(text.slice(last));
}
