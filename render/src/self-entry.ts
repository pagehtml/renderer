// The script inside a saved file: wait for HarfBuzz (its wasm comes with the script, see
// node/self-part.ts), then lay the file out and draw it. __ppSelf is what tests read.
import { startSelf } from './self';

const g = globalThis as unknown as { __ppHbReady: Promise<unknown>; __ppSelf: unknown };
(async () => {
  await g.__ppHbReady;
  const r = await startSelf();
  g.__ppSelf = {
    ready: true, restored: r.restored, ms: r.ms, layout: r.layout, reader: r.reader,
    /** Where every page starts and every block's line starts, all pages built: to compare with the app. */
    summary: () => {
      const pages = r.layout.buildAll();
      return JSON.stringify({ pages, lines: r.layout.doc.blocks.map((_, i) => r.layout.lines(i).map((l) => l.start)) });
    },
  };
})().catch((e) => { g.__ppSelf = { error: String(e?.stack ?? e) }; });
