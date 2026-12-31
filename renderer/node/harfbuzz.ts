// The engine of the letters, HarfBuzz, as our packages have it. As its makers give it, it looks for a file beside it and has code
// for Node, and a tool that bundles for a browser stops at one or loses the other. It also awaits at the top level, which a project
// of "type": "commonjs", as `npm init -y` makes it, cannot have. Here its bytes are in the script, and it is ready at once.
import { build, type Plugin } from 'esbuild';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { deflateSync } from 'node:zlib';

/** The package has it as a file beside its own, in Node as in a browser. */
export const harfbuzzBeside: Plugin = { name: 'harfbuzz-beside', setup(b) { b.onResolve({ filter: /^harfbuzzjs$/ }, () => ({ path: './harfbuzz.js', external: true })); } };

const AT = dirname(createRequire(import.meta.url).resolve('harfbuzzjs/dist/harfbuzz.wasm'));
/** Every one of these has to be found: a new version that is written otherwise stops the build. */
const changed = (text: string, changes: [from: string, to: string][]) => changes.reduce((t, [from, to]) => { if (!t.includes(from)) throw new Error(`harfbuzzjs: ${from} is not in it any more`); return t.replaceAll(from, () => to); }, text);
const forBrowser: Plugin = { name: 'harfbuzz-for-browser', setup(b) {
  b.onLoad({ filter: /harfbuzzjs[\\/]dist[\\/]harfbuzz\.js$/ }, ({ path }) => ({ loader: 'js', contents: changed(readFileSync(path, 'utf8'), [
    ['if(ENVIRONMENT_IS_NODE)', 'if(false)'],
    ['await import("module")', '{}'],
    ['new URL("harfbuzz.wasm",import.meta.url).href', '"harfbuzz.wasm"'],
    ['_scriptName=import.meta.url', '_scriptName=""'],
    ['async function createHarfBuzz(', 'function createHarfBuzz('],
    ['async function createWasm(', 'function createWasm('],
    ['await createWasm()', 'createWasm()'],
    ['await instantiateAsync(wasmBinary,wasmBinaryFile,info)', '{instance:new WebAssembly.Instance(new WebAssembly.Module(wasmBinary),info)}'],
  ]) }));
  b.onLoad({ filter: /harfbuzzjs[\\/]dist[\\/]index\.mjs$/ }, ({ path }) => ({ loader: 'js', contents: `import { unzlibSync } from 'fflate';\n${changed(readFileSync(path, 'utf8'), [['init(await createHarfBuzz());', `init(createHarfBuzz({ wasmBinary: unzlibSync(Uint8Array.from(atob(${JSON.stringify(deflateSync(readFileSync(join(AT, 'harfbuzz.wasm')), { level: 9 }).toString('base64'))}), (c) => c.charCodeAt(0))) }));`]])}` }));
} };

/** Writes harfbuzz.js into `out`. */
export async function buildHarfbuzz(out: string): Promise<void> {
  await build({ entryPoints: [join(AT, 'index.mjs')], outfile: join(out, 'harfbuzz.js'), bundle: true, format: 'esm', target: 'es2022', platform: 'neutral', minifySyntax: true, legalComments: 'none', logLevel: 'warning', external: ['fflate'], plugins: [forBrowser] });
}
const root = join(AT, '..');
export const HARFBUZZ_NOTICE = `HarfBuzz, and harfbuzzjs, in harfbuzz.js (which was changed: its bytes are in the script, and its code for Node is out):\n\n${readFileSync(join(root, readdirSync(root).find((f) => /^licen[cs]e/i.test(f))!), 'utf8').trim()}\n\n${readFileSync(join(import.meta.dirname, '../../render/notices/harfbuzz.txt'), 'utf8').trim()}\n`;
