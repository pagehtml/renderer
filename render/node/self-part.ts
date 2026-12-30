// The renderer part of a saved file, built in Node: the renderer and
// the engine bundled into one script (esbuild), HarfBuzz's wasm after it, both compressed
// (deflate-raw) and in base64 inside the file, and a small loader that unpacks them with
// the browser's own DecompressionStream. Nothing is fetched: the file works from the disk.
//
// The part, inside the element the writer adds:
//   <script type="application/x-pagehtml-config">{"fallback":[…]}</script>
//   <script type="application/x-pagehtml-renderer">BASE64</script>
//   <script>LOADER</script>
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { constants, deflateRawSync } from 'node:zlib';
import { build, type Plugin } from 'esbuild';
import { CONFIG_TYPE, RENDERER_TYPE, toBase64 } from '../../document/src/write';
import { type SelfConfig } from '../src/self';

const here = dirname(new URL(import.meta.url).pathname);

// harfbuzzjs starts its wasm with a top-level await and finds the file by URL. In the
// file there is no URL and no module: give it the bytes, and a promise to wait on.
const harfbuzzFromBytes: Plugin = {
  name: 'harfbuzz-from-bytes',
  setup(b) {
    b.onLoad({ filter: /harfbuzzjs[\\/]dist[\\/]index\.mjs$/ }, (args) => {
      const src = readFileSync(args.path, 'utf8');
      const patched = src.replace('init(await createHarfBuzz());', 'globalThis.__ppHbReady = createHarfBuzz({ wasmBinary: globalThis.__ppWasm }).then(init);');
      if (patched === src) throw new Error('harfbuzzjs: the start line moved');
      return { contents: patched, loader: 'js' };
    });
  },
};

// parse5 stays out of the file: the browser parses (src/parse5-dom.ts).
const browserParser: Plugin = {
  name: 'browser-parser',
  setup(b) { b.onResolve({ filter: /^parse5$/ }, () => ({ path: join(here, '../src/parse5-dom.ts') })); },
};

// Nor does the reader of WOFF2: it needs a Brotli decoder, and the file's renderer has none.
// The writer adds a WOFF copy of such a font, and the renderer reads that one.
const noWoff2: Plugin = {
  name: 'no-woff2',
  setup(b) {
    b.onLoad({ filter: /[\\/]layout[\\/]src[\\/]woff2\.ts$/ }, () => ({ contents: `const none = () => { throw new Error('no WOFF2 here'); };\nexport const woff2ToSfnt = none, setBrotliDecoder = none, hasBrotliDecoder = () => false;`, loader: 'js' }));
  },
};

// Nor do the texts of the app's interface: the file's own window has its few in reader.ts.
const noAppWords: Plugin = {
  name: 'no-app-words',
  setup(b) { b.onLoad({ filter: /[\\/]document[\\/]src[\\/]words[\\/]\w+(-\w+)?\.json$/ }, () => ({ contents: '{}', loader: 'json' })); },
};

// Unpack: [u32 length of the script][script][wasm]. Runs as a classic inline script.
const LOADER = `(async()=>{const s=document.querySelector('script[type="${RENDERER_TYPE}"]');if(!s||typeof DecompressionStream!=='function')return;const b=Uint8Array.from(atob(s.textContent.trim()),c=>c.charCodeAt(0));const d=new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());const n=new DataView(d.buffer).getUint32(0,true);globalThis.__ppWasm=d.slice(4+n);const e=document.createElement('script');e.textContent=new TextDecoder().decode(d.subarray(4,4+n));document.head.appendChild(e)})();`;

/**
 * What the renderer is made of, with its licences: shown in the file itself, "about and licences". Read from the packages
 * that are in this very script, so a renderer put in place of another brings its own. Words many of them share are told once.
 */
function noticesOf(inputs: string[]): string {
  const said = new Map<string, string[]>(), tidy = (t: string) => t.replace(/\r/g, '').replace(/[ \t]+$/gm, '').trim();
  const add = (name: string, text: string) => {
    // One paragraph as one line: the same licence is wrapped otherwise in each package.
    const ps = tidy(text).split(/\n{2,}/).map((x) => (/^Copyright/i.test(x) ? x : x.replace(/\s*\n\s*/g, ' '))), own = ps.filter((x) => /^(Copyright|The MIT License|MIT License)/i.test(x) && x.length < 1500), rest = ps.filter((x) => !own.includes(x)).join('\n\n');
    said.set(rest, [...(said.get(rest) ?? []), `${name}\n${own.filter((x) => /^Copyright/i.test(x)).join('\n') || own.join('\n')}`]);
  };
  const roots = new Set(inputs.filter((f) => f.includes('node_modules')).map((f) => f.replace(/^(.*node_modules\/(?:@[^/]+\/[^/]+|[^/]+))\/.*$/, '$1')));
  for (const f of [...roots].sort((a, b) => (a.replace(/.*node_modules\//, '') < b.replace(/.*node_modules\//, '') ? -1 : 1))) {
    const p = JSON.parse(readFileSync(join(f, 'package.json'), 'utf8')) as { name: string; version: string }, file = readdirSync(f).find((x) => /^licen[cs]e/i.test(x));
    if (!file) throw new Error(`${p.name}: no licence to put in the renderer`);
    add(`${p.name} ${p.version}`, readFileSync(join(f, file), 'utf8'));
  }
  add('HarfBuzz', readFileSync(join(here, '../notices/harfbuzz.txt'), 'utf8'));
  const head = readFileSync(join(here, '../../layout/src/hyphen-en.ts'), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ {0,2}/, ''));
  const at = head.findIndex((l) => /text: >/.test(l)), mit = head.slice(at + 1).join('\n').replace(/^ +/gm, ''), who = head.find((l) => l.startsWith('copyright:'))!.replace('copyright: ', '');
  add('Hyphenation patterns for British English (hyph-utf8)', `${who}\n\n${mit}`);
  return [...said].map(([text, names]) => `${names.join('\n\n')}\n\n${text}`).join('\n\n---\n\n');
}
/**
 * One raw deflate stream, made a piece at a time: each piece with the `memLevel` (how long its blocks are, each with codes of
 * its own) that is the shortest for it, and with what is before it to point back to. 4KB less in a file than one for all.
 */
function squeeze(data: Uint8Array): Uint8Array {
  const PIECE = 65536, WINDOW = 32768, out: Uint8Array[] = [];
  for (let at = 0; at < data.length; at += PIECE) {
    const piece = data.subarray(at, at + PIECE), dictionary = at ? data.subarray(at - WINDOW, at) : undefined, finishFlush = at + PIECE < data.length ? constants.Z_SYNC_FLUSH : constants.Z_FINISH;
    out.push([5, 6, 7, 8, 9].map((memLevel) => deflateRawSync(piece, { level: 9, memLevel, dictionary, finishFlush })).reduce((a, b) => (b.length < a.length ? b : a)));
  }
  return new Uint8Array(Buffer.concat(out));
}
const NOTICES = '@@notices@@';
/** Of the renderer itself: its credit, and the licence it is under, which goes with every copy. */
const OWN = ['NOTICE', 'LICENSE'].map((f) => readFileSync(join(here, '../notices', f), 'utf8').trim()).join('\n\n');

export interface SelfPart {
  html: string;
  /** What the window "about and licences" of the file says: the notices of all that is in the renderer. */
  notices: string;
  /** Sizes in bytes: the script and the wasm before and after compression, and the part as written. */
  sizes: { script: number; wasm: number; compressed: number; part: number };
  /** Bytes of the minified script by package. */
  byPackage: Record<string, number>;
}

/** Build the part once; every save puts the same string in its file. */
export async function buildSelfPart(config: SelfConfig): Promise<SelfPart> {
  const out = await build({
    entryPoints: [join(here, '../src/self-entry.ts')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['chrome103', 'firefox113', 'safari16.4'],
    minify: true,
    write: false,
    metafile: true,
    legalComments: 'none',
    // Emscripten's code for Node is never reached in a browser.
    external: ['module', 'fs', 'path', 'url', 'node:*'],
    define: { 'import.meta.url': '"file:///"', __PP_NOTICES: JSON.stringify(NOTICES) },
    plugins: [harfbuzzFromBytes, browserParser, noWoff2, noAppWords],
    logLevel: 'silent',
  });
  const notices = `${OWN}\n\n---\n\n${noticesOf(Object.keys(out.metafile!.inputs))}`, script = new TextEncoder().encode(out.outputFiles[0].text.replace(`"${NOTICES}"`, () => JSON.stringify(notices)));
  const wasm = readFileSync(createRequire(import.meta.url).resolve('harfbuzzjs/dist/harfbuzz.wasm'));
  const packed = new Uint8Array(4 + script.length + wasm.length);
  new DataView(packed.buffer).setUint32(0, script.length, true);
  packed.set(script, 4);
  packed.set(wasm, 4 + script.length);
  const compressed = squeeze(packed);
  const html = `<script type="${CONFIG_TYPE}">${JSON.stringify(config)}</script><script type="${RENDERER_TYPE}">${toBase64(compressed)}</script><script>${LOADER}</script>`;
  const byPackage: Record<string, number> = {};
  for (const [f, v] of Object.entries(Object.values(out.metafile!.outputs)[0].inputs)) {
    const k = f.includes('node_modules') ? f.replace(/.*node_modules\/(@[^/]+\/[^/]+|[^/]+)\/.*/, '$1') : f.replace(/^(\.\.\/)+/, '').split('/').slice(0, 2).join('/');
    byPackage[k] = (byPackage[k] ?? 0) + v.bytesInOutput;
  }
  return { byPackage, html, notices, sizes: { script: script.length, wasm: wasm.length, compressed: compressed.length, part: new TextEncoder().encode(html).length } };
}
