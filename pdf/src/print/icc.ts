// A color profile of a press (ICC.1:2010 and ICC.1:2001-04): what inks make a color on its paper. Colors
// come as sRGB and go relative to the paper's white, black to the darkest the press has (black point
// compensation), as programs for print do by default.

/** Four inks, 0–1: cyan, magenta, yellow, black. */
export type Cmyk = [c: number, m: number, y: number, k: number];
type Curve = (x: number) => number;
/** From n channels to m, each 0–1. */
type Pipe = (x: number[]) => number[];

const D50 = [0.9642, 1, 0.8249];
const clamp = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

class Reader {
  readonly v: DataView;
  constructor(readonly b: Uint8Array) { this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  u8(o: number) { return this.v.getUint8(o); }
  u16(o: number) { return this.v.getUint16(o); }
  u32(o: number) { return this.v.getUint32(o); }
  fixed(o: number) { return this.v.getInt32(o) / 65536; }
  tag(o: number) { return String.fromCharCode(this.u8(o), this.u8(o + 1), this.u8(o + 2), this.u8(o + 3)); }
}

/** Values between those of a table, evenly apart. */
const table = (t: ArrayLike<number>): Curve => (t.length === 1 ? () => t[0] : (x) => { const p = clamp(x) * (t.length - 1), i = Math.min(t.length - 2, Math.floor(p)), f = p - i; return t[i] * (1 - f) + t[i + 1] * f; });

/** A curve (`curv`, `para`), and how many bytes it takes. */
function curveAt(r: Reader, o: number): { f: Curve; size: number } {
  const type = r.tag(o);
  if (type === 'curv') {
    const n = r.u32(o + 8), size = 12 + 2 * n;
    if (!n) return { f: (x) => x, size };
    if (n === 1) { const g = r.u16(o + 12) / 256; return { f: (x) => clamp(x) ** g, size }; }
    return { f: table(Float64Array.from({ length: n }, (_, i) => r.u16(o + 12 + 2 * i) / 65535)), size };
  }
  if (type !== 'para') throw new Error('a curve of another kind');
  const kind = r.u16(o + 8), count = [1, 3, 4, 5, 7][kind];
  if (!count) throw new Error('a curve of another kind');
  const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: count }, (_, i) => r.fixed(o + 12 + 4 * i)), up = (x: number) => Math.max(0, a * x + b) ** g;
  const made: Curve[] = [(x) => x ** g, (x) => (x >= -b / a ? up(x) : 0), (x) => (x >= -b / a ? up(x) + c : c), (x) => (x >= d ? up(x) : c * x), (x) => (x >= d ? up(x) + e : c * x + f)];
  return { f: made[kind], size: 12 + 4 * count };
}
function curvesAt(r: Reader, o: number, n: number): Curve[] {
  return Array.from({ length: n }, () => { const c = curveAt(r, o); o += (c.size + 3) & ~3; return c.f; });
}

/** A grid of values, `sizes` points along each channel: what is between them is by all the corners around. */
function grid(sizes: number[], out: number, values: Float32Array): Pipe {
  const n = sizes.length, step = new Array<number>(n);
  for (let i = n - 1, s = out; i >= 0; i--) { step[i] = s; s *= sizes[i]; }
  return (x) => {
    const at = new Array<number>(n), f = new Array<number>(n), y = new Array<number>(out).fill(0);
    let base = 0;
    for (let i = 0; i < n; i++) { const p = clamp(x[i]) * (sizes[i] - 1); at[i] = Math.min(Math.max(0, sizes[i] - 2), Math.floor(p)); f[i] = p - at[i]; base += at[i] * step[i]; }
    for (let k = 0; k < 1 << n; k++) {
      let w = 1, o = base;
      for (let i = 0; i < n; i++) if (k & (1 << i)) { w *= f[i]; if (sizes[i] > 1) o += step[i]; } else w *= 1 - f[i];
      if (w) for (let j = 0; j < out; j++) y[j] += w * values[o + j];
    }
    return y;
  };
}

/** A table of the profile: channels in and out as 0–1, and `lab`, how its Lab side is written. */
function pipeAt(r: Reader, o: number): { pipe: Pipe; lab: 8 | 16 | 4 } {
  const type = r.tag(o), n = r.u8(o + 8), m = r.u8(o + 9), curves = (list: Curve[]): Pipe => (x) => x.map((v, i) => list[i](v));
  if (type === 'mft1' || type === 'mft2') {
    const wide = type === 'mft2', size = r.u8(o + 10), top = wide ? 65535 : 255, bytes = wide ? 2 : 1, inN = wide ? r.u16(o + 48) : 256, outN = wide ? r.u16(o + 50) : 256;
    let at = o + (wide ? 52 : 48);
    const read = (count: number) => { const a = new Float32Array(count); for (let i = 0; i < count; i++, at += bytes) a[i] = (wide ? r.u16(at) : r.u8(at)) / top; return a; };
    const ins = Array.from({ length: n }, () => table(read(inN))), g = grid(new Array(n).fill(size), m, read(size ** n * m)), outs = Array.from({ length: m }, () => table(read(outN)));
    return { pipe: (x) => curves(outs)(g(curves(ins)(x))), lab: wide ? 16 : 8 };
  }
  if (type !== 'mAB ' && type !== 'mBA ') throw new Error('a table of another kind');
  const [bAt, matrixAt, mAt, clutAt, aAt] = [12, 16, 20, 24, 28].map((x) => r.u32(o + x)), toLab = type === 'mAB ', sideB = toLab ? m : n, sideA = toLab ? n : m;
  const steps: Pipe[] = [];
  const b = bAt ? curves(curvesAt(r, o + bAt, sideB)) : null, mid = mAt ? curves(curvesAt(r, o + mAt, 3)) : null, a = aAt ? curves(curvesAt(r, o + aAt, sideA)) : null;
  const e = matrixAt ? Array.from({ length: 12 }, (_, i) => r.fixed(o + matrixAt + 4 * i)) : null;
  const matrix: Pipe | null = e && ((x) => [0, 1, 2].map((i) => e[3 * i] * x[0] + e[3 * i + 1] * x[1] + e[3 * i + 2] * x[2] + e[9 + i]));
  let clut: Pipe | null = null;
  if (clutAt) {
    const sizes = Array.from({ length: n }, (_, i) => r.u8(o + clutAt + i)), wide = r.u8(o + clutAt + 16) === 2, count = sizes.reduce((x, y) => x * y, m), values = new Float32Array(count);
    for (let i = 0; i < count; i++) values[i] = wide ? r.u16(o + clutAt + 20 + 2 * i) / 65535 : r.u8(o + clutAt + 20 + i) / 255;
    clut = grid(sizes, m, values);
  }
  for (const s of toLab ? [a, clut, mid, matrix, b] : [b, matrix, mid, clut, a]) if (s) steps.push(s);
  return { pipe: (x) => steps.reduce((v, s) => s(v), x), lab: 4 };
}

/** Lab as the channels of a table, and back (ICC.1:2010, §6.3.4.2; the 16 bits of a `mft2` are the old ones, §10.10). */
const intoLab = (lab: number[], how: 8 | 16 | 4) => (how === 16 ? [lab[0] * 652.8 / 65535, (lab[1] + 128) * 256 / 65535, (lab[2] + 128) * 256 / 65535] : [lab[0] / 100, (lab[1] + 128) / 255, (lab[2] + 128) / 255]);
const outOfLab = (x: number[], how: 8 | 16 | 4) => (how === 16 ? [x[0] * 65535 / 652.8, x[1] * 65535 / 256 - 128, x[2] * 65535 / 256 - 128] : [x[0] * 100, x[1] * 255 - 128, x[2] * 255 - 128]);

const E = 216 / 24389, K = 24389 / 27;
const toLab = (xyz: number[]) => { const [x, y, z] = xyz.map((v, i) => { const t = v / D50[i]; return t > E ? Math.cbrt(t) : (K * t + 16) / 116; }); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
const lightness = (L: number) => (L > 8 ? ((L + 16) / 116) ** 3 : L / K);
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** sRGB, adapted to D50 (Bradford). */
const xyzOf = (r: number, g: number, b: number) => { const [x, y, z] = [linear(r), linear(g), linear(b)]; return [0.4360747 * x + 0.3850649 * y + 0.1430804 * z, 0.2225045 * x + 0.7168786 * y + 0.0606169 * z, 0.0139322 * x + 0.0971045 * y + 0.7141733 * z]; };
export const labOf = (r: number, g: number, b: number) => toLab(xyzOf(r, g, b));

/** Points of the grid pictures are made by, along each of red, green and blue. */
const SIDE = 33;

export class PressProfile {
  readonly name: string;
  private readonly from: ReturnType<typeof pipeAt>;
  private readonly to: ReturnType<typeof pipeAt>;
  private readonly black: number;
  private cube?: Float32Array;

  /** Throws, in words for whoever chose the file, when it is no profile of a press in four inks. */
  constructor(readonly bytes: Uint8Array) {
    const r = new Reader(bytes);
    if (bytes.length < 132 || r.tag(36) !== 'acsp') throw new Error('not a color profile');
    if (r.tag(16) !== 'CMYK') throw new Error('not a profile of CMYK');
    if (r.tag(12) !== 'prtr' || r.tag(20) !== 'Lab ') throw new Error('not a profile of a press');
    const tags = new Map<string, number>();
    for (let i = 0, n = r.u32(128); i < n && i < 200; i++) tags.set(r.tag(132 + 12 * i), r.u32(136 + 12 * i));
    const to = tags.get('B2A1') ?? tags.get('B2A0'), from = tags.get('A2B1') ?? tags.get('A2B0');
    if (to === undefined || from === undefined) throw new Error('not a profile of a press');
    this.to = pipeAt(r, to);
    this.from = pipeAt(r, from);
    this.name = nameAt(r, tags.get('desc')) || 'CMYK';
    // The darkest it makes of black, with no color in it.
    this.black = lightness(Math.max(0, Math.min(50, this.lab(this.inks([0, 0, 0]))[0])));
  }
  private inks(lab: number[]): Cmyk { return this.to.pipe(intoLab([lab[0], ...lab.slice(1).map((v) => Math.max(-128, Math.min(127, v)))], this.to.lab)).map(clamp) as Cmyk; }
  /** What inks look like on the paper, as Lab relative to its white. */
  lab(c: Cmyk): number[] { return outOfLab(this.from.pipe(c), this.from.lab); }
  /** The inks of a color of the screen. */
  cmyk(r: number, g: number, b: number): Cmyk { return r >= 1 && g >= 1 && b >= 1 ? [0, 0, 0, 0] : this.inks(toLab(xyzOf(r, g, b).map((v, i) => v * (1 - this.black) + D50[i] * this.black))); }

  /** Pixels of red, green and blue as four inks, a byte each. */
  picture(rgb: Uint8Array): Uint8Array {
    if (!this.cube) {
      this.cube = new Float32Array(SIDE ** 3 * 4);
      for (let i = 0, o = 0; i < SIDE; i++) for (let j = 0; j < SIDE; j++) for (let k = 0; k < SIDE; k++, o += 4) this.cube.set(this.cmyk(i / (SIDE - 1), j / (SIDE - 1), k / (SIDE - 1)), o);
    }
    const n = rgb.length / 3, out = new Uint8Array(n * 4), { cube } = this, S1 = 4, S2 = 4 * SIDE, S3 = 4 * SIDE * SIDE, q = (SIDE - 1) / 255;
    let last = -1;
    for (let p = 0; p < n; p++) {
      const R = rgb[3 * p], G = rgb[3 * p + 1], B = rgb[3 * p + 2], o = 4 * p, key = (R << 16) | (G << 8) | B;
      if (key === last) { out[o] = out[o - 4]; out[o + 1] = out[o - 3]; out[o + 2] = out[o - 2]; out[o + 3] = out[o - 1]; continue; }
      last = key;
      const x = R * q, y = G * q, z = B * q, i = Math.min(SIDE - 2, x | 0), j = Math.min(SIDE - 2, y | 0), k = Math.min(SIDE - 2, z | 0), a = x - i, b = y - j, c = z - k, at = i * S3 + j * S2 + k * S1;
      // By four corners, in the order the three go up (tetrahedral): grays stay on the line of grays.
      const s = a >= b ? (b >= c ? [S3, S2, a, b, c] : a >= c ? [S3, S1, a, c, b] : [S1, S3, c, a, b]) : (a >= c ? [S2, S3, b, a, c] : b >= c ? [S2, S1, b, c, a] : [S1, S2, c, b, a]);
      const e = at + s[0], f = e + s[1], h = at + S1 + S2 + S3, w0 = 1 - s[2], w1 = s[2] - s[3], w2 = s[3] - s[4], w3 = s[4];
      for (let m = 0; m < 4; m++) out[o + m] = Math.round((cube[at + m] * w0 + cube[e + m] * w1 + cube[f + m] * w2 + cube[h + m] * w3) * 255);
    }
    return out;
  }
}
function nameAt(r: Reader, o: number | undefined): string {
  if (o === undefined) return '';
  const type = r.tag(o);
  if (type === 'desc') { const n = r.u32(o + 8); return String.fromCharCode(...r.b.subarray(o + 12, o + 12 + Math.max(0, Math.min(n, 200) - 1))).replace(/[^\x20-\x7e]/g, ''); }
  if (type !== 'mluc' || !r.u32(o + 8)) return '';
  const size = Math.min(r.u32(o + 20), 400), at = o + r.u32(o + 24);
  let out = '';
  for (let i = 0; i < size; i += 2) out += String.fromCharCode(r.u16(at + i));
  return out.replace(/\0/g, '');
}
