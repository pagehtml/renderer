import { brotliCompressSync, deflateSync } from 'node:zlib';
// The fonts of the test suite, made here byte by byte: every letter is a square one font size wide, so that
// what a rule asks for can be worked out by hand and written as whole numbers. Ascent 0.8, descent 0.2.
// Ours alone, so whoever takes the suite may do with them what they like.

export interface Made {
  family: string;
  /** The characters it has, as ranges. */
  chars: [number, number][];
  /** The width of a letter, in thousandths of the size: tells in the result which font drew it. */
  width?: number;
  weight?: number; italic?: boolean;
  /** `fsType` of OS/2, and its version; `noOs2`: the table is missing. */
  fsType?: number; version?: number; noOs2?: boolean;
  /** A space before `a` is kerned by this. */
  kernSpace?: number;
  /** `f` and `i` are one letter as wide as one. */
  ligature?: boolean;
  /** In Hebrew, digits and full stops are half as wide. */
  hebrewDigits?: boolean;
  /** Digits half as wide, for `onum` and for `ss01`. */
  forms?: boolean;
  /** It has a table `MATH`, for equations. */
  math?: boolean;
  /** Widths of single characters. */
  widths?: Record<number, number>;
}

const u16 = (...v: number[]) => v.flatMap((x) => [(x >> 8) & 255, x & 255]);
const u32 = (...v: number[]) => v.flatMap((x) => [(x >>> 24) & 255, (x >>> 16) & 255, (x >>> 8) & 255, x & 255]);
const tag = (s: string) => [...s].map((c) => c.charCodeAt(0));
const MARKS = (cp: number) => (cp >= 0x300 && cp <= 0x36f) || (cp >= 0x591 && cp <= 0x5bd) || (cp >= 0x5bf && cp <= 0x5c7 && cp !== 0x5c0 && cp !== 0x5c3 && cp !== 0x5c6) || (cp >= 0x610 && cp <= 0x61a) || (cp >= 0x64b && cp <= 0x65f) || cp === 0xe31 || (cp >= 0xe34 && cp <= 0xe3a) || (cp >= 0xe47 && cp <= 0xe4e);
/** What draws nothing. */
const EMPTY = (cp: number) => cp === 0x20 || cp === 0xa0;

export function make(f: Made): Uint8Array {
  const cps = f.chars.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i)).sort((a, b) => a - b), W = f.width ?? 1000;
  const digits = f.hebrewDigits || f.forms ? cps.filter((cp) => (cp >= 0x30 && cp <= 0x39) || cp === 0x2e) : [];
  // Characters that look the same are one glyph, but for those a table of the font speaks of.
  const own = new Set([...digits, ...(f.ligature ? [0x66, 0x69] : []), ...(f.kernSpace ? [0x20, 0x61] : [])]);
  // Glyph 0 is what a missing character is drawn as. After the characters: the ligature, and the digits of Hebrew.
  const adv = [W], empty = [false], shared = new Map<string, number>(), glyphOf = new Map<number, number>();
  for (const cp of cps) {
    const w = MARKS(cp) ? 0 : f.widths?.[cp] ?? W, key = own.has(cp) ? `${cp}` : `${w} ${EMPTY(cp)} ${MARKS(cp)}`;
    if (!shared.has(key)) { shared.set(key, adv.push(w) - 1); empty.push(EMPTY(cp)); }
    glyphOf.set(cp, shared.get(key)!);
  }
  const lig = f.ligature ? adv.push(W) - 1 : 0; if (lig) empty.push(false);
  const heb = digits.map((cp) => { empty.push(false); return [glyphOf.get(cp)!, adv.push(W / 2) - 1] as const; });
  const n = adv.length;

  // A square from the descent to the ascent, a mark a small one above the letter before it.
  const glyf: number[] = [], loca: number[] = [0];
  adv.forEach((w, i) => {
    if (!empty[i]) {
      const mark = w === 0, x0 = mark ? -300 : 0, x1 = mark ? -200 : w, y0 = mark ? 800 : -200, y1 = mark ? 900 : 800;
      const g = [...u16(1, x0 & 65535, y0 & 65535, x1 & 65535, y1), ...u16(3, 0), 1, 1, 1, 1, ...u16(x0 & 65535, 0, (x1 - x0) & 65535, 0), ...u16(y0 & 65535, (y1 - y0) & 65535, 0, (y0 - y1) & 65535)];
      while (g.length % 4) g.push(0);
      glyf.push(...g);
    }
    loca.push(glyf.length);
  });

  const runs: [number, number][] = [];
  for (const cp of cps) if (runs.length && runs[runs.length - 1][1] === cp - 1) runs[runs.length - 1][1] = cp; else runs.push([cp, cp]);
  const seg = [...runs, [0xffff, 0xffff]], sc = seg.length, pow = 2 ** Math.floor(Math.log2(sc));
  // The glyphs of each run stand in a list after the runs: `idRangeOffset` counts from its own place.
  let listed = 0; const offsets = seg.map((r, i) => { if (r[0] === 0xffff) return 0; const o = (sc - i + listed) * 2; listed += r[1] - r[0] + 1; return o; });
  const sub = [...u16(sc * 2, pow * 2, Math.log2(pow), sc * 2 - pow * 2), ...u16(...seg.map((r) => r[1])), ...u16(0), ...u16(...seg.map((r) => r[0])), ...u16(...seg.map((r) => (r[0] === 0xffff ? 1 : 0))), ...u16(...offsets), ...u16(...cps.map((cp) => glyphOf.get(cp)!))];
  const cmap = [...u16(0, 1, 3, 1), ...u32(12), ...u16(4, sub.length + 6, 0), ...sub];

  const name = (() => {
    const all: [number, string][] = [[1, f.family], [2, 'Regular'], [3, `${f.family} 1`], [4, f.family], [6, f.family.replace(/\W/g, '')]], text: number[] = [], rec: number[] = [];
    for (const [id, s] of all) { const b = u16(...[...s].map((c) => c.charCodeAt(0))); rec.push(...u16(3, 1, 0x409, id, b.length, text.length)); text.push(...b); }
    return [...u16(0, all.length, 6 + rec.length), ...rec, ...text];
  })();
  const weight = f.weight ?? 400, fs = f.italic ? 1 : weight >= 700 ? 32 : 64, version = f.version ?? 4;
  const os2 = [...u16(version, W, weight, 5, f.fsType ?? 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0), ...Array(10).fill(0), ...u32(0, 0, 0, 0), ...tag('NONE'), ...u16(fs, cps[0], Math.min(65535, cps[cps.length - 1]), 800, -200 & 65535, 0, 800, 200),
    ...(version >= 1 ? u32(1, 0) : []), ...(version >= 2 ? u16(500, 700, 0, 32, 2) : [])];

  const tables: Record<string, number[]> = {
    cmap, glyf, loca: u32(...loca), name, 'OS/2': os2,
    head: [...u32(0x10000, 0x10000, 0, 0x5f0f3cf5), ...u16(3, 1000), ...u32(0, 0, 0, 0), ...u16(-300 & 65535, -200 & 65535, 1000, 900, (weight >= 700 ? 1 : 0) | (f.italic ? 2 : 0), 8, 2, 1, 0)],
    hhea: [...u32(0x10000), ...u16(800, -200 & 65535, 0, 1000, 0, 0, 1000, 1, 0, 0, 0, 0, 0, 0, 0, n)],
    hmtx: adv.flatMap((w) => u16(w, w ? 0 : -300 & 65535)),
    maxp: [...u32(0x10000), ...u16(n, 4, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0)],
    post: [...u32(0x30000, 0), ...u16(-100 & 65535, 50), ...u32(0, 0, 0, 0, 0)],
  };
  if (f.noOs2) delete tables['OS/2'];
  if (f.kernSpace) tables.kern = [...u16(0, 1, 0, 14 + 6, 1), ...u16(1, 6, 0, 0), ...u16(glyphOf.get(0x20)!, glyphOf.get(0x61)!, f.kernSpace & 65535)];
  const marks = [...new Set(cps.filter(MARKS).map((cp) => glyphOf.get(cp)!))];
  if (marks.length) tables.GDEF = [...u32(0x10000), ...u16(12, 0, 0, 0), ...u16(2, marks.length), ...marks.flatMap((g) => u16(g, g, 3))];
  if (f.forms) {
    const one = [...u16(1, 0, 1, 8), ...u16(2, 6 + heb.length * 2, heb.length), ...u16(...heb.map((h) => h[1])), ...u16(1, heb.length), ...u16(...heb.map((h) => h[0]))], lookups = [...u16(1, 4), ...one];
    const feats = [...u16(2), ...tag('onum'), ...u16(14), ...tag('ss01'), ...u16(20), ...u16(0, 1, 0), ...u16(0, 1, 0)], scripts = [...u16(1), ...tag('DFLT'), ...u16(8), ...u16(4, 0), ...u16(0, 0xffff, 2, 0, 1)];
    tables.GSUB = [...u32(0x10000), ...u16(10, 10 + scripts.length, 10 + scripts.length + feats.length), ...scripts, ...feats, ...lookups];
  } else if (lig || heb.length) {
    // Lookup 0: the ligature. Lookup 1: digits for digits. Latin asks for the first, Hebrew for the second.
    const L0 = lig ? [...u16(1, 8, 1, 14), ...u16(1, 1, glyphOf.get(0x66)!), ...u16(1, 4), ...u16(lig, 2, glyphOf.get(0x69)!)] : [...u16(1, 8, 0), 0, 0];
    const L1 = heb.length ? [...u16(2, 6 + heb.length * 2, heb.length), ...u16(...heb.map((h) => h[1])), ...u16(1, heb.length), ...u16(...heb.map((h) => h[0]))] : [...u16(2, 6, 0), ...u16(1, 0)];
    const look = (type: number, sub: number[]) => [...u16(type, 0, 1, 8), ...sub], l0 = look(4, L0), l1 = look(1, L1);
    const lookups = [...u16(2, 6, 6 + l0.length), ...l0, ...l1];
    const feats = [...u16(2), ...tag('liga'), ...u16(14), ...tag('ccmp'), ...u16(20), ...u16(0, 1, 0), ...u16(0, 1, 1)];
    const script = (k: number[]) => [...u16(4, 0), ...u16(0, 0xffff, k.length, ...k)], s0 = script([0]), s1 = script([1]);
    const scripts = [...u16(3), ...tag('DFLT'), ...u16(20), ...tag('hebr'), ...u16(20 + s0.length), ...tag('latn'), ...u16(20), ...s0, ...s1];
    tables.GSUB = [...u32(0x10000), ...u16(10, 10 + scripts.length, 10 + scripts.length + feats.length), ...scripts, ...feats, ...lookups];
  }

  if (f.math) tables.MATH = [...u32(0x10000), ...u16(10, 224, 232), ...u16(50, 50, 1000, 1000), ...Array.from({ length: 51 }, (_, i) => u16(i === 1 ? 250 : 100, 0)).flat(), ...u16(0), ...u16(0, 0, 0, 0), ...u16(0, 0, 0, 0, 0)];

  const names = Object.keys(tables).sort((a, b) => (a < b ? -1 : 1)), nt = names.length, p2 = 2 ** Math.floor(Math.log2(nt));
  const sum = (b: number[]) => { let s = 0; for (let i = 0; i < b.length; i += 4) s = (s + (((b[i] << 24) | ((b[i + 1] ?? 0) << 16) | ((b[i + 2] ?? 0) << 8) | (b[i + 3] ?? 0)) >>> 0)) >>> 0; return s; };
  let at = 12 + nt * 16; const dir: number[] = [], body: number[] = []; let headAt = 0;
  for (const t of names) { const b = tables[t]; dir.push(...tag(t), ...u32(sum(b), at, b.length)); if (t === 'head') headAt = at; body.push(...b); while (body.length % 4) body.push(0); at = 12 + nt * 16 + body.length; }
  const out = [...u32(0x10000), ...u16(nt, p2 * 16, Math.log2(p2), nt * 16 - p2 * 16), ...dir, ...body], adj = (0xb1b0afba - sum(out)) >>> 0;
  out.splice(headAt + 8, 4, ...u32(adj));
  return new Uint8Array(out);
}

const LATIN: [number, number][] = [[0x20, 0x7e], [0xa0, 0xa0], [0x2010, 0x2010], [0x2022, 0x2022]], HEBREW: [number, number][] = [[0x5b0, 0x5bc], [0x5d0, 0x5ea]];
/** Every font the suite uses, by the name its files ask for. */
export const FONTS = {
  Square: make({ family: 'Square', chars: [...LATIN, ...HEBREW] }),
  Half: make({ family: 'Half', chars: [...LATIN, ...HEBREW], width: 500 }),
  Heavy: make({ family: 'Heavy', chars: LATIN, width: 500, weight: 700 }),
  Letters: make({ family: 'Letters', chars: [[0x20, 0x20], [0x61, 0x7a]] }),
  Capitals: make({ family: 'Capitals', chars: [[0x41, 0x5a], [0x160, 0x160]], width: 500 }),
  Marked: make({ family: 'Marked', chars: [...LATIN, [0x301, 0x301], ...HEBREW] }),
  Kerned: make({ family: 'Kerned', chars: LATIN, kernSpace: -500 }),
  Joined: make({ family: 'Joined', chars: LATIN, ligature: true }),
  Scripts: make({ family: 'Scripts', chars: [...LATIN, ...HEBREW], hebrewDigits: true, ligature: true }),
  Thai: make({ family: 'Thai', chars: [[0x20, 0x20], [0xe01, 0xe3a], [0xe40, 0xe4e]] }),
  Maths: make({ family: 'Maths', chars: [...LATIN, [0x2212, 0x2212]], width: 500, math: true }),
  Forms: make({ family: 'Forms', chars: LATIN, forms: true }),
  Eastern: make({ family: 'Eastern', chars: [[0x3001, 0x3002], [0x4e00, 0x4e0f]] }),
  Arabic: make({ family: 'Arabic', chars: [[0x20, 0x20], [0x621, 0x63a], [0x640, 0x64a]], widths: { 0x640: 200 } }),
  Wide: make({ family: 'Wide', chars: [...LATIN, ...HEBREW, [0x5f3, 0x5f4], [0xfb21, 0xfb28]], widths: Object.fromEntries(Array.from({ length: 8 }, (_, i) => [0xfb21 + i, 2000])) }),
  Closed: make({ family: 'Closed', chars: LATIN, fsType: 2 }),
  OldOpen: make({ family: 'OldOpen', chars: LATIN, fsType: 0x000c, version: 2 }),
  Unsaid: make({ family: 'Unsaid', chars: LATIN, noOs2: true }),
  NewBoth: make({ family: 'NewBoth', chars: LATIN, fsType: 0x000c, version: 4 }),
} satisfies Record<string, Uint8Array>;
export type FontName = keyof typeof FONTS;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const tablesOf = (f: Uint8Array) => { const v = view(f); return Array.from({ length: v.getUint16(4) }, (_, i) => { const r = 12 + i * 16; return { tag: String.fromCharCode(...f.subarray(r, r + 4)), sum: v.getUint32(r + 4), data: f.subarray(v.getUint32(r + 8), v.getUint32(r + 8) + v.getUint32(r + 12)) }; }); };
/** WOFF 1. */
export function woff(f: Uint8Array): Uint8Array {
  const all = tablesOf(f).map((t) => { const z = deflateSync(t.data, { level: 9 }); return { ...t, z: z.length < t.data.length ? z : t.data }; });
  let at = 44 + all.length * 20; const dir: number[] = [], body: number[] = [];
  for (const t of all) { dir.push(...tag(t.tag), ...u32(at, t.z.length, t.data.length, t.sum)); body.push(...t.z); while (body.length % 4) body.push(0); at = 44 + all.length * 20 + body.length; }
  return new Uint8Array([...u32(0x774f4646, 0x10000, at), ...u16(all.length, 0), ...u32(f.length), ...u16(1, 0), ...u32(0, 0, 0, 0, 0), ...dir, ...body]);
}
const KNOWN = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB'];
/** WOFF 2, with the outlines as they are. */
export function woff2(f: Uint8Array): Uint8Array {
  const all = tablesOf(f), base = (n: number): number[] => { const out = [n & 127]; for (n >>>= 7; n; n >>>= 7) out.unshift((n & 127) | 128); return out; };
  const dir = all.flatMap((t) => [KNOWN.indexOf(t.tag) | (t.tag === 'glyf' || t.tag === 'loca' ? 0xc0 : 0), ...base(t.data.length)]), z = brotliCompressSync(Buffer.concat(all.map((t) => t.data)));
  const size = 48 + dir.length + z.length, pad = (4 - (size % 4)) % 4;
  return new Uint8Array([...u32(0x774f4632, 0x10000, size + pad), ...u16(all.length, 0), ...u32(f.length, z.length), ...u16(1, 0), ...u32(0, 0, 0, 0, 0), ...dir, ...z, ...Array(pad).fill(0)]);
}
/** A gray PNG this big. */
export function png(width: number, height: number): Uint8Array {
  const crc = (b: number[]) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (t: string, d: number[]) => { const b = [...tag(t), ...d]; return [...u32(d.length), ...b, ...u32(crc(b))]; }, row = [0, ...Array(Math.ceil(width / 8)).fill(0xaa)];
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...chunk('IHDR', [...u32(width, height), 1, 0, 0, 0, 0]), ...chunk('IDAT', [...deflateSync(Buffer.from(Array(height).fill(row).flat()))]), ...chunk('IEND', [])]);
}
