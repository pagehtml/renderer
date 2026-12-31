// Holds the engine and the built @pagehtml/renderer against the tests of the standard that ask for pages, and runs the examples of its README.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Api } from '../renderer/src/types';
import { rulesIn, unlike, type Json } from './compare';
import { pagesOf } from './describe';

/** `dir`: the built package. `SUITE`: the tests of the standard, a folder for each module. `modules`: where what the package needs is installed. */
export async function runPages(dir: string, SUITE: string, modules: string): Promise<{ bad: string[]; ran: string }> {
  const bad: string[] = [], tmp = mkdtempSync(join(tmpdir(), 'pagehtml-renderer-')), at = join(tmp, 'node_modules/@pagehtml/renderer');
  // As it is installed: beside what it needs, and with none of the source near it.
  cpSync(dir, at, { recursive: true });
  for (const d of Object.keys((JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: object }).dependencies)) copyWithNeeds(modules, d, join(tmp, 'node_modules'));
  const api = (await import(pathToFileURL(join(at, 'node.js')).href)) as Api;
  let engine = 0, built = 0;
  for (const rule of rulesIn(SUITE)) {
    const file = (f: string) => readFileSync(join(SUITE, rule, f), 'utf8');
    for (const [i, t] of (JSON.parse(file('test.json')).tests as Record<string, any>[]).entries()) {
      if (t.kind !== 'pages') continue;
      const html = file(t.file), rights = (t.rightIsOneOf ?? [t.right]) as { pages?: { lines?: { text?: string; x?: number; y?: number; note?: boolean }[] }[] }[], name = `${rule} ${i + 1}`;
      engine++; const got = pagesOf(html), not = rights.map((r) => unlike(r as Json, got)).sort((a, b) => a.length - b.length)[0]; if (not.length) bad.push(`${name}: ${not.slice(0, 4).join('; ')}`);
      // The package says less of a page. What it says is held too, where the file has a font.
      if (!html.includes('@font-face') || !rights.some((r) => r.pages?.some((p) => p.lines))) continue;
      built++;
      const said = api.paginate(html), short = rights.map((r) => ({ pages: r.pages!.map((p) => (p.lines ? { lines: p.lines.map(({ text, x, y, note }) => ({ ...(text !== undefined ? { text } : {}), ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ...(note !== undefined ? { note } : {}) })) } : {})) }));
      const less = short.map((r) => unlike(r as Json, said)).sort((a, b) => a.length - b.length)[0]; if (less.length) bad.push(`${name}, the package: ${less.slice(0, 4).join('; ')}`);
      const with1 = api.embed(html); if (api.embed(with1) !== with1) bad.push(`${name}: a renderer put in twice gives another file`);
    }
  }
  const examples = [...readFileSync(join(dir, 'README.md'), 'utf8').matchAll(/```js example\n([^]*?)```/g)].map((m) => m[1]);
  for (const f of ['book.html', 'book.page.html']) writeFileSync(join(tmp, f), readFileSync(join(SUITE, 'core/note-place/file.html')));
  examples.forEach((code, i) => { const f = join(tmp, `${i}.mjs`); writeFileSync(f, code); try { execFileSync('node', [f], { cwd: tmp, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { bad.push(`example ${i + 1}: ${(e as { stderr?: string }).stderr?.slice(0, 600)}`); } });
  try { const said = execFileSync('node', [join(at, 'cli.js'), 'book.page.html', 'out.page.html'], { cwd: tmp, encoding: 'utf8' }); if (!/: 1 page\n$/.test(said) || !readFileSync(join(tmp, 'out.page.html'), 'utf8').includes('data-pagehtml-renderer')) bad.push(`the command says: ${said}`); } catch (e) { bad.push(`the command: ${(e as { stderr?: string }).stderr?.slice(0, 600)}`); }
  rmSync(tmp, { recursive: true, force: true });
  return { bad, ran: `${engine} tests of pages by the engine, ${built} of them by the package; ${examples.length} examples and the command` };
}
/** A package and all it needs, from where they are installed: beside each other, or as pnpm puts them. */
export function copyWithNeeds(modules: string, name: string, to: string) {
  const from = join(modules, name), there = join(to, name);
  mkdirSync(join(there, '..'), { recursive: true }); cpSync(from, there, { recursive: true, dereference: true, filter: (f) => !f.slice(from.length).includes('node_modules') });
  const real = realpathSync(from), beside = join(real, ...name.split('/').map(() => '..'));
  for (const d of Object.keys((JSON.parse(readFileSync(join(real, 'package.json'), 'utf8')) as { dependencies?: object }).dependencies ?? {})) copyWithNeeds(existsSync(join(real, 'node_modules', d)) ? join(real, 'node_modules') : beside, d, to);
}
