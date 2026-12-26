# The PageHTML renderer

Makes the pages of a [PageHTML](https://pagehtml.org) file: breaks its lines, lays out its pages with their footnotes, columns and tables, in Hebrew, Arabic, English and other scripts, and shows them in a browser or writes them as a PDF. By Yechiel Ben David.

**To use it:**

- [renderer/](renderer/README.md), to show pages, or to know where every line stands: `npm install @pagehtml/renderer`
- [topdf/](topdf/README.md), to make a PDF: `npm install @pagehtml/pdf`

| Folder | What is in it |
|---|---|
| [renderer/](renderer/README.md) | The package `@pagehtml/renderer`: its few names, its command, and its build |
| [topdf/](topdf/README.md) | The package `@pagehtml/pdf`, in the same way |
| `layout/` | The engine. From the document to numbers: fonts, line breaking, pages. It draws nothing, and runs without a browser |
| `render/` | Draws in a browser what the engine computed, and the window in which a file is read |
| `pdf/` | Writes the PDF of what the engine computed: the file itself, its fonts, pictures and links. In `pdf/src/print`, what a printing house asks for |
| `document/` | Reading a file into a model. The same source as in [pagehtml/pagehtml](https://github.com/pagehtml/pagehtml/tree/main/js) |
| `test/` | The tests of the standard that ask for pages, and what runs them |

```sh
npm ci
npm test
```

This builds the packages into `renderer/dist` and `topdf/dist`, checks the types, and runs the tests.

## Where to start reading

`layout/src/layout.ts` makes the pages. It takes lines from `linebreak.ts`, which breaks a paragraph as a whole, by the way of Knuth and Plass. `shape.ts` measures with HarfBuzz. `render/src/line.ts` draws a line so that every browser gives it the width that was computed. `pdf/src/pdf.ts` writes the same line into a PDF, and measures nothing again.

## The standard is not this program

PageHTML is an open standard, and anyone may write another renderer. What a file means is in [the text](https://pagehtml.org/1/core/), and where this program does otherwise, the program is wrong.

## Comments

Open an issue. A small file that shows the fault helps more than a description. The files here are made from another repository, so please suggest a change in an issue and not in a pull request.

## Licence and credit

[Apache License 2.0](LICENSE). You may use, change and sell it, also inside a closed program. Whoever passes it on, or a program made from it, gives with it a copy of the licence and the credit in [NOTICE](NOTICE), and says in the files that were changed that they were.
