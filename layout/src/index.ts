// From the document model to numbers: fonts, measuring, lines, pages,
// and where a place in the text sits on the page.
export { aboutFont, embeddingOf, mayEmbed, mustBeWhole, type FontAbout, sfntToWoff, woffToSfnt } from './woff';
export { hasBrotliDecoder, setBrotliDecoder, woff2ToSfnt } from './woff2';
export { FontStack, FontLibrary, loadFace, formsOf, draws, parseUnicodeRange, isIgnorable, isMark, type Face, type FaceSource, type FontFile } from './fonts';
export { hebrewDigits, type HebrewDigits } from './digits';
export { Shaper, scriptOf, isJoined, contextScript, langScript, type TextStyle, type Cluster, type Glyph, type Script } from './shape';
export { contentWidths, itemize, knuthPlass, firstFit, linesFrom, breakParagraph, measure, paragraphLevels, paragraphBidi, callsOf, runAt, spaceAdded, styleAt, HYPHEN, type Item, type Line, type LineTab, type Breaking, type ParagraphSpec, type StyledRange } from './linebreak';
export { imageSize } from '../../document/src/image';
export { Layout, type Shrunk, StyleResolver, extents, baselineShift, shiftOf, NOTE_AREA, type BlockStyle, type NotePos, type Rect, type Overlay, type Paper, type PlacedFloat, type Page, type PageGeometry, type Slice, type Unbalanced } from './layout';
export { AUTOSPACE, gapsOf, roomsOf } from './linebreak';
export { kashidaPlace, specOf, WIDE, widerBy } from './justify';
export { Geometry, edgesOf, emphasisOf, readingsAt, framesOf, leaderAt, markerAt, visualPieces, type PlacedCell, type PlacedLine, type Unit } from './geometry';
export { type Fit } from './fit';
export { faultsOf, isWhole, type Faults } from './faults';
export { Cards, CARDS, type Card } from './cards';
export { RunningHeads, type PlacedElement, pageGeometry, marginsOf, tallOf, turnedPoint, type PageTurn, type PlacedBox } from './running';
export { holds, fillReferences, pageOfTarget, anchorsOf, type RefsResult } from './refs';
export { Tables, rootTable, columnMeasures, columnWidths, fixedWidths, rowLayout, type TableBox, type TableWidths, type CellBox, type ColumnMeasures, type RowLayout, type CellPiece, type PageBox } from './table';
export { MathFont, MathSetter, type MathText, type SetMath } from './math';
export { holdsFloats, turnedBox, type Quarter } from './seen';
