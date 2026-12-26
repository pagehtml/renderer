// CSS colors as the PDF's RGB (0–1). Transparent, or fully transparent, is no color at all.
import { colorParts } from '../../document/src/color';

export interface Rgb { r: number; g: number; b: number; /** How much of it covers what is under it; missing: all. */ a?: number }

export function parseColor(css: string | undefined): Rgb | null {
  const c = colorParts(css);
  return c && c.a > 0 ? { r: c.r, g: c.g, b: c.b, ...(c.a < 1 ? { a: c.a } : {}) } : null;
}
