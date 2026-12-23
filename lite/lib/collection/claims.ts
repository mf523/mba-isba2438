/**
 * Claims offered for a map come only from a paper's abstract and introduction
 * (lite PRD L-3) and are computed from the extracted text already kept in this
 * browser; nothing new is stored and nothing leaves the machine.
 *
 * The PDF text is plain, unwrapped lines, so section headings are matched on
 * lines: a line that starts with the heading word (optionally numbered, such
 * as "1. Introduction"), or an "Abstract:" line whose abstract starts on that
 * same line. Claims are offered only from sections the parser can identify —
 * unidentified text (a body that starts at "Materials and Methods", say,
 * or anything after an unnumbered heading) is never offered as claims.
 */
import type { Claim } from "./records";

/** At most this many claims are offered per paper. */
export const MAX_OFFERED_CLAIMS = 12;
/** A claim is a full sentence, not a heading or a fragment. */
export const MIN_CLAIM_CHARACTERS = 40;
export const MAX_CLAIM_CHARACTERS = 400;

const MAX_REGION_CHARACTERS = 3_000;

/**
 * A line that only names the section ("Abstract", "Abstract."). Text after the
 * word no longer matches: a body sentence that merely begins with the word
 * "Abstract" is prose, not the section heading.
 */
const ABSTRACT_HEADING_LINE = /^\s*(?:a\s*b\s*s\s*t\s*r\s*a\s*c\s*t|abstract)\s*[:.;\-–—]?\s*$/i;
/** The abstract set on its heading line: an explicit separator, then the text ("Abstract: …"). */
const ABSTRACT_INLINE_LINE = /^\s*(?:a\s*b\s*s\s*t\s*r\s*a\s*c\s*t|abstract)\b\s*[:.;\-–—]\s*(.*)$/i;
const INTRODUCTION_LINE = /^\s*(?:(?:\d+(?:\.\d+)*|[ivxlc]+)[.(\d]*\s*)?introduction\b.{0,60}\s*$/i;
/** A heading that ends the region being read: the next numbered section, or a trailing front-matter heading. */
const NEXT_SECTION_LINE =
  /^\s*(?:(?:\d+(?:\.\d+)*[\s.)]*|[ivxlc]+[.)]\s+)[A-Z]|related\s+works?|background|methods?\b|materials\s+and\s+methods|experimental|results?\b|discussion|conclusions?|approach|overview|keywords?\b|index\s+terms|references|acknowledg\w*|summary)/i;

/** A short capitalised line without terminal punctuation is a heading or title, not part of a sentence; a fragment that starts with a lower-case letter or "(" belongs to the previous sentence ("e.g.", "et al."). */
export function sentencesOf(region: string): string[] {
  const flows: string[] = [];
  let buffer = "";
  for (const raw of region.replace(/[\r\f]+/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      if (buffer) flows.push(buffer);
      buffer = "";
      continue;
    }
    if (isHeadingLine(line)) {
      if (buffer) flows.push(buffer);
      buffer = "";
      flows.push(line);
    } else {
      buffer = buffer ? `${buffer} ${line}` : line;
    }
  }
  if (buffer) flows.push(buffer);

  const sentences: string[] = [];
  for (const flow of flows) {
    for (const part of flow.match(/[^.!?]+[.!?]+[")\]]?\s*/g) ?? []) {
      const sentence = part.trim();
      if (!sentence) continue;
      if (sentences.length && /^[a-z(]/.test(sentence)) sentences[sentences.length - 1] += ` ${sentence}`;
      else sentences.push(sentence);
    }
  }
  return sentences;
}

/** A short stable id, so the same claim keeps its id (and its review choices) across reloads and re-checks. */
export function claimId(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((((hash << 5) + hash) >>> 0) + text.charCodeAt(i)) >>> 0;
  return `claim-${hash.toString(36)}`;
}

/** A short capitalised line without terminal punctuation reads as a heading or title, not prose. */
function isHeadingLine(line: string): boolean {
  return line.length > 0 && line.length <= 60 && /^[A-Z0-9]/.test(line) && !/[.!?]["')\]]?$/.test(line);
}

function isClaim(sentence: string): boolean {
  // Headings and author lists are short or capitalised; a claim is a written sentence.
  return (
    sentence.length >= MIN_CLAIM_CHARACTERS &&
    sentence.length <= MAX_CLAIM_CHARACTERS &&
    /\p{L}/u.test(sentence) &&
    /\p{Ll}/u.test(sentence)
  );
}

/** Where a section starts: the heading line, plus its inline text when the abstract starts there. */
type SectionStart = { line: number; inline: string };

function findSection(all: string[], heading: RegExp, inline: RegExp | null): SectionStart | null {
  for (let i = 0; i < all.length; i++) {
    const line = all[i] ?? "";
    // An explicit separator is required before inline abstract text
    // ("Abstract: …"), and any text after the separator is kept — including a
    // short one-sentence abstract. A heading without text ("Abstract") just
    // starts the section; decoration with extra words matches neither.
    const onLine = inline ? inline.exec(line)?.[1]?.trim() : null;
    if (onLine) return { line: i, inline: onLine };
    if (heading.test(line)) return { line: i, inline: "" };
  }
  return null;
}

/** The sentences between a heading line (exclusive) and the first line that matches `end` or the size cap. */
function after(all: string[], startLine: number, end: (line: string) => boolean, inline = ""): string {
  let region = inline ? `${inline}\n` : "";
  for (let i = startLine + 1; i < all.length; i++) {
    if (end(all[i])) break;
    region += all[i] + "\n";
    if (region.length >= MAX_REGION_CHARACTERS) break;
  }
  return region;
}

/**
 * The next numbered or unnumbered section heading ends a region being read. The
 * heading may carry terminal punctuation ("Empirical evaluation."): a line that
 * is capitalised and shorter than a complete claim sentence reads as a
 * punctuated heading, while a longer line that ends at a sentence boundary is
 * prose and stays in the region.
 */
function endsWithHeading(line: string): boolean {
  const trimmed = line.trim();
  return NEXT_SECTION_LINE.test(trimmed) || isHeadingLine(trimmed) || isPunctuatedHeading(trimmed);
}

/** A short capitalised line with terminal punctuation is a heading, not a complete sentence. */
function isPunctuatedHeading(line: string): boolean {
  return (
    line.length >= 1 &&
    line.length < MIN_CLAIM_CHARACTERS &&
    /^[A-Z0-9]/.test(line) &&
    /[.!?]["')\]]?$/.test(line)
  );
}

/**
 * The claims of one paper: sentences from its abstract and introduction, in
 * reading order, at most MAX_OFFERED_CLAIMS of them, deduplicated. Only
 * sections this parser identifies are offered: text with no abstract or
 * introduction heading (body text the parser cannot place) offers no claims.
 */
export function extractClaims(text: string): Claim[] {
  if (!text || text.length < MIN_CLAIM_CHARACTERS) return [];
  const all = text.split("\n");
  const abstract = findSection(all, ABSTRACT_HEADING_LINE, ABSTRACT_INLINE_LINE);
  const introduction = findSection(all, INTRODUCTION_LINE, null);
  if (!abstract && !introduction) return [];

  let sentences: string[];
  if (abstract) {
    const abstractRegion = after(
      all,
      abstract.line,
      (line) => INTRODUCTION_LINE.test(line) || endsWithHeading(line),
      abstract.inline,
    );
    const introRegion = introduction ? after(all, introduction.line, endsWithHeading) : "";
    sentences = [...sentencesOf(abstractRegion), ...sentencesOf(introRegion)];
  } else {
    sentences = sentencesOf(after(all, introduction!.line, endsWithHeading));
  }

  const claims: Claim[] = [];
  const seen = new Set<string>();
  for (const sentence of sentences.filter(isClaim)) {
    const key = sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    claims.push({ id: claimId(sentence), text: sentence });
    if (claims.length >= MAX_OFFERED_CLAIMS) break;
  }
  return claims;
}
