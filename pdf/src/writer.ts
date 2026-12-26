// A PDF file at the level of objects (ISO 32000-1, §7): numbered objects, streams
// compressed with Flate, a cross-reference table and a trailer. Everything the file holds
// comes from its input: no date, no random ID, and numbers written with toFixed, whose
// output the language fixes. So the same input gives the same bytes in every engine.
import { zlibSync } from 'fflate';

/** A name (`/Type`), to tell it apart from a string. */
export class Name { constructor(readonly name: string) {} }
/** A reference to an object by its number. */
export class Ref { constructor(readonly num: number) {} }
/** A string, written as UTF-16BE with a byte-order mark when it is not plain ASCII. */
export class Str { constructor(readonly text: string) {} }
/** Bytes written as is, inside a stream or as a hex string. */
export class Hex { constructor(readonly bytes: Uint8Array) {} }
/** Text written into the file exactly as given (an operator list, a hand-made value). */
export class Raw { constructor(readonly text: string) {} }

export type Value = number | boolean | null | Name | Ref | Str | Hex | Raw | Value[] | { [key: string]: Value | undefined };

export const name = (n: string) => new Name(n);

/** A number with at most `digits` decimals, without trailing zeros: 12, 12.5, -0.25. */
export function num(n: number, digits = 4): string {
  if (!Number.isFinite(n)) throw new Error(`not a finite number: ${n}`);
  // A long document writes millions of these.
  if (Number.isInteger(n)) return n === 0 ? '0' : n.toFixed(0);
  const s = n.toFixed(digits);
  if (!digits) return s === '-0' ? '0' : s;
  let z = s.length;
  while (s.charCodeAt(z - 1) === 48) z--;
  if (s.charCodeAt(z - 1) === 46) z--;
  const out = s.slice(0, z);
  return out === '-0' ? '0' : out;
}

const NAME_SAFE = /^[A-Za-z0-9_.+-]$/;
function writeName(n: string): string {
  let out = '/';
  for (const ch of n) out += NAME_SAFE.test(ch) ? ch : [...new TextEncoder().encode(ch)].map((b) => '#' + b.toString(16).padStart(2, '0')).join('');
  return out;
}

function writeString(text: string): string {
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(text)) return '(' + text.replace(/[\\()]/g, (c) => '\\' + c) + ')';
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return '<' + hex + '>';
}

export function serialize(v: Value): string {
  if (v === null) return 'null';
  if (typeof v === 'number') return num(v);
  if (typeof v === 'boolean') return String(v);
  if (v instanceof Name) return writeName(v.name);
  if (v instanceof Ref) return `${v.num} 0 R`;
  if (v instanceof Str) return writeString(v.text);
  if (v instanceof Hex) return '<' + [...v.bytes].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase() + '>';
  if (v instanceof Raw) return v.text;
  if (Array.isArray(v)) return '[' + v.map(serialize).join(' ') + ']';
  const parts: string[] = [];
  for (const k of Object.keys(v)) { const x = v[k]; if (x !== undefined) parts.push(writeName(k) + ' ' + serialize(x)); }
  return '<<' + parts.join(' ') + '>>';
}

const latin1 = (s: string) => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff; return b; };

export class PdfWriter {
  private objects: (Uint8Array | null)[] = [];

  /** Reserve an object number, to refer to an object before it is written. */
  alloc(): Ref { this.objects.push(null); return new Ref(this.objects.length); }

  /** Write an object; with `ref`, one reserved before. */
  add(v: Value, ref = this.alloc()): Ref {
    this.objects[ref.num - 1] = latin1(serialize(v));
    return ref;
  }

  /** A stream with its dictionary. Compressed unless `raw`, and then its length counts the compressed bytes. */
  stream(dict: { [key: string]: Value | undefined }, data: Uint8Array | string, ref = this.alloc(), raw = false): Ref {
    const bytes = typeof data === 'string' ? latin1(data) : data;
    // Level 6, fflate's default: the same bytes for the same input, in every engine.
    const body = raw ? bytes : zlibSync(bytes, { level: 6 });
    const head = latin1(serialize({ ...dict, Length: body.length, Filter: raw ? dict.Filter : name('FlateDecode') }) + '\nstream\n');
    const tail = latin1('\nendstream');
    const out = new Uint8Array(head.length + body.length + tail.length);
    out.set(head, 0); out.set(body, head.length); out.set(tail, head.length + body.length);
    this.objects[ref.num - 1] = out;
    return ref;
  }

  /** The file: header, objects, cross-reference table, trailer. */
  finish(root: Ref, info?: Ref, version = '1.7'): Uint8Array {
    const chunks: Uint8Array[] = [];
    let at = 0;
    const push = (b: Uint8Array) => { chunks.push(b); at += b.length; };
    // The second line's bytes above 127 mark the file as binary (§7.5.2).
    push(latin1(`%PDF-${version}\n%\xe2\xe3\xcf\xd3\n`));
    const offsets: number[] = [];
    this.objects.forEach((o, i) => {
      if (!o) throw new Error(`object ${i + 1} reserved and never written`);
      offsets.push(at);
      push(latin1(`${i + 1} 0 obj\n`)); push(o); push(latin1('\nendobj\n'));
    });
    const xref = at;
    let table = `xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`;
    for (const off of offsets) table += String(off).padStart(10, '0') + ' 00000 n \n';
    // The ID is a hash of the objects, so it changes with the content and only with it.
    const id = new Hex(digest(chunks));
    table += 'trailer\n' + serialize({ Size: this.objects.length + 1, Root: root, Info: info, ID: [id, id] }) + `\nstartxref\n${xref}\n%%EOF\n`;
    push(latin1(table));
    const out = new Uint8Array(at);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }
}

/** An identifier made of a text, as a UUID is written. */
export const digestOf = (text: string) => [...digest([new TextEncoder().encode(text)])].map((b, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + b.toString(16).padStart(2, '0')).join('');

/** A 128-bit FNV-1a style hash, as four 32-bit lanes: an identifier, not a security measure. */
function digest(chunks: Uint8Array[]): Uint8Array {
  const h = new Uint32Array([0x811c9dc5, 0x01000193, 0xdeadbeef, 0x9e3779b9]);
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      for (let k = 0; k < 4; k++) h[k] = Math.imul(h[k] ^ (c[i] + k), 0x01000193 + 2 * k);
    }
  }
  const out = new Uint8Array(16);
  for (let k = 0; k < 4; k++) { out[k * 4] = h[k] >>> 24; out[k * 4 + 1] = (h[k] >>> 16) & 255; out[k * 4 + 2] = (h[k] >>> 8) & 255; out[k * 4 + 3] = h[k] & 255; }
  return out;
}
