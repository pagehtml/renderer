# @pagehtml/renderer

Makes PageHTML content a [PageHTML](https://pagehtml.org) file, which shows its own pages in any browser. It breaks the lines and lays out the pages with their footnotes. It works in Node and in a browser.

**This is version 0:** names may still change.

## A file that shows its pages by itself

```sh
npx @pagehtml/renderer book.html book.page.html
```

`book.html` is the content: the document in HTML and CSS. `book.page.html` is the file, with the PageHTML viewer, which is this package, embedded in it. It opens in any browser that runs scripts as pages, with no network and nothing to install, and can go on being edited. Where scripts do not run, its text is shown as one long page. The viewer adds about half a megabyte to it. Its bar speaks the language of the document in Hebrew, English, Arabic, German, Spanish, French, Portuguese and Russian, and English for any other.

The same from a program, `make.mjs`:

```js example
import { readFileSync, writeFileSync } from 'node:fs';
import { embed } from '@pagehtml/renderer';

writeFileSync('book.page.html', embed(readFileSync('book.html')));
```

**Fonts.** Lines end in the same places everywhere only when the fonts are in the file. Content with no fonts is given Noto Serif, in the parts that its letters need: Hebrew, Greek, Cyrillic and Latin. To use a font of your own, write it in the content as `@font-face`, with a `data:` address.

**From another language.** The file `renderer-part.html` of this package is the viewer, ready to be put in as it is, right before `</body>`. It is the same for every document. The content has to carry its fonts by itself, as WOFF or TrueType. In Python:

```py
part = open('node_modules/@pagehtml/renderer/renderer-part.html', encoding='utf-8').read()
head, end = content.rsplit('</body>', 1)
page_html = head + part + '</body>' + end
```

## Where every line stands

```js example
import { readFileSync } from 'node:fs';
import { paginate } from '@pagehtml/renderer';

const { pages, headings, missing, notDone } = paginate(readFileSync('book.page.html'));
console.log(pages.length, 'pages');
for (const line of pages[0].lines) console.log(line.x, line.y, line.text);
for (const h of headings) console.log(h.text, pages[h.page].number);
```

Lines are measured with the fonts that are in the file, or with Noto Serif when it carries none. To measure with another, give it: `paginate(file, { fonts: [{ family: 'Body', data: readFileSync('body.woff2') }] })`. `missing` has the characters that no font has, and `notDone` says what else did not come out as the file says it. Equations, for example, need a font of mathematics, such as STIX Two Math.

## In your own page

```js
import { show } from '@pagehtml/renderer';

show(document.querySelector('#book'), await (await fetch('book.page.html')).text());
```

The pages stand in a frame that fills the element, so give the element a height. The frame is closed off: scripts that are in the file do not run, it asks for nothing over the network, and it does not reach the page around it. A link in it opens in a new window when it is pressed.

**With a bundler,** such as esbuild, webpack or Vite, there is nothing to set up and no file to copy. In a project whose `package.json` says `"type": "commonjs"`, as `npm init -y` writes it, webpack takes `import` only from a file named `.mjs`; `require` works there too. The code runs in Safari, in Firefox, and in Chrome and Edge from version 115.

In a browser, fonts that are packed as WOFF2 need a Brotli decoder, which you give once: `useBrotli(decode)`. A file with WOFF or TrueType fonts needs none, nor does one that `embed` made in Node.

## What it does not do

- It makes no PDF: for that there is [@pagehtml/pdf](https://www.npmjs.com/package/@pagehtml/pdf). A file that `embed` made can be printed from the browser, by its button or by the browser's own menu, with every page on a sheet of its own size; the browser can save that as a PDF. Safari gives all the sheets one size. What `show` shows is not printed so: only what is on the screen.
- It edits nothing. To read or change a file, use [@pagehtml/document](https://www.npmjs.com/package/@pagehtml/document).
- It is one way to lay out PageHTML. The standard leaves some choices open, such as which of two good places to break a line, so another program may differ there and still be right.

## Licence and credit

[Apache License 2.0](LICENSE). You may use it in any program, also one that is sold. Whoever passes it on gives with it the licence and the credit that is in [NOTICE](NOTICE). A file that `embed` made has both inside it, under the ⓘ button, so there you owe nothing more.
