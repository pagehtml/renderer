declare module 'linebreak' {
  export class LineBreaker {
    constructor(text: string);
    nextBreak(): { position: number; required: boolean } | null;
  }
}

declare module 'bidi-js' {
  interface Bidi {
    getEmbeddingLevels(text: string, direction?: 'ltr' | 'rtl' | 'auto'): { levels: Uint8Array; paragraphs: { start: number; end: number; level: number }[] };
    getReorderSegments(text: string, levels: { levels: Uint8Array; paragraphs: unknown[] }, start?: number, end?: number): [number, number][];
  }
  export default function bidiFactory(): Bidi;
}
