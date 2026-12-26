// pagehtml-renderer book.page.html [out.html]: puts the renderer into a file, or into a copy of it.
import { readFileSync, writeFileSync } from 'node:fs';
import { embed, paginate } from './node';

const [from, to = from, ...more] = process.argv.slice(2);
if (!from || more.length || from.startsWith('-')) {
  console.log('pagehtml-renderer book.page.html [out.html]\n\nPuts a renderer into the file, so that any browser shows its pages. With a second name, the first file stays as it is.');
  process.exitCode = from === '--help' || from === '-h' ? 0 : 2;
} else {
  try {
    const out = embed(readFileSync(from)), { pages, missing } = paginate(out);
    writeFileSync(to, out);
    console.log(`${to}: ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}${missing.length ? `. No font in the file has ${missing.slice(0, 10).join(' ')}` : ''}`);
  } catch (e) { console.error(`${from}: ${(e as Error).message}`); process.exitCode = 1; }
}
