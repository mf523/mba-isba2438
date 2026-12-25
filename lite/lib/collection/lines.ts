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
 * runs it was written in.
 *
 * A line keeps the text of its runs, in reading order, with each run's
 * position in the line's text, and the baseline the line sits on. A line's
 * own typing is the one that carries
 * most of its characters, so a large short run (a mixed-size heading, a small
 * character inside a word) does not stand for the line, and the reader later
 * knows what each run of a line carries.
 *
 * Two-column pages are read column by column: a vertical gutter is looked
 * for where no run crosses, and the lines of the left column are read before
 * the lines of the right one, so a sentence is not interleaved with the text
 * printed beside it. A run that follows the previous one without a
 * column-sized gap stays on its line, even when it starts past the gutter
 * (an italic phrase whose run begins just across the gap belongs to the
 * sentence it continues). A line-wide run (a title, an abstract set across
 * the page) still forms one line. This is plain code with no browser globals,
 * so the unit tests run it in Node; the line items are read in the worker
 * beside the plain text (the stored text itself is produced by the normal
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

/** One run of a reading line, with the characters it carries. */
export type TypesetRun = {
  /** The run's characters, normalised like the line's text. */
  text: string;
  size: number;
  font: string;
};

export type TypesetLine = {
  /** The whole line, normalised to single spaces and trimmed. */
  text: string;
  /** The size of the run typing that carries most of the line's characters. */
  size: number;
  /** The font of that typing. */
  font: string;
  /** Every run's text and typing, in reading order. */
  runs: TypesetRun[];
  /** [start, end) of each run's characters in `text`, in the same order as `runs`. */
  spans: readonly { start: number; end: number }[];
  /** The baseline the line sits on, so a reader can see the line's vertical spacing. */
  y: number;
  /** Where the line starts on its baseline, so a reader can see the line's place on the page. */
  x?: number;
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

/** The raw joined text of the runs, with each run's start; the spacing decisions of `joinRuns`. */
function runLayout(runs: readonly LineItem[]): { raw: string; starts: number[] } {
  let raw = "";
  const starts: number[] = [];
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    if (i > 0) {
      const previous = runs[i - 1];
      const gap = run.x - (previous.x + previous.width);
      const needsSpace = !/\s$/.test(raw) && !/^\s/.test(run.str) && gap > run.size * 0.25;
      if (needsSpace) raw += " ";
    }
    starts.push(raw.length);
    raw += run.str;
  }
  return { raw, starts };
}

/**
 * Collapses the raw text's blank runs, as `joinRuns` does, and maps every raw
 * index to its index in the collapsed text (a collapsed group's start).
 */
function collapseBlankRuns(raw: string): { text: string; index: Int32Array } {
  const index = new Int32Array(raw.length);
  let collapsed = "";
  let i = 0;
  while (i < raw.length) {
    if (/\s/.test(raw[i]) && raw[i] !== "\n") {
      const at = collapsed.length;
      while (i < raw.length && /\s/.test(raw[i]) && raw[i] !== "\n") {
        index[i] = at;
        i++;
      }
      collapsed += " ";
    } else {
      index[i] = collapsed.length;
      collapsed += raw[i];
      i++;
    }
  }
  return { text: collapsed, index };
}

/** Builds one reading line from a run fragment. */
function lineOfRuns(runs: readonly LineItem[]): TypesetLine | null {
  if (!runs.length) return null;
  const { raw, starts } = runLayout(runs);
  const { text: collapsed, index } = collapseBlankRuns(raw);
  const start = collapsed.search(/\S/);
  if (start < 0) return null;
  let end = collapsed.length;
  while (end > start && /\s/.test(collapsed[end - 1])) end--;
  const text = collapsed.slice(start, end);
  const runTexts: TypesetRun[] = [];
  const spans: { start: number; end: number }[] = [];
  for (let i = 0; i < runs.length; i++) {
    const from = Math.max(start, index[starts[i]]);
    const last = starts[i] + runs[i].str.length - 1;
    const to = Math.min(end, last < 0 ? start : index[last] + 1);
    if (to <= from) continue;
    runTexts.push({ text: text.slice(from, to), size: runs[i].size, font: runs[i].font });
    spans.push({ start: from, end: to });
  }
  // A line's typing is the one that carries most of its characters.
  const byKey = new Map<string, { size: number; font: string; chars: number }>();
  for (const run of runTexts) {
    const key = `${run.font}@\u0000${run.size.toFixed(1)}`;
    const entry = byKey.get(key) ?? { size: run.size, font: run.font, chars: 0 };
    entry.chars += run.text.length;
    byKey.set(key, entry);
  }
  let best: { size: number; font: string; chars: number } | null = null;
  for (const entry of byKey.values()) if (!best || entry.chars > best.chars) best = entry;
  if (!best) return null;
  return { text, size: best.size, font: best.font, runs: runTexts, spans, y: runs[0].y, x: runs[0].x };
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

  // Column by column. A run belongs to the column its fragment starts in, so
  // a line that spans the gutter (a title, a spanning abstract) is kept whole
  // in the left column's flow. A run that follows the previous one without a
  // column-sized gap stays on that line, even when it starts past the gutter.
  const columns: TypesetLine[][] = [[], []];
  for (const group of groups) {
    const fragments: { side: 0 | 1; runs: LineItem[] }[] = [];
    for (const run of group.runs) {
      const previous = fragments.at(-1)?.runs.at(-1);
      const continuing =
        previous !== undefined && run.x - (previous.x + previous.width) < run.size * 0.75;
      if (!previous) {
        fragments.push({ side: run.x >= gutter ? 1 : 0, runs: [run] });
      } else if (previous.x < gutter && run.x >= gutter && !continuing) {
        // The gap that separates the columns ends this line: the run opens the
        // right column's line on the same baseline.
        fragments.push({ side: 1, runs: [run] });
      } else {
        // A run that continues its line (also past the gutter) or sits in the
        // column its fragment already opened belongs to that line.
        fragments.at(-1)!.runs.push(run);
      }
    }
    for (const fragment of fragments) {
      const line = lineOfRuns(fragment.runs);
      if (line) columns[fragment.side].push(line);
    }
  }
  return [...columns[0], ...columns[1]];
}

export function sameSize(a: number, b: number): boolean {
  return Math.abs(a - b) <= SIZE_EPSILON;
}

/**
 * Sizes match closely enough to be the same typesetter's size (LaTeX reports
 * its 10 pt as 9.96), but a genuinely smaller setting (9.6 small caps beside a
 * 10 pt body) is not the same size as the body.
 */
export const TIGHT_SIZE_EPSILON = 0.12;

export function exactSize(a: number, b: number): boolean {
  return Math.abs(a - b) <= TIGHT_SIZE_EPSILON;
}
