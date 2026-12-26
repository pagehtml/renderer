// A PDF as the page is on the screen, or for a printing house: boxes, crop marks, black of the
// black ink, the four inks of a press, and PDF/X-4.
import { inksOf } from '../../../document/src/inks';
import { stylesheetOf } from '../../../document/src/reform';
import type { Layout } from '../../../layout/src/index';
import { writePdf, type PdfOptions } from '../pdf';
import { digestOf, name, type PdfWriter, Str, type Value } from '../writer';
import { PressProfile, type Cmyk } from './icc';
import { PressInks } from './ink';
import { around, cropMarks, type PrintOptions } from './print';

/** What was written, for whoever checks it before it is printed. */
export interface Pressed {
  /** The pages that have something in a color. */
  colored: Set<number>;
  /** The most ink in one place, by page, 1 for a full ink; and the smallest text of several inks, px. */
  ink: Map<number, number>;
  small: Map<number, number>;
  /** The colors of the document, six digits each, and their inks. */
  colors: Map<string, Cmyk>;
}
export const newPressed = (): Pressed => ({ colored: new Set(), ink: new Map(), small: new Map(), colors: new Map() });

export interface PrintedPdfOptions extends PdfOptions {
  /** For a printing house (print.ts): no links, no bookmarks and no comments. */
  print?: PrintOptions;
  /** Filled with what the press will see (preflight.ts). */
  pressed?: Pressed;
}

export function toPdf(layout: Layout, { print, pressed, ...opts }: PrintedPdfOptions): Uint8Array {
  if (!print) return writePdf(layout, opts);
  const { profile, x4 } = print;
  if (x4 && !profile) throw new Error('PDF/X-4 is made with a color profile');
  const press = profile && new PressProfile(profile), inks = new PressInks(press, press && inksOf(stylesheetOf(layout.doc)));
  const bytes = writePdf(layout, { ...opts, links: false, bookmarks: false, cards: undefined }, {
    inks,
    around: (k) => { inks.start(); return around(print, layout.isRight(k)); },
    ...(print.marks ? { marks: (width: number, height: number) => cropMarks(width, height, print.bleed) } : {}),
    ...(press ? { page: { Group: { S: name('Transparency'), CS: name('DeviceCMYK') } } } : {}),
    done(k) {
      if (inks.colored) pressed?.colored.add(k);
      if (press) { pressed?.ink.set(k, inks.most); if (inks.small < Infinity) pressed?.small.set(k, inks.small); }
    },
    ...(x4 && press ? { file: (pdf: PdfWriter) => { const day = new Str(pdfDate(x4.date)); return { catalog: standard(pdf, press, x4.date, opts.producer ?? 'PageHTML', opts.title), info: { CreationDate: day, ModDate: day, Trapped: name('False') }, version: '1.6' }; } } : {}),
  });
  if (press) for (const [hex, mix] of inks.used) pressed?.colors.set(hex, mix);
  return bytes;
}

const pdfDate = (iso: string) => `D:${iso.slice(0, 19).replace(/\D/g, '')}Z`;
/** What PDF/X-4 (ISO 15930-7) asks for past the pages: the press the inks are of, and that the file keeps the standard, in XMP. */
function standard(pdf: PdfWriter, press: PressProfile, date: string, maker: string, title = maker): Record<string, Value> {
  const day = `${date.slice(0, 19)}Z`, esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]!), id = `uuid:${digestOf(`${day} ${title}`)}`;
  const xmp = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">
<dc:format>application/pdf</dc:format><dc:title><rdf:Alt><rdf:li xml:lang="x-default">${esc(title)}</rdf:li></rdf:Alt></dc:title>
<xmp:CreateDate>${day}</xmp:CreateDate><xmp:ModifyDate>${day}</xmp:ModifyDate><xmp:MetadataDate>${day}</xmp:MetadataDate><xmp:CreatorTool>${esc(maker)}</xmp:CreatorTool>
<xmpMM:DocumentID>${id}</xmpMM:DocumentID><xmpMM:InstanceID>${id}</xmpMM:InstanceID><xmpMM:RenditionClass>default</xmpMM:RenditionClass><xmpMM:VersionID>1</xmpMM:VersionID>
<pdf:Producer>${esc(maker)}</pdf:Producer><pdf:Trapped>False</pdf:Trapped><pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;
  return {
    Metadata: pdf.stream({ Type: name('Metadata'), Subtype: name('XML') }, new TextEncoder().encode(xmp), undefined, true),
    OutputIntents: [pdf.add({ Type: name('OutputIntent'), S: name('GTS_PDFX'), OutputConditionIdentifier: new Str(press.name), Info: new Str(press.name), DestOutputProfile: pdf.stream({ N: 4 }, press.bytes) })],
  };
}
