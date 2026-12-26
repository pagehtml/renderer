// Comments beside the pages: each a card in a column in the margin, at the height of
// the text it speaks of or as near as those above it leave room. What does not fit beside its
// page goes on beside the next one, and after the last on pages of its own.
import { commentPlaces } from '../../document/src/review';
import { type Block, type Doc } from '../../document/src/model';
import { Geometry } from './geometry';
import type { Layout } from './layout';
import { laySmall, type PlacedElement, type RunningHeads } from './running';

/** px, before the page and its cards are made smaller for print. */
export const CARDS = { width: 232, gap: 8, pad: 7, edge: 12 };
export interface Card {
  id: string;
  /** The box of the card in the column, px from the column's outer top corner on the left. */
  x: number; y: number; width: number; height: number;
  color: string;
  element: PlacedElement;
  /** The line of the text it speaks of, from the page's top; none when that is on a page before. */
  line?: number;
}

export class Cards {
  private pages: Card[][] | null = null;
  private small = new Map<string, ReturnType<typeof laySmall>>();
  private groups = new Map<string, Block[]>();

  /** `cards`: the document of the comments (cardsHtml) laid out, whose blocks `idOf` names at the start of each. `colors`: by the id of the comment. `print`: the pages are drawn smaller to make room, and leave more under them too. */
  constructor(readonly main: Layout, readonly heads: RunningHeads, readonly text: Layout, idOf: (b: Block) => string | undefined, private readonly colors: ReadonlyMap<string, string>, private readonly print = false) {
    let now: Block[] | undefined;
    for (const b of text.doc.blocks) { const id = idOf(b); if (id !== undefined) this.groups.set(id, now = []); now?.push(b); }
  }

  /** On which side of the page the column is: where a line of the text ends is where it is read from last. */
  get side(): 'left' | 'right' { return this.main.doc.blocks[0]?.dir === 'ltr' ? 'right' : 'left'; }
  /** The pages of the document, and those after them that only cards stand on. */
  get count(): number { return Math.max(this.main.pages.length, this.all().length); }
  has(id: string): boolean { return this.groups.has(id); }
  on(k: number): Card[] { return this.all()[k] ?? []; }
  /** The text moved. `geo`: where its lines are, when someone already knows. */
  moved(geo?: Geometry) { this.pages = null; this.geo = geo ?? null; }
  private geo: Geometry | null = null;

  private all(): Card[][] {
    if (this.pages) return this.pages;
    const { main, heads } = this, doc: Doc = main.doc, geo = this.geo ?? new Geometry(main), by: { id: string; at: number }[][] = [];
    for (const [id, places] of commentPlaces(doc)) {
      if (!this.groups.has(id)) continue;
      const p = places[0], i = doc.indexOf(p.block), lines = main.lines(i);
      let l = 0;
      while (l + 1 < lines.length && lines[l + 1].start <= p.start) l++;
      const { page, y } = geo.topOfLine(p.block, l), x = heads.turn(page) ? geo.caret({ block: p.block, offset: p.start, side: 'before' })?.x ?? 0 : 0;
      (by[page] ??= []).push({ id, at: heads.onPage(page, x, y).y });
    }
    const out: Card[][] = [];
    let left: { id: string; at: number; from?: true }[] = [];
    for (let k = 0; k < main.pages.length || left.length; k++) {
      const size = heads.size(Math.min(k, main.pages.length - 1)), H = size.height * (this.print ? (size.width + CARDS.width + 2 * CARDS.edge) / size.width : 1), cards: Card[] = [], last = H - CARDS.edge;
      const wait = [...left, ...(by[k] ?? []).sort((a, z) => a.at - z.at)];
      left = [];
      let y = CARDS.edge;
      for (const w of wait) {
        const s = this.lay(w.id), height = s.height + 2 * CARDS.pad;
        // One that is taller than a page stands alone on it.
        if (left.length || (cards.length && y + height > last)) { left.push({ id: w.id, at: 0, from: true }); continue; }
        const top = Math.max(y, Math.min(w.at, last - height));
        cards.push({ id: w.id, x: 0, y: top, width: CARDS.width, height, color: this.colors.get(w.id) ?? '#5a6470', ...(('from' in w && w.from) ? {} : { line: w.at }), element: { name: w.id, box: 'top-left', layout: s.layout, geo: s.geo, x: CARDS.pad + 3, y: top + CARDS.pad, width: CARDS.width - 2 * CARDS.pad - 3, height: s.height } });
        y = top + height + CARDS.gap;
        // Those above move up where the ones under them need the room.
        if (wait.length > cards.length) y = this.up(cards, y, wait.slice(cards.length).reduce((n, x) => n + this.lay(x.id).height + 2 * CARDS.pad + CARDS.gap, 0), last);
      }
      out[k] = cards;
    }
    return (this.pages = out);
  }
  /** Moves cards up so that this much more has room under them. Returns where the next one may start. */
  private up(cards: Card[], y: number, need: number, last: number): number {
    let over = y + need - CARDS.gap - last;
    if (over <= 0) return y;
    const min = (i: number): number => (i < 0 ? CARDS.edge : cards[i].y + cards[i].height + CARDS.gap);
    // From the first: each as far up as the one above it lets it, and no further than needed.
    let sum = 0;
    for (let i = 0; i < cards.length; i++) sum += cards[i].y - (i ? cards[i - 1].y + cards[i - 1].height + CARDS.gap : CARDS.edge);
    over = Math.min(over, sum);
    let to = y - CARDS.gap - over;
    for (let i = cards.length - 1; i >= 0; i--) {
      const top = Math.min(cards[i].y, to - cards[i].height);
      cards[i].element.y += top - cards[i].y; cards[i].y = top; to = top - CARDS.gap;
    }
    return min(cards.length - 1);
  }
  private lay(id: string) {
    let s = this.small.get(id);
    if (!s) this.small.set(id, s = laySmall(this.text, this.groups.get(id)!, CARDS.width - 2 * CARDS.pad - 3));
    return s;
  }
}
