// A PDF for a printing house: what was asked for, in millimetres, and what was found in the pages before they are sent, in words.
import { PX_PER_MM } from '../../document/src/style';
import { type PageSetup } from '../../document/src/html';
import type { Layout } from '../../layout/src/index';
import type { PdfOptions } from '../../pdf/src/pdf';
import { newPressed, toPdf } from '../../pdf/src/print/pdf';
import { preflight, type Finding as Found } from '../../pdf/src/print/preflight';
import { PRINT_PRESETS, printFor, type PrintOptions } from '../../pdf/src/print/print';
import type { Finding, Print } from './types';

function optionsOf(p: Print, setup: PageSetup): PrintOptions {
  const preset = PRINT_PRESETS.find((x) => x.id === (p.to ?? 'house'));
  if (!preset) throw new Error(`print.to is one of ${PRINT_PRESETS.map((x) => x.id).join(', ')}, and not ${p.to}`);
  if (p.bleed !== undefined && !(p.bleed >= 0 && p.bleed <= 20)) throw new Error('print.bleed is in millimetres, from 0 to 20');
  if (p.signature !== undefined && !(Number.isInteger(p.signature) && p.signature > 0)) throw new Error('print.signature is a number of pages');
  if (p.x4 && Number.isNaN(Date.parse(p.x4.date))) throw new Error('print.x4.date is a date, such as 2026-12-27T10:00:00Z');
  return {
    ...printFor(preset, setup),
    ...(p.bleed !== undefined ? { bleed: p.bleed * PX_PER_MM } : {}), ...(p.marks !== undefined ? { marks: p.marks } : {}), ...(p.signature ? { multiple: p.signature } : {}),
    ...(p.profile ? { profile: p.profile } : {}), ...(p.x4 ? { x4: { date: new Date(p.x4.date).toISOString() } } : {}),
  };
}

const short = (n = 0) => String(+n.toFixed(1));
function saysOf(f: Found): string {
  const has = short(f.value), need = short(f.need);
  switch (f.kind) {
    case 'no-font': return `${has} characters have no font and will not be printed: ${[...(f.letters ?? '')].join(' ')}`;
    case 'other-font': return `Fonts that were not given, so another stands for them: ${(f.fonts ?? []).join(', ')}`;
    case 'image': return 'A picture that cannot be read will not be printed';
    case 'low-image': return `A picture has ${has} dots per inch at its printed size, and ${need} are wanted`;
    case 'near-cut': return `Text is ${has} mm from the cut, and ${need} mm are wanted`;
    case 'no-bleed': return `A picture or a background ends at the edge of the page, and a white strip may show${f.need ? `: it should go on ${need} mm past it` : ', for this PDF has no bleed'}`;
    case 'inner': return `The margin at the binding is ${has} mm, and this number of pages needs ${need} mm`;
    case 'most': return `There are ${has} pages, and no more than ${need} can be bound`;
    case 'multiple': return `There are ${has} pages, which is not a multiple of ${need}`;
    case 'spread': return 'The two halves of a picture across two pages do not meet';
    case 'unequal': return `Two facing pages do not end at the same height: they are ${has} lines apart`;
    case 'ink': return `There is ${has}% of ink in one place, and no more than ${need}% is wanted`;
    case 'small-color': return `Text of ${has} points is in several inks, and under ${need} points it may look torn`;
    case 'color': return 'There is something in color, and no profile of a press: it stays as on the screen, and in a book in black it comes out gray';
  }
}

export function pressPdf(layout: Layout, print: Print, setup: PageSetup, how: PdfOptions): { bytes: Uint8Array; findings: Finding[] } {
  const options = optionsOf(print, setup), pressed = newPressed(), bytes = toPdf(layout, { ...how, print: options, pressed });
  return { bytes, findings: preflight(layout, how.heads, options, pressed).map((f) => ({ kind: f.kind, level: f.level, page: f.page, pages: f.pages, says: saysOf(f) })) };
}
