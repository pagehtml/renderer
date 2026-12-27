// Holds the built @pagehtml/pdf against the tests of the standard that ask for pages: as many pages as the engine makes, in a
// PDF that is whole and is the same each time. Runs the examples of its README, and its command.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { testProfile } from '../pdf/src/print/press.test-help';
import type { Api } from '../topdf/src/types';
import { rulesIn } from './compare';
import { pagesOf } from './describe';
import { copyWithNeeds } from './pages';

/** How many pages a PDF says it has; -1: it is cut, or is no PDF. */
export const countOf = (pdf: Uint8Array) => { const t = Buffer.from(pdf).toString('latin1'); return t.startsWith('%PDF-1.') && t.trimEnd().endsWith('%%EOF') ? Number(/\/Type \/Pages\b[^>]*?\/Count (\d+)/.exec(t)?.[1] ?? -1) : -1; };

/** `dir`: the built package. `SUITE`: the tests of the standard, a folder for each module. `modules`: where what the package needs is installed. */
export async function runPdf(dir: string, SUITE: string, modules: string): Promise<{ bad: string[]; ran: string }> {
  const bad: string[] = [], tmp = mkdtempSync(join(tmpdir(), 'pagehtml-pdf-')), at = join(tmp, 'node_modules/@pagehtml/pdf');
  cpSync(dir, at, { recursive: true });
  for (const d of Object.keys((JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { dependencies: object }).dependencies)) copyWithNeeds(modules, d, join(tmp, 'node_modules'));
  const profile = testProfile(), { toPdf } = (await import(pathToFileURL(join(at, 'node.js')).href)) as Api;
  let ran = 0, printed = 0;
  for (const rule of rulesIn(SUITE)) for (const [i, t] of (JSON.parse(readFileSync(join(SUITE, rule, 'test.json'), 'utf8')).tests as { kind: string; file: string }[]).entries()) {
    if (t.kind !== 'pages') continue;
    const html = readFileSync(join(SUITE, rule, t.file), 'utf8');
    if (!html.includes('@font-face')) continue;
    ran++;
    const want = (pagesOf(html) as { pages: unknown[] }).pages.length, a = await toPdf(html), b = await toPdf(html);
    if (a.pages !== want || countOf(a.bytes) !== want) bad.push(`${rule} ${i + 1}: ${countOf(a.bytes)} pages in the PDF, ${a.pages} said, and the engine makes ${want}`);
    if (Buffer.compare(a.bytes, b.bytes)) bad.push(`${rule} ${i + 1}: made twice, it is not the same`);
    // For a printing house: the same pages, larger by what is around them, and nothing in the colors of a screen.
    const p = await toPdf(html, { print: { profile, x4: { date: '2026-12-27T00:00:00Z' } } }), raw = Buffer.from(p.bytes).toString('latin1'); printed++;
    if (p.pages !== want || countOf(p.bytes) !== want) bad.push(`${rule} ${i + 1}, for print: ${countOf(p.bytes)} pages, and the engine makes ${want}`);
    if ((raw.match(/\/TrimBox /g) ?? []).length !== want || !raw.includes('/GTS_PDFX') || raw.includes('/DeviceRGB')) bad.push(`${rule} ${i + 1}, for print: it is not as a house asks`);
  }
  // What is asked wrongly is refused in words.
  const one = readFileSync(join(SUITE, 'core/note-place/file.html'), 'utf8');
  for (const [print, why] of [[{ to: 'x' }, /print\.to/], [{ bleed: -1 }, /print\.bleed/], [{ x4: { date: '2026-12-27' } }, /color profile/], [{ profile: new Uint8Array(200) }, /not a color profile/]] as [object, RegExp][])
    if (!why.test(await toPdf(one, { print }).then(() => 'done', (e: Error) => e.message))) bad.push(`print ${JSON.stringify(print).slice(0, 40)}: not refused`);
  if (!(await toPdf(one, { print: { signature: 7 } })).findings.some((f) => f.kind === 'multiple' && /not a multiple of 7/.test(f.says))) bad.push('findings: a number of pages that is no signature is not said');
  const examples = [...readFileSync(join(dir, 'README.md'), 'utf8').matchAll(/```js example\n([^]*?)```/g)].map((m) => m[1]);
  writeFileSync(join(tmp, 'book.page.html'), readFileSync(join(SUITE, 'core/note-place/file.html')));
  examples.forEach((code, i) => { const f = join(tmp, `${i}.mjs`); writeFileSync(f, code); try { execFileSync('node', [f], { cwd: tmp, encoding: 'utf8', stdio: 'pipe' }); if (countOf(readFileSync(join(tmp, 'book.pdf'))) !== 1) bad.push(`example ${i + 1} makes no PDF`); } catch (e) { bad.push(`example ${i + 1}: ${(e as { stderr?: string }).stderr?.slice(0, 600)}`); } });
  rmSync(join(tmp, 'book.pdf'), { force: true });
  try { const said = execFileSync('node', [join(at, 'cli.js'), 'book.page.html'], { cwd: tmp, encoding: 'utf8' }); if (said !== 'book.pdf: 1 page\n' || countOf(readFileSync(join(tmp, 'book.pdf'))) !== 1) bad.push(`the command says: ${said}`); } catch (e) { bad.push(`the command: ${(e as { stderr?: string }).stderr?.slice(0, 600)}`); }
  writeFileSync(join(tmp, 'press.icc'), profile);
  try { execFileSync('node', [join(at, 'cli.js'), 'book.page.html', 'press.pdf', '--print', 'house', '--bleed', '5', '--profile', 'press.icc', '--x4'], { cwd: tmp, encoding: 'utf8', stdio: 'pipe' }); if (!readFileSync(join(tmp, 'press.pdf'), 'latin1').includes('PDF/X-4')) bad.push('the command for print: no PDF/X-4'); } catch (e) { bad.push(`the command for print: ${(e as { stderr?: string }).stderr?.slice(0, 600)}`); }
  rmSync(tmp, { recursive: true, force: true });
  return { bad, ran: `${ran} of them as PDF, and for print; ${examples.length} examples and the command` };
}
