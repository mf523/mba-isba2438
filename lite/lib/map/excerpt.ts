import type { MapKeywordLink } from "./map";

/**
 * The part of a keyword match that leaves the browser, in an export or a map
 * file: at most `limit` characters around the first word it shares with the
 * claim, and never more than half of the passage. The passage kept in this
 * browser has up to 2,400 characters, which can be a whole short paper, and a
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
