// The same in Node, which has Brotli of its own, and finds the subsetter where it is installed.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { brotliDecompressSync } from 'node:zlib';
import { useBrotli, useSubsetter } from './index';

export * from './index';
useBrotli((data) => new Uint8Array(brotliDecompressSync(data)));
useSubsetter(() => readFile(createRequire(import.meta.url).resolve('harfbuzzjs/dist/harfbuzz-subset.wasm')));
