// What this package gives and takes. The build puts this file, as it is, at the head of index.d.ts, so it imports nothing.

/** Lengths are CSS pixels, 96 to an inch, from the top left corner of the page. */
export interface Line {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** From the top of the page. */
  baseline: number;
  /** It is of a footnote. */
  note?: true;
  /** By how many degrees the line is turned, clockwise. Its box is then the one it takes on the sheet, and `baseline` is as before the turn. */
  turned?: number;
}
export interface Page {
  /** The number that is printed on it, or would be. */
  number: number;
  side: 'right' | 'left';
  width: number;
  height: number;
  /** From the top down. Heads and numbers in the margins are not here, but in `margins`. */
  lines: Line[];
  /** What stands in the margins, by the name of the box: `bottom-center` and the like. */
  margins: { name: string; text: string }[];
}
export interface Heading {
  text: string;
  level: number;
  /** Which of `pages` it is on, from 0. */
  page: number;
}
export interface Pagination {
  pages: Page[];
  headings: Heading[];
  /** Characters that no font of the file has. Not empty: another program may break these lines elsewhere. */
  missing: string[];
  /** What in the file was not done as it is written, in words for a developer. */
  notDone: string[];
}
/** A font to measure with, in place of the one that a file with none is given. */
export interface Font {
  family: string;
  /** The bytes of a WOFF2, WOFF or TrueType file. */
  data: Uint8Array;
  weight?: number;
  italic?: boolean;
}
export interface Options {
  /** For the characters that no font of the file has, in this order. They are not put into the file. */
  fonts?: Font[];
}

export interface Api {
  /** Where every line of a file stands. Runs nothing in it.
   * @throws NoFontError when it has fonts and none can be read, or when there is no text in it, such as when it is images alone */
  paginate(file: Uint8Array | string, options?: Options): Pagination;
  /** Makes a PageHTML file of content: the same document with a renderer in it, so that any browser shows its pages with no network. A renderer that is there is replaced. Content with no fonts is given Noto Serif.
   * @throws NoFontError as `paginate` does
   * @throws Error when there is no `</body>` in it, or when a WOFF2 font needs `useBrotli` */
  embed(file: Uint8Array | string): string;
  /** In a browser: shows the pages of a file in a frame of its own, which is put in `place`.
   * @throws NoFontError and Error, as `embed` does */
  show(place: Element, file: Uint8Array | string): HTMLIFrameElement;
  /** How to open Brotli, which WOFF2 fonts are packed with. Node needs no call. In a browser, give one before `paginate` or `embed`. */
  useBrotli(decode: (data: Uint8Array) => Uint8Array): void;
}
