/**
 * Export Markdown (lite PRD L-8): the same content, in the same order and
 * layout, as the full edition's export (src/app/api/v1/maps/[id]/export). A
 * unit test runs both on the same map and compares the text.
 *
 * Three things differ: a keyword match is labelled "Related, not judged" as
 * everywhere in Lite; there is no strength score or arXiv number, which Lite
 * does not have; and every line of a quote with line breaks is marked as part
 * of the quote. A keyword match quotes the same sentence of the paper as the
 * full edition, and none when no sentence has a word of the claim. When the
 * paper of a map from a file is not in the collection, there is only the
 * excerpt that the file holds. What the file withheld is named as such.
 */
import { RELATED_LABEL } from "../model/discovery";
import { isFromPaper, mapTitle, type SavedMap } from "./content";
import { excerptOf, matchingSentence } from "./excerpt";
import type { MapKeywordLink, MapLink, Review } from "./map";
import { MATCH_WITHHELD, QUOTE_WITHHELD, REASON_WITHHELD } from "./withheld";

/** The full edition's note on a link that was found by keyword only (src/lib/evidence.ts). */
const NOT_JUDGED_NOTE = "Related paper only. Support or contradiction has not been established.";
/** The longest part of a passage that is exported when the paper is not here. */
const MATCH_CHARACTERS = 500;

const REVIEW_STATE: Record<Review, string> = { agree: "VERIFIED", disagree: "REJECTED" };

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Every line of a quote is marked, so a quote with line breaks stays one quote, word for word. */
function quoted(text: string): string[] {
  return text.split(/\r\n|\r|\n/).map((line) => `  > ${line}`);
}

function matchText(link: MapKeywordLink, claim: string, paperText: string | undefined): string {
  if (paperText !== undefined) return matchingSentence(claim, paperText);
  return (link.fromFile ? "" : matchingSentence(claim, link.passage)) || excerptOf(link, claim, MATCH_CHARACTERS);
}

/** The quote of a link, or a line that says why there is none. */
function quoteLines(link: MapLink, claim: string, paperText: string | undefined): string[] {
  if (link.kind === "judged") return link.withheld?.quote ? [`  _${QUOTE_WITHHELD}_`] : quoted(link.quote);
  if (link.fromFile && !link.passage && paperText === undefined) return [`  _${MATCH_WITHHELD}_`];
  return quoted(matchText(link, claim, paperText));
}

function linkLines(link: MapLink, claim: string, review: Review | undefined, paperText: string | undefined): string[] {
  const relation = link.kind === "judged" ? link.relation.toUpperCase() : RELATED_LABEL;
  const state = review ? REVIEW_STATE[review] : "UNREVIEWED";
  return [
    `- **${relation}** — [${state}] ${oneLine(link.title) || "Untitled"}`,
    ...quoteLines(link, claim, paperText),
    `  ${link.kind !== "judged" ? NOT_JUDGED_NOTE : link.withheld?.reason ? `_${REASON_WITHHELD}_` : oneLine(link.reason)}`,
  ];
}

/** The map as a Markdown document. `papers` are the ones in the collection. The caller checks its quotes first (`verifyMapLinks`). */
export function mapMarkdown(map: SavedMap, papers: readonly { id: string; text: string }[]): string {
  const texts = new Map(papers.map((paper) => [paper.id, paper.text]));
  const claims = isFromPaper(map)
    ? map.claimIds.flatMap((id) => map.claims.find((claim) => claim.id === id) ?? [])
    : [{ id: map.claimId, text: map.claimText }];
  const lines = [
    `# ${oneLine(mapTitle(map))}`,
    "",
    ...(isFromPaper(map) ? [] : [`**Root claim:** ${oneLine(map.claimText)}`, ""]),
    "## Literature review scaffold",
    "",
  ];
  for (const claim of claims) {
    lines.push(`### ${oneLine(claim.text)}`, "");
    const links = map.links.filter((link) => link.claimId === claim.id);
    if (links.length === 0) {
      lines.push("_No evidence linked yet._", "");
      continue;
    }
    for (const link of links) lines.push(...linkLines(link, claim.text, map.reviews[link.key], texts.get(link.paperId)));
    lines.push("");
  }
  return lines.join("\n");
}
