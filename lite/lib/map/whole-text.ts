/**
 * Whether the texts in a map file add up to a paper's whole text (lite PRD
 * L-8: a file never holds that). Only letters and digits count, in any case:
 * a text without its line breaks or its last full stop is still the text.
 *
 * A part of the paper is held when some text of the file has it as a run of at
 * least `RUN` characters, whatever stands around it there, or is that part. A
 * shorter piece between two held parts is held when any text of the file has
 * it, so cutting off a letter or a short word does not make a whole text a
 * partial one. When every part is held, the texts that hold them must also be
 * as long as the paper together: a sentence is not the whole of a paper that
 * repeats it.
 */
const RUN = 12;

/** Texts prepared for `holdsWhole`. */
export type HeldTexts = { texts: string[]; runs: Set<string> };

/** A text as it is compared here. */
export function comparable(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

function runsOf(text: string): string[] {
  return Array.from({ length: Math.max(0, text.length - RUN + 1) }, (_, at) => text.slice(at, at + RUN));
}

export function heldTexts(texts: readonly string[]): HeldTexts {
  const held = texts.map(comparable).filter(Boolean);
  return { texts: held, runs: new Set(held.flatMap(runsOf)) };
}

export function addHeldTexts(to: HeldTexts, more: HeldTexts) {
  to.texts.push(...more.texts);
  for (const run of more.runs) to.runs.add(run);
}

/** True when the groups of texts together have all of `whole`, which is a `comparable` text. */
export function holdsWhole(whole: string, groups: readonly HeldTexts[]): boolean {
  if (!whole) return false;
  const texts = groups.flatMap((group) => group.texts);
  const short = texts.filter((text) => text.length < RUN);
  const heldFrom = (at: number) => {
    const run = whole.slice(at, at + RUN);
    if (groups.some(({ runs }) => runs.has(run))) return RUN;
    return short.reduce((longest, text) => (text.length > longest && run.startsWith(text) ? text.length : longest), 0);
  };
  // Everything before `end` is held; `pieces` letters of it only as short pieces.
  let end = 0;
  let pieces = 0;
  const closeGap = (to: number) => {
    if (to <= end) return true;
    pieces += to - end;
    return to - end < RUN && texts.some((text) => text.includes(whole.slice(end, to)));
  };
  for (let at = 0; at < whole.length; at++) {
    // Most papers are ruled out here, a few characters in.
    if (at - end >= RUN) return false;
    const length = heldFrom(at);
    if (!length) continue;
    if (!closeGap(at)) return false;
    end = Math.max(end, at + length);
  }
  if (!closeGap(whole.length)) return false;

  const runs = new Set(runsOf(whole));
  const holding = texts.filter((text) => (text.length < RUN ? whole.includes(text) : runsOf(text).some((run) => runs.has(run))));
  return holding.reduce((sum, text) => sum + text.length, pieces) >= whole.length;
}
