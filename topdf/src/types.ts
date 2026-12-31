// What this package gives and takes. The build puts this file, as it is, at the head of index.d.ts, so it imports nothing.

/** A font to measure with, in place of the one that a file with none is given. */
export interface Font {
  family: string;
  /** The bytes of a WOFF2, WOFF or TrueType file. */
  data: Uint8Array;
  weight?: number;
  italic?: boolean;
}
/** For a printing house. New, and not yet proven: no house has printed from it, so send a proof first. */
export interface Print {
  /** `house`, when it is not said: 3 mm of bleed, or what the file says, and crop marks. `kdp`: the bleed and margins of Amazon KDP. `final`: the page in its size and no more. */
  to?: 'house' | 'kdp' | 'final';
  /** How far what reaches the edge goes past it, in millimetres. */
  bleed?: number;
  /** Lines that say where to cut. */
  marks?: boolean;
  /** Pages in a signature: it is said when the number of pages is not a multiple of it. */
  signature?: number;
  /** The color profile of the press, an ICC file for four inks that the house gives. Colors and pictures are then written in its inks. Without it, black and gray are of the black ink alone, and colors are as on the screen. */
  profile?: Uint8Array;
  /** Write the file as PDF/X-4, with a profile only. That standard asks for the date it was made, so it is given. */
  x4?: { date: string };
}
/** Something that may come out wrong in print. */
export interface Finding {
  kind: string;
  /** An error is seen in print; a warning may be meant. */
  level: 'error' | 'warning';
  /** The first page it is on, from 0. */
  page: number;
  /** On how many pages it is. */
  pages: number;
  /** What it is, in words. */
  says: string;
}
export interface Options {
  /** For the characters that no font of the file has, in this order. */
  fonts?: Font[];
  /** Bookmarks from the headings. They are made unless this is false. */
  bookmarks?: boolean;
  /** Links, from references to pages and from the calls of notes too. They are made unless this is false. */
  links?: boolean;
  /** For a printing house. There are then no bookmarks and no links. */
  print?: Print;
}
export interface Pdf {
  bytes: Uint8Array;
  /** How many pages it has. */
  pages: number;
  /** Characters that no font of the file has. They are not in the PDF as they should be. */
  missing: string[];
  /** What in the file was not done as it is written, in words for a developer. */
  notDone: string[];
  /** What was found in the pages before print. Empty when `print` is not asked for. */
  findings: Finding[];
}

export interface Api {
  /** The PDF of a file. Runs nothing in it. The same file gives the same bytes.
   * @throws NoFontError when it has fonts and none can be read, or when there is no text in it, such as when it is images alone
   * @throws Error when something in `print` is not of its form, or there is `x4` with no `profile` */
  toPdf(file: Uint8Array | string, options?: Options): Promise<Pdf>;
  /** How to open Brotli, which WOFF2 fonts are packed with. Node needs no call. In a browser, give one before `toPdf`. */
  useBrotli(decode: (data: Uint8Array) => Uint8Array): void;
  /** What cuts a font down to the letters in use: `harfbuzzjs/dist/harfbuzz-subset.wasm`. Node needs no call. In a browser without one, fonts go in whole. */
  useSubsetter(wasm: BufferSource | (() => Promise<BufferSource>)): void;
}
