// Images in the PDF: each `data:` image of the document once, as an image
// XObject (ISO 32000-1, §8.9), drawn where the layout put it. A JPEG goes in as it is
// (DCTDecode), and its EXIF orientation turns it in the matrix that places it, as browsers
// turn it. A PNG is decoded here (zlib from fflate, the filters of PNG,
// palette, 1 to 16 bits, Adam7) into 8-bit color and, when it has any transparency, a soft
// mask of its alpha (§11.6.5.3).
import { dataUrlBytes, jpegFrame } from '../../document/src/image';
import { unzlibSync } from 'fflate';
import type { Inks } from './ink';
import { name, num, type PdfWriter, type Ref } from './writer';

export interface PdfImage { ref: Ref; key: string; orientation: number; /** It has a color. */ colored: boolean; }

export class Images {
  private bySrc = new Map<string, PdfImage | null>();

  constructor(private pdf: PdfWriter, readonly inks: Inks) {}

  /** The XObject of an image, written the first time; null when it cannot be read. */
  get(src: string): PdfImage | null {
    if (this.bySrc.has(src)) { const im = this.bySrc.get(src)!; if (im) this.inks.met(im); return im; }
    let out: PdfImage | null = null;
    try {
      const b = dataUrlBytes(src), key = `Im${this.bySrc.size + 1}`;
      out = this.inks.picture(this.pdf, b, key) ?? this.asItIs(b, key);
    } catch {
      out = null;
    }
    this.bySrc.set(src, out);
    if (out) this.inks.met(out);
    return out;
  }
  private asItIs(b: Uint8Array, key: string): PdfImage | null {
    if (b[0] === 0x89 && b[1] === 0x50) return writePixels(this.pdf, decodePng(b), key);
    const f = b[0] === 0xff && b[1] === 0xd8 ? jpegFrame(b) : null;
    if (!f || (f.components !== 1 && f.components !== 3 && f.components !== 4)) return null;
    const ref = this.pdf.stream({
      Type: name('XObject'), Subtype: name('Image'), Width: f.width, Height: f.height, BitsPerComponent: 8,
      ColorSpace: name(f.components === 1 ? 'DeviceGray' : f.components === 3 ? 'DeviceRGB' : 'DeviceCMYK'),
      // Adobe writes CMYK JPEGs inverted.
      Decode: f.components === 4 && f.adobe ? [1, 0, 1, 0, 1, 0, 1, 0] : undefined,
      Filter: name('DCTDecode'),
    }, b, undefined, true);
    return { ref, key, orientation: f.orientation, colored: f.components > 1 };
  }

  private seen = new Map<string, { key: string; ref: Ref }>();
  /** The state that lets what is under show through (§11.6.4.4), written the first time. */
  state(fill: number, stroke: number, blend?: 'Saturation' | 'ColorDodge'): string {
    const k = `${num(fill, 3)} ${num(stroke, 3)} ${blend ?? ''}`;
    let hit = this.seen.get(k);
    if (!hit) this.seen.set(k, (hit = { key: `Gs${this.seen.size + 1}`, ref: this.pdf.add({ Type: name('ExtGState'), ca: Number(num(fill, 3)), CA: Number(num(stroke, 3)), ...(blend ? { BM: name(blend) } : {}) }) }));
    return hit.key;
  }
  /** The state in which black is printed over what is under it, and the one in which it takes its place. */
  over(on: boolean): string {
    const k = `over ${on}`;
    let hit = this.seen.get(k);
    if (!hit) this.seen.set(k, (hit = { key: `Gs${this.seen.size + 1}`, ref: this.pdf.add({ Type: name('ExtGState'), OP: on, op: on, OPM: 1 }) }));
    return hit.key;
  }
  states(): Record<string, Ref> | undefined { return this.seen.size ? Object.fromEntries([...this.seen.values()].map((s) => [s.key, s.ref])) : undefined; }

  /** The XObject resources of the images written. */
  resources(): Record<string, Ref> | undefined {
    const r: Record<string, Ref> = {};
    for (const im of this.bySrc.values()) if (im) r[im.key] = im.ref;
    return Object.keys(r).length ? r : undefined;
  }
}

/**
 * The operators that draw an image into the box x, top, w, h (page px, y down), turned by
 * its EXIF orientation: the image's unit square to the box, upright.
 */
export function placeImage(im: PdfImage, x: number, top: number, w: number, h: number): string {
  // The image's unit square (y up) to the displayed one, for each EXIF orientation.
  const turn: Record<number, number[]> = {
    1: [1, 0, 0, 1, 0, 0], 2: [-1, 0, 0, 1, 1, 0], 3: [-1, 0, 0, -1, 1, 1], 4: [1, 0, 0, -1, 0, 1],
    5: [0, -1, -1, 0, 1, 1], 6: [0, -1, 1, 0, 0, 1], 7: [0, 1, 1, 0, 0, 0], 8: [0, 1, -1, 0, 1, 0],
  };
  const t = turn[im.orientation] ?? turn[1];
  const m = (a: number[]) => a.map((n) => num(n)).join(' ');
  return `q ${m([w, 0, 0, -h, x, top + h])} cm${im.orientation === 1 ? '' : ` ${m(t)} cm`} /${im.key} Do Q`;
}

/** No picture on a page has more. */
const MOST_PIXELS = 5e8;

export interface Pixels { width: number; height: number; channels: 1 | 3; color: Uint8Array; alpha: Uint8Array | null }
/** Pixels as an image of the PDF, in the colors of the screen. */
export function writePixels(pdf: PdfWriter, p: Pixels, key: string): PdfImage {
  const smask = p.alpha ? pdf.stream({ Type: name('XObject'), Subtype: name('Image'), Width: p.width, Height: p.height, BitsPerComponent: 8, ColorSpace: name('DeviceGray') }, p.alpha) : undefined;
  const ref = pdf.stream({
    Type: name('XObject'), Subtype: name('Image'), Width: p.width, Height: p.height, BitsPerComponent: 8,
    ColorSpace: name(p.channels === 1 ? 'DeviceGray' : 'DeviceRGB'), SMask: smask,
  }, p.color);
  return { ref, key, orientation: 1, colored: p.channels === 3 };
}

/** A PNG's pixels: 8-bit color (1 or 3 channels) and alpha when it has transparency. */
export function decodePng(b: Uint8Array): Pixels {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let width = 0, height = 0, depth = 8, type = 0, interlace = 0;
  let palette: Uint8Array | null = null, trns: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  for (let p = 8; p + 8 <= b.length;) {
    const len = v.getUint32(p), kind = String.fromCharCode(b[p + 4], b[p + 5], b[p + 6], b[p + 7]);
    const data = b.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') { width = v.getUint32(p + 8); height = v.getUint32(p + 12); depth = b[p + 16]; type = b[p + 17]; interlace = b[p + 20]; }
    else if (kind === 'PLTE') palette = data;
    else if (kind === 'tRNS') trns = data;
    else if (kind === 'IDAT') idat.push(data);
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  const all = new Uint8Array(idat.reduce((s, x) => s + x.length, 0));
  let o = 0;
  for (const x of idat) { all.set(x, o); o += x.length; }
  const samples = type === 2 ? 3 : type === 4 ? 2 : type === 6 ? 4 : 1;
  const bpp = Math.max(1, (samples * depth) >> 3); // bytes per pixel, for the filters
  const passes = (interlace
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]]).map(([x0, y0, dx, dy]) => ({ x0, y0, dx, dy, pw: Math.ceil((width - x0) / dx), ph: Math.ceil((height - y0) / dy) })).filter((s) => s.pw > 0 && s.ph > 0);
  const size = passes.reduce((s, x) => s + x.ph * (1 + Math.ceil((x.pw * samples * depth) / 8)), 0);
  // What the header says is held to what came: zlib makes no more than 1,032 bytes of one, and no picture on a page has more pixels than this.
  if (width * height > MOST_PIXELS || size > all.length * 1032) throw new Error('a PNG larger than what is in it');
  const raw = unzlibSync(all, { out: new Uint8Array(size) });
  const max = (1 << depth) - 1, n = width * height;
  const channels: 1 | 3 = type === 0 || type === 4 ? 1 : 3;
  const color = new Uint8Array(n * channels);
  let alpha: Uint8Array | null = null;
  const clear = (i: number, a: number) => { alpha ??= new Uint8Array(n).fill(255); alpha[i] = a; };
  const word = (d: Uint8Array, k: number) => (d[k * 2] << 8) | d[k * 2 + 1];
  let at = 0;
  for (const { x0, y0, dx, dy, pw, ph } of passes) {
    const stride = Math.ceil((pw * samples * depth) / 8);
    let prev = new Uint8Array(stride);
    for (let r = 0; r < ph; r++) {
      const f = raw[at++], line = raw.subarray(at, at + stride);
      at += stride;
      if (f === 1) for (let i = bpp; i < stride; i++) line[i] += line[i - bpp];
      else if (f === 2) for (let i = 0; i < stride; i++) line[i] += prev[i];
      else if (f === 3) for (let i = 0; i < stride; i++) line[i] += ((i >= bpp ? line[i - bpp] : 0) + prev[i]) >> 1;
      else if (f === 4) for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? line[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        const pp = a + up - c, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - c);
        line[i] += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      prev = line;
      const row = (y0 + r * dy) * width + x0;
      /** A sample of this line, as a number of `depth` bits, and as one of 8. */
      const of = (k: number) => { if (depth === 8) return line[k]; if (depth === 16) return word(line, k); const bit = k * depth; return (line[bit >> 3] >> (8 - depth - (bit & 7))) & max; };
      const to8 = (s: number) => (depth === 8 ? s : depth === 16 ? s >> 8 : Math.round((s * 255) / max));
      for (let k = 0; k < pw; k++) {
        const i = row + k * dx, s = k * samples;
        if (type === 3) {
          const idx = of(s);
          if (palette) for (let c = 0; c < 3; c++) color[i * 3 + c] = palette[idx * 3 + c];
          if (trns && idx < trns.length && trns[idx] < 255) clear(i, trns[idx]);
        } else if (channels === 1) {
          const v = of(s);
          color[i] = to8(v);
          if (type === 4) { const a = of(s + 1); if (a !== max) clear(i, to8(a)); } else if (trns && trns.length >= 2 && v === word(trns, 0)) clear(i, 0);
        } else {
          const v0 = of(s), v1 = of(s + 1), v2 = of(s + 2);
          color[i * 3] = to8(v0); color[i * 3 + 1] = to8(v1); color[i * 3 + 2] = to8(v2);
          if (type === 6) { const a = of(s + 3); if (a !== max) clear(i, to8(a)); } else if (trns && trns.length >= 6 && v0 === word(trns, 0) && v1 === word(trns, 1) && v2 === word(trns, 2)) clear(i, 0);
        }
      }
    }
  }
  return { width, height, channels, color, alpha };
}
