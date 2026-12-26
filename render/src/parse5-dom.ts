// What a saved file has in place of parse5 (node/self-part.ts puts it there): the browser's
// own parser, by the same standard. parse5 is 170KB, and every saved file would carry it for
// the one thing the renderer parses: the drawings (document's svg.ts). DOMParser's document
// is inert: nothing in it runs or loads.
import type { HtmlNode } from '../../document/src/html';

const node = (n: Node): HtmlNode => {
  if (n.nodeType === Node.TEXT_NODE) return { nodeName: '#text', value: (n as Text).data };
  if (n.nodeType !== Node.ELEMENT_NODE) return { nodeName: n.nodeName };
  const el = n as Element;
  // parse5 has the prefix of xlink:href apart from its name.
  return { nodeName: el.localName, tagName: el.localName, attrs: [...el.attributes].map((a) => ({ name: a.localName, value: a.value })), childNodes: [...el.childNodes].map(node) };
};
export const parseFragment = (html: string): HtmlNode => ({ nodeName: '#document-fragment', childNodes: [...new DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, 'text/html').body.childNodes].map(node) });

const none = (): never => { throw new Error('a saved file has no parse5'); };
export { none as parse, none as serialize, none as serializeOuter, none as Parser };
