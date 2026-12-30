// The file that lays itself out: what runs inside a saved file opened
// in a browser without the app. It reads the file from its own page, builds the fonts from
// the file's @font-face rules (the same bytes the browser draws with), takes the pages from
// the checkpoints when they are this content's or lays out from scratch, and draws the pages
// in sight in place of the content. Until it is done, and with scripts blocked, the content
// shows as the browser draws it: continuous, styled text.
// From the modules themselves, not the package's index: parse5 stays out of the file.
import { embeddedFonts } from '../../document/src/fonts';
import { readTree, type HtmlNode } from '../../document/src/html';
import { Doc } from '../../document/src/model';
import { CHECKPOINTS_TYPE, CONFIG_TYPE, fromBase64 } from '../../document/src/write';
import { fillReferences, FontLibrary, Layout, loadFace, pageGeometry, RunningHeads, Shaper, StyleResolver } from '../../layout/src/index';
import { loadFonts } from './fonts';
import { Reader } from './reader';

export interface SelfConfig {
  /** The app's fallback families, the same the file was laid out with. */
  fallback: string[];
}

/** The engine's font library from a file's @font-face rules with data: URLs, in the order they are defined. */
export function fontsOfFile(css: string, fallback: string[]): FontLibrary {
  const lib = new FontLibrary(fallback);
  for (const f of embeddedFonts(css)) {
    try {
      lib.add(f.family, f.weight, f.style, loadFace({ name: `${f.family} ${f.weight} ${f.style}`, data: f.data, unicodeRange: f.unicodeRange, sizeAdjust: f.sizeAdjust }));
    } catch {
      // A font the engine cannot read (WOFF2 with no Brotli decoder, which the file's renderer
      // does not have: the writer adds a WOFF copy after it). The browser may still draw it.
    }
  }
  return lib;
}

/** A DOM node in parse5's shape (what readTree reads). */
export function domNode(n: Node): HtmlNode {
  if (n.nodeType === Node.TEXT_NODE) return { nodeName: '#text', value: (n as Text).data };
  if (n.nodeType !== Node.ELEMENT_NODE) return { nodeName: n.nodeName };
  const el = n as Element;
  return { nodeName: el.localName, tagName: el.localName, attrs: [...el.attributes].map((a) => ({ name: a.name, value: a.value })), childNodes: [...el.childNodes].map(domNode) };
}

export interface SelfResult {
  layout: Layout;
  reader: Reader;
  restored: boolean;
  ms: { read: number; layout: number };
}

/** Lay out this page's own file and draw it in place of the content. */
export async function startSelf(): Promise<SelfResult> {
  const t0 = performance.now();
  const configEl = document.querySelector(`script[type="${CONFIG_TYPE}"]`);
  const config: SelfConfig = configEl ? JSON.parse(configEl.textContent ?? '{}') : { fallback: [] };
  // The file as the browser parsed it, by the same standard as parse5 in the app.
  const r = readTree(domNode(document.documentElement));
  const css = [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').join('\n');
  const fonts = fontsOfFile(css, config.fallback ?? []);
  const doc = new Doc(r.blocks);
  const layout = new Layout(doc, () => { throw new Error('no preset'); }, pageGeometry(r.page), new Shaper(), 'optimal', new StyleResolver(fonts));
  const tRead = performance.now() - t0;
  const t1 = performance.now();
  const cpEl = document.querySelector(`script[type="${CHECKPOINTS_TYPE}"]`);
  const cp = cpEl ? fromBase64(cpEl.textContent ?? '') : undefined;
  const restored = !!cp && layout.restore(cp);
  if (!restored && doc.blocks.length) {
    layout.breakAll();
    layout.paginate();
    fillReferences(layout);
  }
  const tLayout = performance.now() - t1;
  await loadFonts();
  const heads = new RunningHeads(layout, r.page);
  const host = document.createElement('div');
  host.className = 'pagehtml-view';
  // The title: the file's <title>, else its first heading.
  const title = document.title || doc.blocks.find((b) => /^h[1-6]$/.test(b.type))?.text || '';
  document.body.replaceChildren(host);
  const reader = new Reader(host, layout, heads, title, document.documentElement.lang);
  return { layout, reader, restored, ms: { read: tRead, layout: tLayout } };
}
