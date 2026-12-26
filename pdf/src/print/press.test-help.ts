// A color profile of a press that is not one: its inks are what is missing of the light, and its black is
// 5% of the light. Written here, so that nobody's profile is in the repository.
import { labOf } from './icc';

const tag = (s: string) => [...s].map((c) => c.charCodeAt(0));
const u16 = (v: number) => [(v >> 8) & 255, v & 255], u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const all = (v: number) => u16(Math.max(0, Math.min(65535, Math.round(v * 65535))));

/** Light to sRGB, from Lab of D50. */
function screen([L, a, b]: number[]): number[] {
  const f = (L + 16) / 116, up = (t: number) => (t > 6 / 29 ? t ** 3 : (t - 4 / 29) * 3 * (6 / 29) ** 2), [x, y, z] = [up(f + a / 500) * 0.9642, up(f), up(f - b / 200) * 0.8249];
  return [3.1338561 * x - 1.6168667 * y - 0.4906146 * z, -0.9787684 * x + 1.9161415 * y + 0.033454 * z, 0.0719453 * x - 0.2289914 * y + 1.4052427 * z].map((v) => { const c = Math.max(0, Math.min(1, v)); return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055; });
}
const oldLab = ([L, a, b]: number[]) => [L * 652.8 / 65535, (a + 128) * 256 / 65535, (b + 128) * 256 / 65535].flatMap(all);
const table = (ins: number, outs: number, side: number, values: number[]) => [...tag('mft2'), 0, 0, 0, 0, ins, outs, side, 0, ...[1, 0, 0, 0, 1, 0, 0, 0, 1].flatMap((v) => u32(v * 65536)), ...u16(2), ...u16(2), ...Array.from({ length: ins }, () => [0, 0, 255, 255]).flat(), ...values, ...Array.from({ length: outs }, () => [0, 0, 255, 255]).flat()];

export function testProfile(space = 'CMYK'): Uint8Array {
  const N = 17, to: number[] = [], from: number[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
    const lab = [i / (N - 1) * 65535 / 652.8, j / (N - 1) * 65535 / 256 - 128, k / (N - 1) * 65535 / 256 - 128], [r, g, b] = screen(lab), K = 1 - Math.max(r, g, b);
    to.push(...[1 - r - K, 1 - g - K, 1 - b - K, K].flatMap(all));
  }
  const M = 5, at = (i: number) => i / (M - 1);
  for (let c = 0; c < M; c++) for (let m = 0; m < M; m++) for (let y = 0; y < M; y++) for (let k = 0; k < M; k++) { const lit = [at(c), at(m), at(y)].map((v) => Math.max(0.25, 1 - v - at(k))); from.push(...oldLab(labOf(lit[0], lit[1], lit[2]))); }
  const name = 'Test press', desc = [...tag('desc'), 0, 0, 0, 0, ...u32(name.length + 1), ...tag(name), 0], parts: [string, number[]][] = [['desc', desc], ['A2B1', table(4, 3, M, from)], ['B2A1', table(3, 4, N, to)]];
  const head = new Array<number>(128).fill(0), put = (o: number, b: number[]) => b.forEach((v, i) => { head[o + i] = v; });
  put(8, [2, 0x40, 0, 0]); put(12, tag('prtr')); put(16, tag(space)); put(20, tag('Lab ')); put(36, tag('acsp'));
  let o = 132 + 12 * parts.length;
  const list: number[] = [], body: number[] = [];
  for (const [t, b] of parts) { while (b.length % 4) b.push(0); list.push(...tag(t), ...u32(o), ...u32(b.length)); body.push(...b); o += b.length; }
  put(0, u32(o));
  return new Uint8Array([...head, ...u32(parts.length), ...list, ...body]);
}
