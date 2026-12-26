# @pagehtml/pdf

Makes a PDF of a [PageHTML](https://pagehtml.org) file: its pages, footnotes, tables and page numbers, in Hebrew, Arabic, English and other scripts. It needs no browser, and it works in Node and in a browser.

**This is version 0:** names may still change.

## From the command line

```sh
npx @pagehtml/pdf book.page.html book.pdf
```

## In a program

```js example
import { readFileSync, writeFileSync } from 'node:fs';
import { toPdf } from '@pagehtml/pdf';

const { bytes, pages, missing, notDone } = await toPdf(readFileSync('book.page.html'));
writeFileSync('book.pdf', bytes);
console.log(pages, 'pages', missing, notDone);
```

- **The pages are those of [@pagehtml/renderer](https://www.npmjs.com/package/@pagehtml/renderer),** line for line. What is seen in a browser is what is in the PDF.
- **Text can be searched and copied,** also from right to left. Fonts are in the PDF, cut down to the letters in use. Hebrew with vowel points is found in Chrome and in Firefox, and in Preview on a Mac it is not.
- **Headings are bookmarks,** and references to pages, notes and addresses are links. `toPdf(file, { bookmarks: false, links: false })` leaves them out.
- **The same file gives the same bytes:** no date is written in it.
- **`missing` and `notDone`** say what did not come out as the file says it. Look at them before you send the PDF to others.

Text is measured with the fonts that are in the file. When it carries none, give one, or `NoFontError` is thrown: `toPdf(file, { fonts: [{ family: 'Body', data: readFileSync('body.woff2') }] })`.

## For a printing house

**New, and not yet proven.** No printing house has printed from it, and its PDF/X-4 was opened without fault by Ghostscript and Poppler but was not certified by a tool for that standard. Send a proof first, and please [say how it went](https://github.com/pagehtml/renderer/issues).

```sh
npx @pagehtml/pdf book.page.html book.pdf --print house --bleed 3 --profile press.icc --x4
```

```js example
import { readFileSync, writeFileSync } from 'node:fs';
import { toPdf } from '@pagehtml/pdf';

const { bytes, findings } = await toPdf(readFileSync('book.page.html'), { print: { to: 'house', bleed: 3, signature: 16 } });
writeFileSync('book.pdf', bytes);
for (const f of findings) console.log(f.level, 'page', f.page + 1, f.says);
```

- **`to`** is `house` (bleed and crop marks), `kdp` (the bleed and margins of Amazon KDP, as its pages said in December 2026) or `final` (the page in its size and no more).
- **Black is of the black ink alone,** in text, lines and gray pictures, so that small letters stay sharp.
- **With `profile`,** the ICC file that the house gives, colors and pictures are written in the four inks of its press. No profile comes with the package. A file may say the inks of a color itself, and then those are used.
- **With `x4: { date }`** as well, the file is written as PDF/X-4. A date is asked for because the standard wants one in the file.
- **`findings`** says what may come out wrong: a font that is missing, a picture of too few dots, text by the cut, a narrow margin at the binding, too much ink. It stops nothing.

There are no spot colors, no PDF/X-1a, and no laying out of pages on a press sheet.

## In a browser

Two things that Node finds by itself are given once, before the first call:

```js
import { toPdf, useBrotli, useSubsetter } from '@pagehtml/pdf';

useBrotli(decode); // for fonts that are packed as WOFF2
useSubsetter(await (await fetch('/harfbuzz-subset.wasm')).arrayBuffer()); // from harfbuzzjs/dist
```

Without the second, fonts go into the PDF whole, and it is larger.

## What it does not do

- It opens PageHTML files, and not every page of the web. To write one, use [@pagehtml/document](https://www.npmjs.com/package/@pagehtml/document).
- The PDF has no tags for screen readers. The PageHTML file itself is the one to give to whoever uses one.
- Comments of a review are not in the PDF.

## Licence and credit

[Apache License 2.0](LICENSE). You may use it in any program, also one that is sold. Whoever passes it on gives with it the licence and the credit that is in [NOTICE](NOTICE). For a PDF that it made you owe nothing.
