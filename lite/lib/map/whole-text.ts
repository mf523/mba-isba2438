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
 * is missing after a quote that ends in "Adults". The words of a text can be
 * divided between places of the paper, but not the letters of a word. The headings "Abstract" and
 * "Introduction", which the claim reader takes off, count as covered.
 *
 * When the paper repeats itself, a text fits in several places, and it depends
 * on the other texts which one it is needed for. So the places are searched, not
 * guessed: `textsHoldingWhole` finds a cover whenever there is one.
 */
const RUN = 12;
/**
 * The most steps of that search. Papers that people write take a few. A made-up
 * one that repeats the same few words all over can need more: it then counts as
 * held, because a file must never hold a whole paper.
 */
const MAX_STEPS = 3_000;

type Span = { start: number; end: number };
/** The letters and digits of a text. `edges[i]` is 1 where a word begins or ends before letter `i`. */
export type Letters = { letters: string; edges: Uint8Array };
type Run = { at: number; from: number; length: number };
/** Letters `start` to `end` of the paper, which are in a text of the file, `shift` letters further on. */
type Piece = Span & { text: number; shift: number };
/** One letter of a text, decided in the search: it is only for the place that `shift` gives, or not for that place. */
type Decision = { text: number; letter: number; shift: number; only: boolean };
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

/**
 * Where `texts` together hold the whole paper: the positions of the ones it takes. Null when they do not.
 *
 * Each step covers the paper as if a text could be used in several places at once. When that fails, there is no cover.
 * When no letter was used for two places, it is one. Otherwise such a letter is either for the one place or not for
 * it, and both are tried.
 */
export function textsHoldingWhole(paper: PaperText, texts: readonly Letters[]): number[] | null {
  const search = coverSearch(paper, texts);
  const open: Decision[][] = [[]];
  for (let step = 0; open.length; step++) {
    const decisions = open.pop()!;
    const pieces = search.cover(decisions);
    if (!pieces) continue;
    const twice = step < MAX_STEPS ? usedTwice(pieces) : null;
    if (!twice) return pieces.length ? [...new Set(pieces.map(({ text }) => text))].sort((a, b) => a - b) : null;
    if (!step && !search.hasEnoughWords()) return null;
    open.push([...decisions, { ...twice, only: false }], [...decisions, { ...twice, only: true }]);
  }
  return null;
}

/** True when two pieces use the same letters of a text for different places. */
const clash = (a: Piece, b: Piece) =>
  a.text === b.text && a.shift !== b.shift && a.start + a.shift < b.end + b.shift && b.start + b.shift < a.end + a.shift;

/** A letter that is used for two places, in the middle of what both use, with the place of the longer piece. */
function usedTwice(pieces: readonly Piece[]): Omit<Decision, "only"> | null {
  for (const [i, a] of pieces.entries()) {
    const b = pieces.slice(0, i).find((other) => clash(a, other));
    if (!b) continue;
    const from = Math.max(a.start + a.shift, b.start + b.shift);
    const to = Math.min(a.end + a.shift, b.end + b.shift);
    return { text: a.text, letter: (from + to) >> 1, shift: (a.end - a.start > b.end - b.start ? a : b).shift };
  }
  return null;
}

function coverSearch(paper: PaperText, texts: readonly Letters[]) {
  const { letters, words } = paper;
  const wordAt = new Uint32Array(letters.length);
  words.forEach(({ start, end }, i) => wordAt.fill(i, start, end));
  const headings = new Set(paper.headings.map(({ start }) => wordAt[start]));
  const runs = texts.flatMap((text, i) =>
    sharedRuns(paper, text).map(({ at, from, length }): Piece => ({ text: i, shift: from - at, start: at, end: at + length })));

  const known = new Map<string, Omit<Decision, "only">[]>();
  /** Where the texts have these letters as whole words. */
  const placesOf = (piece: string) => {
    let places = known.get(piece);
    if (!places) {
      places = texts.flatMap((text, i) => placesOfWords(piece, text).map((letter) => ({ text: i, letter, shift: 0 })));
      known.set(piece, places);
    }
    return places;
  };

  /** True where a run can be divided: before letter `at` a word begins or ends, in the paper or in the text. */
  const isEdge = ({ text, shift }: Piece, at: number) => !!paper.edges[at] || !!texts[text].edges[at + shift];

  /** The parts of a run that may still be used for its place, of at least `RUN` letters. */
  function partsOf(run: Piece, decisions: readonly Decision[]): Piece[] {
    const barred = decisions.flatMap((decision) => (bars(decision, run) ? [decision.letter - run.shift] : [])).sort((a, b) => a - b);
    const parts: Piece[] = [];
    let start = run.start;
    for (const at of [...barred, run.end]) {
      let end = at;
      while (end > start && end < run.end && !isEdge(run, end)) end--;
      if (end - start >= RUN) parts.push({ ...run, start, end });
      start = Math.max(start, at + 1);
      while (start < run.end && !isEdge(run, start)) start++;
    }
    return parts;
  }

  /** Pieces that cover the paper under these decisions, though they may use a letter twice. Null when nothing does. */
  function cover(decisions: readonly Decision[]): Piece[] | null {
    const pieces: Piece[] = [];
    const clashes = (piece: Piece) => pieces.some((other) => clash(piece, other));
    const starting = new Map<number, Piece[]>();
    for (const part of runs.flatMap((run) => partsOf(run, decisions))) {
      const word = wordAt[part.start];
      const same = starting.get(word);
      if (same) same.push(part);
      else starting.set(word, [part]);
    }
    // The runs, from the first word to the last: at each word one that is free, and of those the one that goes furthest.
    let here: Piece[] = [];
    let gapFrom = -1;
    const gaps: { from: number; to: number }[] = [];
    for (let i = 0; i <= words.length; i++) {
      here = [...here, ...(starting.get(i) ?? [])].filter(({ end }) => i < words.length && end > words[i].start);
      const isMissing = i < words.length && !headings.has(i) && !here.length;
      if (isMissing && gapFrom < 0) gapFrom = i;
      if (!isMissing && gapFrom >= 0) {
        gaps.push({ from: gapFrom, to: i });
        gapFrom = -1;
      }
      if (i === words.length || headings.has(i) || !here.length) continue;
      const candidates = here.map((part) => {
        let first = i;
        while (part.end - Math.max(part.start, words[first].start) < RUN) first--;
        return { ...part, start: Math.max(part.start, words[first].start) };
      }).sort((a, b) => b.end - a.end);
      const piece = candidates.find((candidate) => !clashes(candidate)) ?? candidates[0];
      pieces.push(piece);
      while (i + 1 < words.length && words[i + 1].start < piece.end) {
        i++;
        here.push(...(starting.get(i) ?? []));
      }
    }
    for (const { from, to } of gaps) {
      if (!fill(from, to, decisions, pieces, clashes)) return null;
    }
    return pieces;
  }

  /** Adds the pieces for words `from` to `to`, which no run covers: whole phrases, and between them what is missing. */
  function fill(from: number, to: number, decisions: readonly Decision[], pieces: Piece[], clashes: (piece: Piece) => boolean): boolean {
    const pieceFor = ({ start, end }: Span): Piece | null => {
      const allowed = placesOf(letters.slice(start, end))
        .map(({ text, letter }): Piece => ({ text, shift: letter - start, start, end }))
        .filter((piece) => !decisions.some((decision) => bars(decision, piece)));
      return allowed.find((piece) => !clashes(piece)) ?? allowed[0] ?? null;
    };
    type Way = { cost: number; span?: Span; next?: number; missing?: boolean };
    const none: Way = { cost: Infinity };
    const done: Way = { cost: 0 };
    // The best way on from each word, after a phrase or a run, and after a piece that was all that was missing there.
    const ways: { any: Way; phrase: Way }[] = [];
    const after = (word: number) => (word >= to ? { any: done, phrase: done } : ways[word]);
    const better = (a: Way, b: Way) => (b.cost < a.cost ? b : a);
    const costOf = (span: Span) => {
      const piece = pieceFor(span);
      return piece ? (clashes(piece) ? words.length + 1 : 1) : Infinity;
    };
    for (let i = to - 1; i >= from; i--) {
      const phrase = paper.phrases.find(({ end }) => end > words[i].start)!;
      const next = wordAt[phrase.end - 1] + 1;
      const whole: Way = better(none, { cost: costOf(phrase) + after(next).any.cost, span: phrase, next });
      let any = whole;
      for (let end = i; end < to && words[end].end - words[i].start < RUN; end++) {
        const span = { start: words[i].start, end: words[end].end };
        any = better(any, { cost: costOf(span) + after(end + 1).phrase.cost, span, next: end + 1, missing: true });
      }
      ways[i] = { any, phrase: whole };
    }
    for (let i = from, way = after(from).any; i < to; way = way.missing ? after(i).phrase : after(i).any) {
      if (!way.span) return false;
      pieces.push(pieceFor(way.span)!);
      i = way.next!;
    }
    return true;
  }

  /**
   * False when the paper has some word more often than the texts have it to give. A word that a run cuts off or can be
   * divided in is left out of the count: a part of it is enough there.
   */
  function hasEnoughWords(): boolean {
    const cut = new Set<number>();
    const given = new Map<string, Set<string>>();
    const spelled = words.map(({ start, end }) => letters.slice(start, end));
    const give = (word: string, text: number, letter: number) => given.get(word)!.add(`${text}:${letter}`);
    for (const word of spelled) {
      if (given.has(word)) continue;
      given.set(word, new Set());
      for (const { text, letter } of placesOf(word)) give(word, text, letter);
    }
    for (const run of runs) {
      for (let i = wordAt[run.start]; i <= wordAt[run.end - 1]; i++) {
        const { start, end } = words[i];
        const isWhole = start >= run.start && end <= run.end;
        if (isWhole) give(spelled[i], run.text, start + run.shift);
        if (!isWhole || texts[run.text].edges.subarray(start + run.shift + 1, end + run.shift).includes(1)) cut.add(i);
      }
    }
    const needed = new Map<string, number>();
    return spelled.every((word, i) => {
      if (headings.has(i) || cut.has(i)) return true;
      needed.set(word, (needed.get(word) ?? 0) + 1);
      return needed.get(word)! <= given.get(word)!.size;
    });
  }

  return { cover, hasEnoughWords };
}

/** True when a decision keeps a piece from being used where it is. */
function bars({ text, letter, shift, only }: Decision, piece: Piece): boolean {
  return text === piece.text && letter >= piece.start + piece.shift && letter < piece.end + piece.shift && only !== (shift === piece.shift);
}

/** Where a text has these letters as whole words. */
function placesOfWords(piece: string, { letters, edges }: Letters): number[] {
  const places: number[] = [];
  for (let at = letters.indexOf(piece); at >= 0; at = letters.indexOf(piece, at + 1)) {
    if (edges[at] && edges[at + piece.length]) places.push(at);
  }
  return places;
}
