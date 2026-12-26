// Fonts cut down to the glyphs a document uses, with HarfBuzz's subsetter (hb-subset),
// the WebAssembly build that comes with harfbuzzjs (MIT). Glyph ids stay as they were
// (RETAIN_GIDS), so the ids the shaper gave are the ids written in the PDF.

/** Cuts a font file down to the given glyph ids; returns sfnt bytes. */
export type Subsetter = (font: Uint8Array, glyphs: Iterable<number>) => Uint8Array;

interface HbSubset {
  memory: WebAssembly.Memory;
  malloc(n: number): number;
  free(p: number): void;
  hb_blob_create(data: number, length: number, mode: number, user: number, destroy: number): number;
  hb_blob_destroy(b: number): void;
  hb_blob_get_length(b: number): number;
  hb_blob_get_data(b: number, length: number): number;
  hb_face_create(b: number, index: number): number;
  hb_face_destroy(f: number): void;
  hb_face_reference_blob(f: number): number;
  hb_set_add(s: number, v: number): void;
  hb_subset_input_create_or_fail(): number;
  hb_subset_input_destroy(i: number): void;
  hb_subset_input_glyph_set(i: number): number;
  hb_subset_input_set(i: number, which: number): number;
  hb_subset_input_set_flags(i: number, flags: number): void;
  hb_subset_or_fail(f: number, i: number): number;
}

const NO_HINTING = 0x1, RETAIN_GIDS = 0x2, NO_LAYOUT_CLOSURE = 0x200;
const DROP_TABLE_TAG = 3;
const MEMORY_MODE_READONLY = 1;
const tag = (s: string) => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;
/** Tables a PDF viewer never reads: shaping is done, and hinting is dropped with the flag. */
const DROP = ['GSUB', 'GPOS', 'GDEF', 'STAT', 'gasp', 'DSIG', 'kern', 'morx', 'JSTF', 'BASE', 'MATH'];

/** The subsetter, from the bytes of `harfbuzzjs/dist/harfbuzz-subset.wasm`. */
export async function loadSubsetter(wasm: BufferSource): Promise<Subsetter> {
  const { instance } = await WebAssembly.instantiate(wasm, {});
  const hb = instance.exports as unknown as HbSubset;
  return (font, glyphs) => {
    const src = hb.malloc(font.length);
    new Uint8Array(hb.memory.buffer).set(font, src);
    const blob = hb.hb_blob_create(src, font.length, MEMORY_MODE_READONLY, 0, 0);
    const face = hb.hb_face_create(blob, 0);
    const input = hb.hb_subset_input_create_or_fail();
    if (!input) throw new Error('hb-subset: no input');
    const set = hb.hb_subset_input_glyph_set(input);
    for (const g of glyphs) hb.hb_set_add(set, g);
    const drop = hb.hb_subset_input_set(input, DROP_TABLE_TAG);
    for (const t of DROP) hb.hb_set_add(drop, tag(t));
    hb.hb_subset_input_set_flags(input, NO_HINTING | RETAIN_GIDS | NO_LAYOUT_CLOSURE);
    const out = hb.hb_subset_or_fail(face, input);
    hb.hb_subset_input_destroy(input);
    if (!out) { hb.hb_face_destroy(face); hb.hb_blob_destroy(blob); hb.free(src); throw new Error('hb-subset failed'); }
    const res = hb.hb_face_reference_blob(out);
    const len = hb.hb_blob_get_length(res);
    const lenPtr = hb.malloc(4);
    const data = hb.hb_blob_get_data(res, lenPtr);
    const bytes = new Uint8Array(hb.memory.buffer, data, len).slice();
    hb.free(lenPtr);
    hb.hb_blob_destroy(res);
    hb.hb_face_destroy(out);
    hb.hb_face_destroy(face);
    hb.hb_blob_destroy(blob);
    hb.free(src);
    return bytes;
  };
}
