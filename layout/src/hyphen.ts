// Places in a word where a line may end with a hyphen (`hyphens: auto`):
// Liang's method, with the patterns of English. No other language has any here.
import { LETTERS, PLACES, WORDS } from './hyphen-en';

/** Letters a break leaves before it and after it, and the shortest word that has one: as browsers have them. */
const BEFORE = 2, AFTER = 3, SHORTEST = 6;
let patterns: Map<string, number[]> | undefined, words: Map<string, number[]> | undefined, longest = 0;
const memo = new Map<string, number[]>();

function read() {
  patterns = new Map();
  const places = PLACES.split(' ');
  let letters = '', n = 0;
  for (const [, shared, rest] of LETTERS.matchAll(/([A-Z])([^A-Z]*)/g)) {
    letters = letters.slice(0, shared.charCodeAt(0) - 65) + rest;
    const at: number[] = new Array(letters.length + 1).fill(0);
    [...places[n++]].forEach((c, k) => { at[k] = +c; });
    patterns.set(letters, at);
    longest = Math.max(longest, letters.length);
  }
  words = new Map(WORDS.split(' ').map((w) => { const at: number[] = []; let k = 0; for (const c of w) if (c === '-') at.push(k); else k++; return [w.replace(/-/g, ''), at]; }));
}

/** Offsets in a word of letters a-z. */
export function hyphenate(word: string): number[] {
  if (word.length < SHORTEST) return [];
  const w = word.toLowerCase(), hit = memo.get(w);
  if (hit) return hit;
  if (!patterns) read();
  let out = words!.get(w);
  if (!out) {
    const t = `.${w}.`, at: number[] = new Array(t.length + 1).fill(0);
    for (let i = 0; i < t.length; i++) for (let n = 1; n <= longest && i + n <= t.length; n++) {
      const p = patterns!.get(t.slice(i, i + n));
      if (p) p.forEach((v, k) => { if (v > at[i + k]) at[i + k] = v; });
    }
    out = [];
    for (let k = BEFORE; k <= w.length - AFTER; k++) if (at[k + 1] % 2) out.push(k);
  }
  if (memo.size > 20000) memo.clear();
  memo.set(w, out);
  return out;
}

/** Every place in text[a, b), in words that stand by themselves: not of an address, nor beside a digit or a hyphen of their own. */
export function* hyphenPlaces(text: string, a: number, b: number): Generator<number> {
  for (const m of text.slice(a, b).matchAll(/(?<![\p{L}\p{M}\p{N}@/\\_\-\u2010\u2011\u00ad.])[A-Za-z]+(?![\p{L}\p{M}\p{N}@/\\_\-\u2010\u2011\u00ad]|\.[\p{L}\p{N}]|['\u2019]\p{L}{2})/gu)) for (const k of hyphenate(m[0])) yield a + m.index! + k;
}
