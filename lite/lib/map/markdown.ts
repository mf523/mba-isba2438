/**
 * Export Markdown (lite PRD L-8): the same content, in the same order and
 * layout, as the full edition's export (src/app/api/v1/maps/[id]/export). A
 * unit test runs both on the same map and compares the text.
 *
 * Two things differ, because Lite's data differs: a keyword match is labelled
 * "Related, not judged" as everywhere in Lite, and there is no strength score
 * or arXiv number, which Lite does not have.
 */
import { RELATED_LABEL } from "../model/discovery";
import { isFromPaper, mapTitle, type SavedMap } from "./content";
import { excerptOf } from "./excerpt";
import type { MapLink, Review } from "./map";

/** The full edition's note on a link that was found by keyword only (src/lib/evidence.ts). */
const NOT_JUDGED_NOTE = "Related paper only. Support or contradiction has not been established.";
/** The full edition keeps at most this much of a keyword match. */
const MATCH_CHARACTERS = 500;

const REVIEW_STATE: Record<Review, string> = { agree: "VERIFIED", disagree: "REJECTED" };

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Every line of a quote is marked, so a quote with line breaks stays one quote, word for word. */
function quoted(text: string): string[] {
  return text.split(/\r\n|\r|\n/).map((line) => `  > ${line}`);
}

function linkLines(link: MapLink, claim: string, review: Review | undefined): string[] {
  const relation = link.kind === "judged" ? link.relation.toUpperCase() : RELATED_LABEL;
  const state = review ? REVIEW_STATE[review] : "UNREVIEWED";
  return [
    `- **${relation}** — [${state}] ${oneLine(link.title) || "Untitled"}`,
    ...quoted(link.kind === "judged" ? link.quote : excerptOf(link, claim, MATCH_CHARACTERS)),
    `  ${link.kind === "judged" ? oneLine(link.reason) : NOT_JUDGED_NOTE}`,
  ];
}

/** The map as a Markdown document. The caller checks its quotes first (`verifyMapLinks`). */
export function mapMarkdown(map: SavedMap): string {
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
    for (const link of links) lines.push(...linkLines(link, claim.text, map.reviews[link.key]));
    lines.push("");
  }
  return lines.join("\n");
}
