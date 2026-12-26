// npm test: the engine and the built package against the tests of the standard that ask for pages, in test/core, and the examples of the README.
import { join } from 'node:path';
import { runPages } from './pages';

const HERE = import.meta.dirname;
const { bad, ran } = await runPages(join(HERE, '../renderer/dist'), join(HERE, 'core'), join(HERE, '../node_modules'));
console.log(`${ran}; ${bad.length} faults`);
if (bad.length) { console.error(bad.join('\n')); process.exitCode = 1; }
