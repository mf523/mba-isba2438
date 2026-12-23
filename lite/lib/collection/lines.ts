/**
 * A page of a PDF as typeset reading lines: what pdf.js reports about each
 * line's writing (font and size), not just its characters. Section headings
 * can then be recognised by how they are set, independent of what the words
 * say.
 *
 * `pdf.getPage(n).getTextContent()` reports one item per continuous run of
 * text: its string, its font (pdf.js assigns one internal name per distinct
 * font in the document), its size and its position. Items of one visual line
 * share a baseline, so grouping by baseline rebuilds the line, however many
 * runs it was written in. For a line with mixed sizes the largest run decides
 * it, so a small-caps heading counts at its capital size.
 *
 * Two-column pages are read column by column: a vertical gutter is looked
 * for where no run crosses, and the lines of the left column are read before
 * the lines of the right one, so a sentence is not interleaved with the text
 * printed beside it. A line-wide run (a title, an abstract set across the
 * page) still forms one line. This is plain code with no browser globals, so
 * the unit tests run it in Node; the line items are read in the worker beside
 * the plain text (the stored text itself is produced by the normal
 * extraction and not changed).
 */

export type LineItem = {
  str: string;
  /** Font size in points, from the text matrix. */
  size: number;
  /** pdf.js's internal name for the font that set this run; the identity of the typesetting. */
  font: string;
  /** Run start on the baseline and its rendered width, so a word gap can be told from a style change inside a word. */
  x: number;
  width: number;
  y: number;
};

/** One visual reading line, with the typesetting of its dominant (largest) run. */
export type TypesetLine = {
  /** The whole line, normalised to single spaces and trimmed. */
  text: string;
  /** The size of the largest run on the line. */
  size: number;
  /** The font of that largest run. */
  font: string;
  /** The typesetting of every run on the line, largest first (deduplicated). */
  runs: { size: number; font: string }[];
};

/** Baselines within this distance belong to the same line. */
const LINE_TOLERANCE = 2.0;
/** Sizes within this distance are the same size (LaTeX scales produce values like 9.96). */
export const SIZE_EPSILON = 0.4;
/** A left-to-right gap this wide splits a baseline into column fragments (an inter-word gap is far narrower). */
const FRAGMENT_GAP = 24.0;

function groupRunsByBaseline(items: readonly LineItem[]): { y: number; runs: LineItem[] }[] {
  const groups: { y: number; runs: LineItem[] }[] = [];
  for (const item of items) {
    if (!item.str.trim()) continue;
    let group = groups.find((candidate) => Math.abs(candidate.y - item.y) <= LINE_TOLERANCE);
    if (!group) {
      group = { y: item.y, runs: [] };
      groups.push(group);
    }
    group.runs.push(item);
  }
  for (const group of groups) group.runs.sort((a, b) => a.x - b.x);
  return groups.sort((a, b) => b.y - a.y);
}

/**
 * Splits the runs of one baseline into pieces that belong together: a run
 * whose start lies this far after the previous run's end begins a new piece
 * (a margin, a label or a figure caption on the same baseline). Each piece is
 * a line of its own on a one-column page; on a two-column page the gutter
 * splits the columns instead, so this only shapes the one-column flow.
 */
function runsToFragments(runs: readonly LineItem[]): LineItem[][] {
  const fragments: LineItem[][] = [];
  for (const run of runs) {
    const previous = fragments.at(-1)?.at(-1);
    if (!previous || run.x - (previous.x + previous.width) >= FRAGMENT_GAP) fragments.push([run]);
    else fragments.at(-1)!.push(run);
  }
  return fragments;
}

/**
 * The x of a page's vertical gutter, where no run crosses, or null. The dip is
 * looked for in the body of the page (its lower half by baseline), so a title
 * or an abstract set across the upper half does not hide the columns below.
 * A few crossing runs are accepted there (a spanning figure caption, a
 * heading); a page whose text crosses the middle band everywhere (one
 * column) returns null.
 */
function findGutter(items: readonly LineItem[]): number | null {
  const ys = items.map((item) => item.y).sort((a, b) => a - b);
  const body = items.filter((item) => item.y <= ys[Math.floor(ys.length / 2)]);
  if (body.length < 8) return null;
  const right = Math.max(...body.map((item) => item.x + item.width));
  const counts: { x: number; crossings: number }[] = [];
  let maxCrossings = 0;
  for (let x = right * 0.3; x <= right * 0.7; x += 2) {
    let crossings = 0;
    for (const item of body) if (item.x + 0.5 < x && item.x + item.width - 0.5 > x) crossings++;
    maxCrossings = Math.max(maxCrossings, crossings);
    counts.push({ x, crossings });
  }
  const best = counts.reduce((min, entry) => (entry.crossings < min.crossings ? entry : min));
  // The dip decides: a page-wide caption or a spanning abstract puts a few
  // crossing runs into the band while the columns below still leave it open,
  // and a one-column page crosses the band nearly everywhere. Text must also
  // start on both sides of the dip for it to be a column boundary.
  if (maxCrossings < 6 || best.crossings > Math.max(3, Math.ceil(maxCrossings * 0.25))) return null;
  const left = body.filter((item) => item.x < best.x).length;
  const startedRight = body.filter((item) => item.x > best.x + 1).length;
  if (left < 4 || startedRight < 4) return null;
  return best.x;
}

/** Builds one reading line from a run fragment. */
function lineOfRuns(runs: readonly LineItem[]): TypesetLine | null {
  const best = [...runs].sort((a, b) => b.size - a.size)[0];
  const text = joinRuns(runs);
  if (!text || !best) return null;
  const typings: { size: number; font: string }[] = [];
  for (const run of [...runs].sort((a, b) => b.size - a.size)) {
    const last = typings.at(-1);
    if (!last || last.font !== run.font || !sameSize(last.size, run.size)) typings.push({ size: run.size, font: run.font });
  }
  return { text, size: best.size, font: best.font, runs: typings };
}

/**
 * The reading lines of one page's text-content items, in the page's reading
 * order: top to bottom, column by column left to right when the page is set
 * in columns. Items must arrive in the page's own reading order, as
 * `getTextContent` reports them.
 */
export function typesetLines(items: readonly LineItem[]): TypesetLine[] {
  // Runs without glyphs (pdf.js synthesises blank runs to fill positioning
  // jumps, some as wide as whole line gaps) are not reading text and must
  // neither join lines nor cross the column band.
  const visible = items.filter((item) => item.str.trim());
  const groups = groupRunsByBaseline(visible);
  const gutter = visible.length >= 24 ? findGutter(visible) : null;

  if (gutter === null) {
    return groups
      .flatMap((group) => runsToFragments(group.runs))
      .map((fragment) => lineOfRuns(fragment))
      .filter((line): line is TypesetLine => line !== null);
  }

  // Column by column: a run belongs to the column it starts in, so a line
  // that spans the gutter (a title, a spanning abstract) is kept whole in the
  // left column's flow, and the lines of each column are read top to bottom.
  const columns: TypesetLine[][] = [[], []];
  for (const side of [0, 1] as const) {
    const columnItems = items.filter((item) => item.str.trim() && (item.x < gutter ? side === 0 : side === 1));
    const groups = groupRunsByBaseline(columnItems);
    for (const group of groups) {
      const line = lineOfRuns(group.runs);
      if (line) columns[side].push(line);
    }
  }
  return [...columns[0], ...columns[1]];
}

/** Joins the runs of one line, restoring a space where the glyphs leave a word gap. */
function joinRuns(runs: readonly LineItem[]): string {
  let text = "";
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (i > 0) {
      const previous = runs[i - 1];
      const gap = run.x - (previous.x + previous.width);
      const needsSpace = !/\s$/.test(text) && !/^\s/.test(run.str) && gap > run.size * 0.25;
      if (needsSpace) text += " ";
    }
    text += run.str;
  }
  return text.replace(/[^\S\n]+/g, " ").trim();
}

export function sameSize(a: number, b: number): boolean {
  return Math.abs(a - b) <= SIZE_EPSILON;
}
