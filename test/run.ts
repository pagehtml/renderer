// npm test: the engine and the built packages against the tests of the standard that ask for pages, in test/suite, and the examples of their READMEs.
import { join } from 'node:path';
import { runPages } from './pages';
import { runPdf } from './pdf';

const HERE = import.meta.dirname;
const parts = [await runPages(join(HERE, '../renderer/dist'), join(HERE, 'suite'), join(HERE, '../node_modules')), await runPdf(join(HERE, '../topdf/dist'), join(HERE, 'suite'), join(HERE, '../node_modules'))];
const bad = parts.flatMap((p) => p.bad), ran = parts.map((p) => p.ran).join('; ');
console.log(`${ran}; ${bad.length} faults`);
if (bad.length) { console.error(bad.join('\n')); process.exitCode = 1; }
