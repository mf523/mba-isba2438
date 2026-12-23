import type { MapKeywordLink } from "./map";

/** Words the full edition does not match on (src/lib/evidence-assessment.ts). */
const STOP_WORDS = new Set([
  "about", "above", "after", "again", "against", "because", "before", "below", "between", "both",
  "cannot", "could", "does", "doing", "down", "during", "each", "few", "from", "further", "had",
  "has", "have", "having", "into", "itself", "just", "more", "most", "only", "other", "over",
  "same", "should", "some", "such", "than", "that", "their", "them", "then", "there", "these",
  "they", "this", "those", "through", "under", "until", "very", "what", "when", "where", "which",
  "while", "with", "would", "your",
]);
/** The full edition keeps at most this much of a sentence. */
const MAX_SENTENCE_CHARACTERS = 500;

/**
 * What the full edition quotes for a keyword match: the first sentence of the
 * paper that has a significant word of the claim, or "" when there is none.
 * The rule is the one in `assessEvidenceLinks` (src/lib/evidence-assessment.ts),
 * which Lite cannot import because it comes with the server's model client; a
 * unit test compares the two.
 */
export function matchingSentence(claim: string, text: string): string {
  const words = claim.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 4 && !STOP_WORDS.has(word));
  const sentence = text.split(/(?<=[.!?])\s+/).find((candidate) => {
    const lower = candidate.toLowerCase();
    return words.some((word) => lower.includes(word));
  });
  return (sentence ?? "").slice(0, MAX_SENTENCE_CHARACTERS);
}

/**
 * The part of a keyword match that a map file carries, and an export when the
 * paper is not here: at most `limit` characters around the first word it
 * shares with the claim, and never more than half of the passage. The passage
 * kept in this browser has up to 2,400 characters, which can be a whole short paper, and a
 * file must never carry that (lite PRD L-8). A match that came with a map file
 * is such an excerpt already, so it is not cut again.
 */
export function excerptOf(link: MapKeywordLink, claim: string, limit: number): string {
  const text = link.passage.trim();
  if (link.fromFile && text.length <= limit + 2) return text;
  const length = Math.min(limit, Math.floor(text.length / 2));
  const words = claim.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [];
  const lower = text.toLowerCase();
  const hits = words.map((word) => lower.indexOf(word)).filter((at) => at >= 0);
  const first = hits.length ? Math.min(...hits) : 0;
  let start = Math.max(0, Math.min(first - Math.floor(length / 4), text.length - length));
  let end = start + length;
  // Whole words only, where the passage has spaces to cut at.
  const nextSpace = text.slice(start, first).search(/\s/);
  if (start > 0 && nextSpace >= 0) start += nextSpace + 1;
  const lastSpace = text.slice(start, end).search(/\s\S*$/);
  if (end < text.length && lastSpace > 0) end = start + lastSpace;
  return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}…`;
}
