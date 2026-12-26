/**
 * Every face of the page now, fallbacks included: a browser loads a face only when text
 * first needs it, and a line drawn before its face arrives is drawn in a system font.
 */
export async function loadFonts(doc: Document = document): Promise<void> {
  await Promise.all([...doc.fonts].map((f) => f.load().catch(() => null)));
  await doc.fonts.ready;
}
