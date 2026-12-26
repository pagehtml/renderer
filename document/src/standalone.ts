// What a file can do on its own, in a browser with no app and no network: read from the file
// as it is written, without running anything in it. Separate answers: is the content good, does it carry its fonts, can it show pages, and
// has it the pages or will it lay them out when it is opened.
import { parse } from 'parse5';
import { inspect, type CheckOptions } from './check';
import { PROFILE_VERSION } from './html';
import { structureOf } from './structure';

export interface Standalone {
  /** What the format's check says of the content, but for the fonts, a newer edition and the part. Empty: a good file. */
  content: Map<string, number>;
  /** Every character that is drawn is in a font of the file: its lines are the same wherever it is opened. */
  sealed: boolean;
  /** What is drawn in a font the file does not carry: the lines may break elsewhere. */
  fonts: Map<string, number>;
  /** The edition the file says, when it is newer than this reader's: some of it may be unknown here. */
  newer?: number;
  /** What is wrong with the renderer's part. Empty: it is as the format has it, or there is none. */
  part: Map<string, number>;
  /** The renderer, by the format. `none`: readable text without pages. `broken`: a piece of it is missing or twice, or its edges are not sure. */
  renderer: 'whole' | 'broken' | 'none';
  /** The pages are likely to be shown all the same: its loader and its bytes are there. Whether they are is known only by opening it. */
  opens: boolean;
  /** The saved pages are there. Without them, or when the layout turns them down, the file lays itself out when it is opened: slower, and not a fault. */
  checkpoints: boolean;
}

export function standalone(html: string, o: CheckOptions = {}): Standalone {
  const tree = parse(html, { sourceCodeLocationInfo: true }), s = structureOf(tree), content = new Map<string, number>(), fonts = new Map<string, number>(), part = new Map<string, number>();
  // Where the part starts: what parsing repairs from there on is of the part, as in a file cut in the middle of it.
  const edge = Math.min(...s.nodes.map((n) => n.sourceCodeLocation?.startOffset ?? Infinity)), said = new Map<string, number>(), add = (k: string, n: number) => said.set(k, (said.get(k) ?? 0) + n);
  for (const f of inspect(html, { ...o, sealed: true }).findings) if (f.what.startsWith('HTML: ') && f.offset >= edge) add(`part: ${f.what}`, f.count); else if (f.level === 'error' || f.what.startsWith('part: ')) add(f.what, f.count);
  for (const [k, n] of said) {
    if (/^(edition|profile) \d+ \(/.test(k)) continue;
    if (k.startsWith('part: ')) part.set(k.slice(6), n);
    else (/^(font .* may not be embedded|text in .*, with no font of its chain in the file|characters no font of their chain covers)$/.test(k) ? fonts : content).set(k, n);
  }
  const { config, renderer, loader, checkpoints } = s.pieces, some = !!(config || renderer || loader);
  // Saved pages that are spoiled do not keep a whole renderer from laying the file out again.
  const faults = s.partFaults.filter((f) => f !== 'the checkpoints of the part are not Base64' && !/of the checkpoints in one part$/.test(f));
  return {
    content, sealed: !fonts.size, fonts, part, ...(s.edition !== undefined && s.edition > PROFILE_VERSION ? { newer: s.edition } : {}),
    renderer: config && renderer && loader && !faults.length ? 'whole' : some || faults.length ? 'broken' : 'none',
    opens: !!renderer && !!loader,
    checkpoints: !!checkpoints,
  };
}
