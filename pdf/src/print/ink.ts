// The inks of a printing house: a gray is of the black ink alone, and with a profile of the
// press every color, and every picture, is of its four inks.
import { jpegFrame } from '../../../document/src/image';
import { decode as decodeJpeg } from 'jpeg-js';
import type { Rgb } from '../color';
import { decodePng, writePixels, type PdfImage } from '../images';
import { Inks } from '../ink';
import { name, num, type PdfWriter } from '../writer';
import type { Cmyk, PressProfile } from './icc';

/** No color of its own: the same of red, green and blue, as far as 8 bits tell. */
const neutral = (c: Rgb) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) < 0.002;
const hexOf = (c: Rgb) => [c.r, c.g, c.b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');

export class PressInks extends Inks {
  /** Since the page began: something in a color was drawn, the most ink in one place (1 for each full ink), and the size of the smallest text of several inks. */
  colored = false;
  most = 0;
  small = Infinity;
  /** The colors that were drawn, by their six digits, with their inks. */
  readonly used = new Map<string, Cmyk>();
  /** The most ink in a picture, but for a pixel in a thousand. */
  private readonly inPicture = new WeakMap<PdfImage, number>();

  /** `press`: the colors are of its inks. `own`: the inks the document itself says of its colors, by their six digits. */
  constructor(private readonly press?: PressProfile, private readonly own?: ReadonlyMap<string, Cmyk>) { super(); }
  start() { this.colored = false; this.most = 0; this.small = Infinity; }

  override fill(c: Rgb): string { return this.of(c, 'g', 'k', super.fill(c)); }
  override stroke(c: Rgb): string { return this.of(c, 'G', 'K', super.stroke(c)); }
  /** The black ink alone, all of it: it is printed over what is under it, so that no white shows where the inks do not meet. */
  override over(c: Rgb): boolean { return !!this.press && neutral(c) && c.g < 0.002 && c.a === undefined; }
  override letters(c: Rgb, size: number) { const mix = this.mix(c); if (mix && mix.filter((v) => v > 0.05).length > 1) this.small = Math.min(this.small, size); }
  /** The inks of a color; null where it is not written in them. */
  private mix(c: Rgb): Cmyk | null {
    if (!this.press) return null;
    if (neutral(c)) return [0, 0, 0, 1 - c.g];
    const hex = hexOf(c);
    let mix = this.used.get(hex);
    if (!mix) this.used.set(hex, (mix = this.own?.get(hex) ?? this.press.cmyk(c.r, c.g, c.b)));
    return mix;
  }
  private of(c: Rgb, gray: string, cmyk: string, screen: string): string {
    if (!neutral(c)) this.colored = true;
    const mix = this.mix(c);
    if (mix) { this.most = Math.max(this.most, mix[0] + mix[1] + mix[2] + mix[3]); return `${mix.map((v) => num(v, 3)).join(' ')} ${cmyk}`; }
    return neutral(c) ? `${num(c.g, 3)} ${gray}` : screen;
  }

  override met(im: PdfImage) { if (im.colored) this.colored = true; this.most = Math.max(this.most, this.inPicture.get(im) ?? 0); }
  /**
   * A gray picture may be saved as one of three colors, and only its pixels say so. A JPEG made again would lose of what it
   * has, so what is not written as it came is written as pixels.
   */
  override picture(pdf: PdfWriter, b: Uint8Array, key: string): PdfImage | undefined {
    if (b[0] === 0xff && b[1] === 0xd8) {
      const f = jpegFrame(b);
      if (f?.components !== 3) return undefined;
      const id = idOf(b);
      if (!this.press && COLORED.has(id)) return undefined;
      const p = decodeJpeg(b, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 4096, maxResolutionInMP: 500 }), gray = COLORED.has(id) ? null : grayOf(p.data, NEAR);
      if (gray) {
        const ref = pdf.stream({ Type: name('XObject'), Subtype: name('Image'), Width: p.width, Height: p.height, BitsPerComponent: 8, ColorSpace: name('DeviceGray'), DecodeParms: { Predictor: 15, Colors: 1, Columns: p.width } }, upRows(gray, p.width, p.height));
        return { ref, key, orientation: f.orientation, colored: false };
      }
      COLORED.add(id);
      return this.press && this.pressed(pdf, this.press, p.width, p.height, p.data, null, key, f.orientation);
    }
    if (b[0] !== 0x89 || b[1] !== 0x50) return undefined;
    const p = decodePng(b), gray = p.channels === 3 ? grayOf(p.color) : null;
    if (gray) return writePixels(pdf, { ...p, channels: 1, color: gray }, key);
    return p.channels === 3 && this.press ? this.pressed(pdf, this.press, p.width, p.height, p.color, p.alpha, key, 1) : writePixels(pdf, p, key);
  }
  /** Pixels in the inks of the press. */
  private pressed(pdf: PdfWriter, press: PressProfile, width: number, height: number, rgb: Uint8Array, alpha: Uint8Array | null, key: string, orientation: number): PdfImage {
    const px = press.picture(rgb), sums = new Uint32Array(1021);
    for (let i = 0; i < px.length; i += 4) sums[px[i] + px[i + 1] + px[i + 2] + px[i + 3]]++;
    let left = px.length / 4000, most = 1020;
    while (most > 0 && (left -= sums[most]) >= 0) most--;
    const mask = alpha ? pdf.stream({ Type: name('XObject'), Subtype: name('Image'), Width: width, Height: height, BitsPerComponent: 8, ColorSpace: name('DeviceGray') }, alpha) : undefined;
    const ref = pdf.stream({ Type: name('XObject'), Subtype: name('Image'), Width: width, Height: height, BitsPerComponent: 8, ColorSpace: name('DeviceCMYK'), SMask: mask, DecodeParms: { Predictor: 15, Colors: 4, Columns: width } }, upRows(px, width * 4, height));
    const im = { ref, key, orientation, colored: true };
    this.inPicture.set(im, most / 255);
    return im;
  }
}

/** Rows of bytes, each as what it adds to the one above (the Up filter of PNG): a picture is smaller so. */
function upRows(px: Uint8Array, row: number, height: number): Uint8Array {
  const rows = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) {
    const to = y * (row + 1), at = y * row;
    rows[to] = y ? 2 : 0;
    for (let x = 0; x < row; x++) rows[to + 1 + x] = y ? px[at + x] - px[at + x - row] : px[at + x];
  }
  return rows;
}

/** How far red, green and blue of a gray in a JPEG may be from each other: what rounding makes of it, which no eye sees. */
const NEAR = 2;
/** JPEGs that were read and have a color. The window of the printing house makes the PDF anew at every choice, and each is read once for this. */
const COLORED = new Set<string>();
const idOf = (b: Uint8Array) => { let h = 0x811c9dc5; for (let i = 0; i < b.length; i++) h = Math.imul(h ^ b[i], 0x01000193); return `${b.length} ${h}`; };

/** The pixels as grays, when all of them are, to within `near`; null: some have a color. */
function grayOf(rgb: Uint8Array, near = 0): Uint8Array | null {
  const out = new Uint8Array(rgb.length / 3);
  for (let i = 0; i < out.length; i++) {
    const r = rgb[3 * i], g = rgb[3 * i + 1], b = rgb[3 * i + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > near) return null;
    out[i] = Math.round((r + 2 * g + b) / 4);
  }
  return out;
}
