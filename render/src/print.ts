// Printing from the browser. The reader draws only the pages in sight, so what a browser printed was the window.
// Before a print, by the button or by the browser's own menu, every page is drawn on a sheet of its own size; after it they go.
import type { Geometry, Layout, RunningHeads } from '../../layout/src/index';
import { drawPage } from './view';

/** In the shadow of the reader: on paper there are the sheets alone. */
export const PRINT_CSS = `
.pp-sheets { display: none; }
@media print {
  :host { position: static; display: block; background: none; }
  .pp-bar, .pp-area, .pp-toc, .pp-about { display: none !important; }
  .pp-sheets { display: block; }
  .pp-sheet { position: relative; margin: 0 auto 0 0; overflow: hidden; break-inside: avoid; break-after: page; }
  .pp-sheet:last-child { break-after: auto; }
  .pp-sheet .pp-page { box-shadow: none; }
}
`;

/** The page rules of the file are for the engine, which has read them: a browser that knows some of them would add margins and heads of its own to the sheets. */
function dropPageRules(rules: { cssRules: CSSRuleList; deleteRule(i: number): void }) {
  for (let i = rules.cssRules.length - 1; i >= 0; i--) {
    const r = rules.cssRules[i];
    if (r instanceof CSSPageRule) rules.deleteRule(i);
    else if (r instanceof CSSGroupingRule) dropPageRules(r);
  }
}

/** Draw all the pages into `root` before a print, and take them off after it. */
export function printable(root: ShadowRoot, layout: Layout, geo: Geometry, heads: RunningHeads) {
  const sheets = document.createElement('div'), rules = document.createElement('style');
  sheets.className = 'pp-sheets';
  // A sheet higher than the paper by a part of a px would be followed by an empty page. Safari counts the paper in whole points, and less one.
  const short = navigator.vendor.startsWith('Apple') ? 3 : 0;
  addEventListener('beforeprint', () => {
    for (const s of document.styleSheets) try { dropPageRules(s); } catch { /* One that may not be read: not of the file. */ }
    const names = new Map<string, string>(), all = document.createDocumentFragment();
    for (let k = 0; k < layout.pages.length; k++) {
      const { width, height } = heads.size(k), size = `${width}px ${height}px`, sheet = document.createElement('div');
      if (!names.has(size)) names.set(size, `pp-size-${names.size + 1}`);
      sheet.className = 'pp-sheet';
      sheet.style.cssText = `width:${width}px;height:${Math.floor(height) - short}px;page:${names.get(size)}`;
      sheet.append(drawPage(layout, geo, heads, k));
      all.append(sheet);
    }
    const first = names.keys().next().value;
    rules.textContent = `@page { ${first ? `size: ${first}; ` : ''}margin: 0; }\n${[...names].map(([size, name]) => `@page ${name} { size: ${size}; margin: 0; }`).join('\n')}
@media print { html, body { display: block !important; width: auto !important; max-width: none !important; height: auto !important; margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important; columns: auto !important; transform: none !important; } }`;
    document.head.append(rules);
    sheets.replaceChildren(all);
    root.append(sheets);
  });
  addEventListener('afterprint', () => { sheets.remove(); sheets.replaceChildren(); rules.remove(); });
}
