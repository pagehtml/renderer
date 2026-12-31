// pagehtml-renderer book.html [book.page.html]: puts the renderer into a file, or into a copy of it.
import { readFileSync, writeFileSync } from 'node:fs';
import { embed, paginate } from './node';

const [from, to = from, ...more] = process.argv.slice(2);
if (!from || more.length || from.startsWith('-')) {
  console.log('pagehtml-renderer book.html [book.page.html]\n\nEmbeds a renderer in PageHTML content, which makes it a PageHTML file: any browser shows its pages. With a second name, the first file stays as it is.');
  process.exitCode = from === '--help' || from === '-h' ? 0 : 2;
} else {
  try {
    const out = embed(readFileSync(from)), { pages, missing, notDone } = paginate(out);
    writeFileSync(to, out);
    console.log(`${to}: ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}${missing.length ? `. No font in the file has ${missing.slice(0, 10).join(' ')}` : ''}`);
    if (notDone.length) console.error(`Not done as the file says: ${notDone.join('; ')}`);
  } catch (e) { console.error(`${from}: ${(e as Error).message}`); process.exitCode = 1; }
}
