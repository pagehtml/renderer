// How a color is written in the PDF: as the page shows it (RGB). Whoever hands the file over otherwise writes
// colors and pictures in a way of its own, in place of this.
import type { Rgb } from './color';
import type { PdfImage } from './images';
import { num, type PdfWriter } from './writer';

export class Inks {
  fill(c: Rgb): string { return `${rgb(c)} rg`; }
  stroke(c: Rgb): string { return `${rgb(c)} RG`; }
  /** Whether text in this color is printed over what is under it, and does not take its place. */
  over(_c: Rgb): boolean { return false; }
  /** Letters of this size, px, are written in this color. */
  letters(_c: Rgb, _size: number): void {}
  /** A picture that is written in a way of its own; undefined: as it is. */
  picture(_pdf: PdfWriter, _file: Uint8Array, _key: string): PdfImage | undefined { return undefined; }
  /** A picture is drawn. */
  met(_im: PdfImage): void {}
}
const rgb = (c: Rgb) => `${num(c.r, 3)} ${num(c.g, 3)} ${num(c.b, 3)}`;
