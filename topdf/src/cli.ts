// pagehtml-pdf book.page.html [book.pdf] [--print …]: writes the PDF of a file.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { toPdf } from './node';
import type { Print } from './types';

const HELP = `pagehtml-pdf book.page.html [book.pdf] [options]

Writes the PDF of a PageHTML file. With no second name, it stands beside the file, under its name.

For a printing house (new: send a proof first):
  --print house|kdp|final   bleed and crop marks; the bleed of Amazon KDP; or the page in its size and no more
  --bleed 3                 how far what reaches the edge goes past it, in millimetres
  --no-marks                without crop marks
  --signature 16            say when the number of pages is not a multiple of this
  --profile press.icc       the color profile of the press: colors are written in its four inks
  --x4                      write it as PDF/X-4, with a profile`;

function read() {
  try {
    const { values: v, positionals: at } = parseArgs({ allowPositionals: true, options: { help: { type: 'boolean', short: 'h' }, print: { type: 'string' }, bleed: { type: 'string' }, 'no-marks': { type: 'boolean' }, signature: { type: 'string' }, profile: { type: 'string' }, x4: { type: 'boolean' } } });
    if (v.help || !at.length || at.length > 2) return { help: true, asked: !!v.help };
    const more = [v.bleed, v['no-marks'], v.signature, v.profile, v.x4].some((x) => x !== undefined);
    if (more && !v.print) throw new Error('these options are for print: add --print house, kdp or final');
    const print: Print | undefined = v.print === undefined ? undefined : {
      to: v.print as Print['to'], ...(v.bleed ? { bleed: Number(v.bleed) } : {}), ...(v['no-marks'] ? { marks: false } : {}), ...(v.signature ? { signature: Number(v.signature) } : {}),
      ...(v.profile ? { profile: new Uint8Array(readFileSync(v.profile)) } : {}), ...(v.x4 ? { x4: { date: new Date().toISOString() } } : {}),
    };
    return { from: at[0], to: at[1] ?? `${at[0].replace(/(?:\.page)?\.html?$/i, '')}.pdf`, print };
  } catch (e) { return { wrong: (e as Error).message }; }
}

const said = read();
if (said.help) { console.log(HELP); process.exitCode = said.asked ? 0 : 2; }
else if (said.wrong !== undefined) { console.error(said.wrong); process.exitCode = 2; }
else {
  try {
    const { bytes, pages, missing, notDone, findings } = await toPdf(readFileSync(said.from!), { print: said.print });
    writeFileSync(said.to!, bytes);
    console.log(`${said.to}: ${pages} ${pages === 1 ? 'page' : 'pages'}${missing.length ? `. No font in the file has ${missing.slice(0, 10).join(' ')}` : ''}`);
    if (notDone.length) console.error(`Not done as the file says: ${notDone.join('; ')}`);
    for (const f of findings) console.error(`${f.level}, page ${f.page + 1}${f.pages > 1 ? ` and ${f.pages - 1} more` : ''}: ${f.says}`);
  } catch (e) { console.error(`${said.from}: ${(e as Error).message}`); process.exitCode = 1; }
}
