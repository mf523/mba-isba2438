/**
 * Claims offered for a map come only from a paper's abstract and introduction
 * (lite PRD L-3) and are computed from the extracted text already kept in this
 * browser; nothing new is stored and nothing leaves the machine.
 *
 * The PDF text is plain, unwrapped lines, so section headings are matched on
 * lines: a line that starts with the heading word (optionally numbered, such
 * as "1. Introduction"). When a paper has no recognisable headings, the lead
 * region (the front of the text, where abstract and introduction live in
 * research papers) is used instead; sentences that are not claims — headings,
 * author lines, fragments — are filtered out.
 */
import type { Claim } from "./records";

/** At most this many claims are offered per paper. */
export const MAX_OFFERED_CLAIMS = 12;
/** A claim is a full sentence, not a heading or a fragment. */
export const MIN_CLAIM_CHARACTERS = 40;
export const MAX_CLAIM_CHARACTERS = 400;

/** How much of the front of a paper counts as abstract + introduction when it has no headings. */
const LEAD_REGION_CHARACTERS = 2_000;
const MAX_REGION_CHARACTERS = 3_000;

const ABSTRACT_LINE = /^\s*(?:a\s*b\s*s\s*t\s*r\s*a\s*c\s*t|abstract)\b.{0,60}\s*$/i;
const INTRODUCTION_LINE = /^\s*(?:(?:\d+(?:\.\d+)*|[ivxlc]+)[.(\d]*\s*)?introduction\b.{0,60}\s*$/i;
/** A heading that ends the region being read: the next numbered section, or a trailing front-matter heading. */
const NEXT_SECTION_LINE =
  /^\s*(?:(?:\d+(?:\.\d+)*[\s.)]*|[ivxlc]+[.)]\s+)[A-Z]|related\s+works?|background|methods?\b|materials\s+and\s+methods|experimental|results?\b|discussion|conclusions?|approach|overview|keywords?\b|index\s+terms|references|acknowledg\w*|summary)/i;

/** Sentence splitting: a short capitalised line without terminal punctuation is a heading or title, not part of a sentence; a fragment that starts with a lower-case letter or "(" belongs to the previous sentence ("e.g.", "et al."). */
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
    const headingish = line.length <= 60 && /^[A-Z0-9]/.test(line) && !/[.!?]["')\]]?$/.test(line);
    if (headingish) {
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

function isClaim(sentence: string): boolean {
  // Headings and author lists are short or capitalised; a claim is a written sentence.
  return (
    sentence.length >= MIN_CLAIM_CHARACTERS &&
    sentence.length <= MAX_CLAIM_CHARACTERS &&
    /\p{L}/u.test(sentence) &&
    /\p{Ll}/u.test(sentence)
  );
}

/** The sentences between a heading line (exclusive) and the first line that matches `end` or the size cap. */
function after(all: string[], startLine: number, end: (line: string) => boolean): string {
  let region = "";
  for (let i = startLine + 1; i < all.length; i++) {
    if (end(all[i])) break;
    region += all[i] + "\n";
    if (region.length >= MAX_REGION_CHARACTERS) break;
  }
  return region;
}

/**
 * The claims of one paper: sentences from its abstract and introduction, in
 * reading order, at most MAX_OFFERED_CLAIMS of them, deduplicated.
 */
export function extractClaims(text: string): Claim[] {
  if (!text || text.length < MIN_CLAIM_CHARACTERS) return [];
  const all = text.split("\n");
  const abstractLine = all.findIndex((line) => ABSTRACT_LINE.test(line));
  const introLine = all.findIndex((line) => INTRODUCTION_LINE.test(line));

  let sentences: string[];
  if (abstractLine < 0 && introLine < 0) {
    // No headings: the lead of the paper stands in for the abstract and introduction.
    sentences = sentencesOf(text.slice(0, LEAD_REGION_CHARACTERS));
  } else {
    const abstract =
      abstractLine >= 0
        ? after(all, abstractLine, (line) => INTRODUCTION_LINE.test(line) || NEXT_SECTION_LINE.test(line))
        : "";
    const intro = introLine >= 0 ? after(all, introLine, (line) => NEXT_SECTION_LINE.test(line)) : "";
    sentences = [...sentencesOf(abstract), ...sentencesOf(intro)];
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
