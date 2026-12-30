# @pagehtml/renderer

Makes the pages of a [PageHTML](https://pagehtml.org) file: breaks its lines, lays out its pages with their footnotes, and shows them in a browser. It works in Node and in a browser.

**This is version 0:** names may still change.

## A file that shows its pages by itself

```sh
npx @pagehtml/renderer book.page.html out.page.html
```

`out.page.html` opens in any browser as pages, with no network and nothing to install. It stays a PageHTML file, and can go on being edited. The renderer adds about half a megabyte to it. Its bar speaks the language of the document in Hebrew, English, Arabic, German, Spanish, French, Portuguese and Russian, and English for any other.

The same from a program:

```js example
import { readFileSync, writeFileSync } from 'node:fs';
import { embed } from '@pagehtml/renderer';

writeFileSync('out.page.html', embed(readFileSync('book.page.html')));
```

## Where every line stands

```js example
import { readFileSync } from 'node:fs';
import { paginate } from '@pagehtml/renderer';

const { pages, headings, missing } = paginate(readFileSync('book.page.html'));
console.log(pages.length, 'pages');
for (const line of pages[0].lines) console.log(line.x, line.y, line.text);
for (const h of headings) console.log(h.text, pages[h.page].number);
```

Lines are measured with the fonts that are in the file. When it carries none, give one, or `NoFontError` is thrown: `paginate(file, { fonts: [{ family: 'Body', data: readFileSync('body.woff2') }] })`. `missing` has the characters that no font has.

## In your own page

```js
import { show } from '@pagehtml/renderer';

show(document.querySelector('#book'), await (await fetch('book.page.html')).text());
```

The pages stand in a frame that fills the element, so give the element a height. The frame is closed off: scripts that are in the file do not run, it asks for nothing over the network, and it does not reach the page around it. A link in it opens in a new window when it is pressed.

In a browser, fonts that are packed as WOFF2 need a Brotli decoder, which you give once: `useBrotli(decode)`. A file with WOFF or TrueType fonts needs none, nor does one that `embed` made in Node.

## What it does not do

- It makes no PDF: for that there is [@pagehtml/pdf](https://www.npmjs.com/package/@pagehtml/pdf). A file that `embed` made can be printed from the browser, by its button or by the browser's own menu, with every page on a sheet of its own size; the browser can save that as a PDF. Safari gives all the sheets one size. What `show` shows is not printed so: only what is on the screen.
- It edits nothing. To read or change a file, use [@pagehtml/document](https://www.npmjs.com/package/@pagehtml/document).
- It is one way to lay out PageHTML. The standard leaves some choices open, such as which of two good places to break a line, so another program may differ there and still be right.

## Licence and credit

[Apache License 2.0](LICENSE). You may use it in any program, also one that is sold. Whoever passes it on gives with it the licence and the credit that is in [NOTICE](NOTICE). A file that `embed` made has both inside it, under the ⓘ button, so there you owe nothing more.
