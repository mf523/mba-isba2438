/**
 * Whether the texts in a map file add up to a paper's whole text (lite PRD
 * L-8: a file never holds that). Only letters and digits count, in any case: a
 * text without its line breaks or its last full stop is still the text.
 *
 * The file holds the whole paper when pieces found in its texts cover all of
 * the paper. A piece is one of these:
 *
 * - at least `RUN` letters in a row;
 * - a whole phrase of the paper: the words between two punctuation marks or
 *   line breaks;
 * - everything that is still missing between two covered parts (or before the
 *   first, or after the last).
 *
 * The last two must be whole words in the file's text too, so the "no" in
 * "nothing" is not the sentence "No.". What is missing of a word that was cut
 * off does not count as missing. A stretch of a file's text covers one stretch
 * of the paper, once: a sentence is not the whole of a paper that says it
 * twice. In the paper, pieces may overlap: "Adults only" covers the "only" that
 * is missing after a quote that ends in "Adults". The headings "Abstract" and
 * "Introduction", which the claim reader takes off, count as covered. The
 * longest pieces are matched first.
 */
const RUN = 12;

type Span = { start: number; end: number };
/** The letters and digits of a text. `edges[i]` is 1 where a word begins or ends before letter `i`. */
export type Letters = { letters: string; edges: Uint8Array };
type Run = { at: number; from: number; length: number };
/** Letters of the paper, from `at`, that are in a text of the file, from `from`. */
type Piece = Run & { text: number };
export type PaperText = Letters & {
  words: Span[];
  phrases: Span[];
  headings: Span[];
  /** The runs it shares with a text, once they were looked for. */
  shared: Map<Letters, Run[]>;
};
/** The texts of a file, with every `RUN` letters in a row that are in one of them. */
export type FileTexts = { texts: Letters[]; runs: Set<string> };

const PHRASE_END = /[\p{P}\n\r\f\v\u2028\u2029]/u;
/** The two headings, with their number, where they stand alone between punctuation marks or line breaks. */
const HEADING =
  /(?<=(?:^|[\p{P}\n\r\f])\s*)(?:(?:\d{1,2}(?:\.\d{1,2})*[.)]?\s*|[ivxlc]{1,4}[.)]\s+))?(?:a ?b ?s ?t ?r ?a ?c ?t|i ?n ?t ?r ?o ?d ?u ?c ?t ?i ?o ?n)(?=\s*(?:[\p{P}\n\r\f]|$))/gu;

/** One spelling for texts that read the same; accents that are characters of their own and invisible marks go. */
function normalized(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[\p{M}\p{Cf}]+/gu, "");
}

function read(text: string, onWord?: (word: Span, at: number, before: string) => void): Letters {
  const words: Span[] = [];
  const parts: string[] = [];
  let length = 0;
  let readTo = 0;
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = { start: length, end: length + match[0].length };
    onWord?.(word, match.index, text.slice(readTo, match.index));
    words.push(word);
    parts.push(match[0]);
    length = word.end;
    readTo = match.index + match[0].length;
  }
  const edges = new Uint8Array(length + 1);
  for (const { start, end } of words) edges[start] = edges[end] = 1;
  return { letters: parts.join(""), edges };
}

export function paperText(text: string): PaperText {
  const plain = normalized(text);
  const found = [...plain.matchAll(HEADING)].map((match) => ({ start: match.index, end: match.index + match[0].length }));
  const words: Span[] = [];
  const phrases: Span[] = [];
  const headings: Span[] = [];
  const letters = read(plain, (word, at, before) => {
    words.push(word);
    if (!phrases.length || PHRASE_END.test(before)) phrases.push({ ...word });
    else phrases[phrases.length - 1].end = word.end;
    while (found.length && found[0].end <= at) found.shift();
    if (found.length && found[0].start <= at) headings.push(word);
  });
  return { ...letters, words, phrases, headings, shared: new Map() };
}

export function fileTexts(texts: readonly string[]): FileTexts {
  const file: FileTexts = { texts: texts.map((text) => read(normalized(text))), runs: new Set() };
  for (const { letters } of file.texts) {
    for (let at = 0; at + RUN <= letters.length; at++) file.runs.add(letters.slice(at, at + RUN));
  }
  return file;
}

/**
 * False when the file clearly does not hold the whole paper. Words that are in
 * no run of the file can only be covered by a shorter piece, which is all that
 * is missing of their phrase: so `RUN` letters of them in one phrase are too
 * many, and each has to be somewhere in the file. This rules out a paper of
 * ordinary length within its first sentences.
 */
export function mayHoldWhole(paper: PaperText, file: FileTexts): boolean {
  const headings = new Set(paper.headings);
  const phraseStarts = new Set(paper.phrases.map(({ start }) => start));
  let short = 0;
  return paper.words.every((word) => {
    if (phraseStarts.has(word.start)) short = 0;
    if (headings.has(word) || isInRun(paper.letters, word, file.runs)) {
      short = 0;
      return true;
    }
    short += word.end - word.start;
    if (short >= RUN) return false;
    const letters = paper.letters.slice(word.start, word.end);
    return file.texts.some((text) => text.letters.includes(letters));
  });
}

/** True when a run holds some letter of the word. */
function isInRun(letters: string, word: Span, runs: ReadonlySet<string>): boolean {
  for (let at = Math.max(0, word.start - RUN + 1); at < word.end && at + RUN <= letters.length; at++) {
    if (runs.has(letters.slice(at, at + RUN))) return true;
  }
  return false;
}

/** Every run of at least `RUN` letters that a paper and a text share, each as long as it goes. */
function sharedRuns(paper: PaperText, text: Letters): Run[] {
  const known = paper.shared.get(text);
  if (known) return known;
  const places = new Map<string, number[]>();
  for (let from = 0; from + RUN <= text.letters.length; from++) {
    const run = text.letters.slice(from, from + RUN);
    const same = places.get(run);
    if (same) same.push(from);
    else places.set(run, [from]);
  }
  const shared: Run[] = [];
  for (let at = 0; at + RUN <= paper.letters.length; at++) {
    for (const from of places.get(paper.letters.slice(at, at + RUN)) ?? []) {
      if (at > 0 && from > 0 && paper.letters[at - 1] === text.letters[from - 1]) continue;
      let length = RUN;
      while (at + length < paper.letters.length && paper.letters[at + length] === text.letters[from + length]) length++;
      shared.push({ at, from, length });
    }
  }
  paper.shared.set(text, shared);
  return shared;
}

/** Where `texts` together hold the whole paper: the positions of the ones it takes. Null when they do not. */
export function textsHoldingWhole(paper: PaperText, texts: readonly Letters[]): number[] | null {
  const covered = new Uint8Array(paper.letters.length);
  // The letter of the paper that each letter of a text covers, counted from 1; 0 while it covers none.
  const spent = texts.map(({ letters }) => new Uint32Array(letters.length));
  const holding = new Set<number>();
  /** Covers what is not covered yet. The rest of a text's piece stays free for another place. */
  const cover = ({ at, from, length, text }: Piece) => {
    for (let i = 0; i < length; i++) {
      if (covered[at + i]) continue;
      covered[at + i] = 1;
      spent[text][from + i] = at + i + 1;
    }
    holding.add(text);
  };

  // Runs, the longest first. What is left of a run that is partly taken waits for its turn.
  const runs = texts.flatMap((text, i) => sharedRuns(paper, text).map((run): Piece => ({ ...run, text: i })));
  const byLength: Piece[][] = [];
  const wait = (run: Piece) => (byLength[run.length] ??= []).push(run);
  runs.forEach(wait);
  for (let length = byLength.length - 1; length >= RUN; length--) {
    for (const run of byLength[length] ?? []) {
      const left = stretches(run, (at, from) => !covered[at] && !spent[run.text][from]);
      if (left[0]?.length === length) cover(run);
      else left.forEach(wait);
    }
  }
  for (const { start, end } of paper.headings) covered.fill(1, start, end);

  // Then, for as long as something is missing, the longest piece that covers some of it: what is missing between two
  // covered parts, or a phrase or a run that may overlap what is covered already.
  for (;;) {
    const missing = missingParts(paper, covered);
    if (!missing.length) return holding.size ? [...holding].sort((a, b) => a - b) : null;
    const coversSome = ({ start, end }: Span) => missing.some((part) => part.start < end && start < part.end);
    const piece = longestOf([
      ...runs
        .filter(({ at, length }) => coversSome({ start: at, end: at + length }))
        .flatMap((run) => stretches(run, (at, from) => !spent[run.text][from] || spent[run.text][from] === at + 1))
        .filter(({ at, length }) => coversSome({ start: at, end: at + length })),
      ...[...missing, ...paper.phrases.filter(coversSome)].flatMap(({ start, end }) => {
        const letters = paper.letters.slice(start, end);
        for (const [text, candidate] of texts.entries()) {
          const from = placeOfWords(letters, start, candidate, spent[text]);
          if (from >= 0) return [{ at: start, from, length: end - start, text }];
        }
        return [];
      }),
    ]);
    if (!piece) return null;
    cover(piece);
  }
}

/** The stretches of a run, of at least `RUN` letters, whose letters all pass. */
function stretches(run: Piece, passes: (at: number, from: number) => boolean): Piece[] {
  const found: Piece[] = [];
  let length = 0;
  for (let i = 0; i <= run.length; i++) {
    if (i < run.length && passes(run.at + i, run.from + i)) length++;
    else {
      if (length >= RUN) found.push({ ...run, at: run.at + i - length, from: run.from + i - length, length });
      length = 0;
    }
  }
  return found;
}

function longestOf(pieces: readonly Piece[]): Piece | null {
  return pieces.reduce<Piece | null>((longest, piece) => (longest && longest.length >= piece.length ? longest : piece), null);
}

/** The parts of a paper that are not covered, without the rest of a word that is covered in part. */
function missingParts({ letters, edges }: PaperText, covered: Uint8Array): Span[] {
  const parts: Span[] = [];
  for (let at = 0; at < letters.length; at++) {
    if (covered[at]) continue;
    let start = at;
    while (at < letters.length && !covered[at]) at++;
    let end = at;
    while (start < end && !edges[start]) start++;
    while (end > start && !edges[end]) end--;
    if (start < end) parts.push({ start, end });
  }
  return parts;
}

/** Where a text has these letters of the paper as whole words that do not cover another place yet, or -1. */
function placeOfWords(piece: string, start: number, { letters, edges }: Letters, spent: Uint32Array): number {
  for (let at = letters.indexOf(piece); at >= 0; at = letters.indexOf(piece, at + 1)) {
    const end = at + piece.length;
    if (edges[at] && edges[end] && spent.subarray(at, end).every((place, i) => !place || place === start + i + 1)) return at;
  }
  return -1;
}
