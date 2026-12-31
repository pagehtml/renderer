// Builds what is published of @pagehtml/renderer into dist/: the engine and the drawing in one file, with the renderer that goes
// into a file inside it, its types, and the notices of what is in that renderer. What it needs of others is installed with it.
import { build } from 'esbuild';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PART_END, PART_START } from '../../document/src/write';
import { buildSelfPart } from '../../render/node/self-part';
import { DEFAULT_FONT } from '../src/fonts';
import { defaultFonts, FONTS_NOTICE } from './fonts';
import { buildHarfbuzz, HARFBUZZ_NOTICE, harfbuzzBeside } from './harfbuzz';

const HERE = join(import.meta.dirname, '..'), OUT = join(HERE, 'dist');
const own = JSON.parse(readFileSync(join(HERE, 'package.json'), 'utf8')) as Record<string, unknown>;
/** What is installed with the package. What is of ours is built into it. */
const NEEDS = Object.fromEntries(Object.entries(own.dependencies as Record<string, string>).filter(([, v]) => !v.startsWith('workspace:')));

export async function buildRenderer(): Promise<{ dir: string; bytes: number; part: number }> {
  rmSync(OUT, { recursive: true, force: true }); mkdirSync(OUT);
  const part = await buildSelfPart({ fallback: [DEFAULT_FONT] });
  await build({
    bundle: true, format: 'esm', target: 'es2022', legalComments: 'none', logLevel: 'warning', absWorkingDir: HERE, minifySyntax: true, splitting: true, chunkNames: 'pages-[hash]',
    entryPoints: { index: 'src/index.ts', node: 'src/node.ts', cli: 'src/cli.ts' }, outdir: 'dist', platform: 'neutral', mainFields: ['module', 'main'], external: [...Object.keys(NEEDS), 'node:*'], define: { __PAGEHTML_PART: JSON.stringify(part.html), __PAGEHTML_FONTS: defaultFonts() }, plugins: [harfbuzzBeside],
  });
  await buildHarfbuzz(OUT);
  writeFileSync(join(OUT, 'cli.js'), `#!/usr/bin/env node\n${readFileSync(join(OUT, 'cli.js'), 'utf8')}`); chmodSync(join(OUT, 'cli.js'), 0o755);
  writeFileSync(join(OUT, 'THIRD-PARTY-NOTICES.txt'), `What is in the renderer that embed() puts into a file. The file shows the same.\n\n${part.notices}\n\n${FONTS_NOTICE}\n${HARFBUZZ_NOTICE}`);
  // For a program in any other language, which puts it before </body> as it is.
  writeFileSync(join(OUT, 'renderer-part.html'), `${PART_START}${part.html}${PART_END}\n`);
  writeFileSync(join(OUT, 'index.d.ts'), `${readFileSync(join(HERE, 'src/types.ts'), 'utf8').replace(/^\/\/ What this.*\n/, '')}
export declare const paginate: Api['paginate'];
export declare const embed: Api['embed'];
export declare const show: Api['show'];
export declare const useBrotli: Api['useBrotli'];
/** Thrown when the file has fonts, and none of them can be read. */
export declare class NoFontError extends Error {}
`);
  for (const f of ['README.md', 'LICENSE', 'NOTICE']) writeFileSync(join(OUT, f), readFileSync(join(HERE, f)));
  const { name, description, version, license } = own;
  // What is published is this folder. The package of the source stays `private`, so it cannot go out by mistake.
  writeFileSync(join(OUT, 'package.json'), `${JSON.stringify({ name, version, description, license, author: 'Yechiel Ben David', type: 'module', main: 'node.js', types: 'index.d.ts', exports: { '.': { types: './index.d.ts', node: './node.js', default: './index.js' }, './renderer-part.html': './renderer-part.html', './package.json': './package.json' }, bin: { 'pagehtml-renderer': 'cli.js' }, engines: { node: '>=20' }, dependencies: NEEDS, homepage: 'https://pagehtml.org', repository: { type: 'git', url: 'git+https://github.com/pagehtml/renderer.git' }, bugs: 'https://github.com/pagehtml/renderer/issues', keywords: ['pagehtml', 'html', 'pagination', 'typesetting', 'line-breaking', 'footnotes', 'hebrew', 'bidi', 'paged-media'], publishConfig: { access: 'public' }, sideEffects: false }, null, 2)}\n`);
  return { dir: OUT, bytes: readFileSync(join(OUT, 'index.js')).length, part: part.sizes.part };
}
if (process.argv[1] && dirname(process.argv[1]) === import.meta.dirname) { const r = await buildRenderer(); console.log(`${r.dir}; the renderer in a file: ${Math.round(r.part / 1024)} KB`); }
