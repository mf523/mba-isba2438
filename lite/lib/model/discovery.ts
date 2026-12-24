import type { Judgment } from "./judgment";
import type { Claim, ClaimsSource } from "../collection/records";

/**
 * A paper as the search and map panels see it: its stored title and text, and
 * — when it was read on a build that stores claims — the claims it offers for
 * a map with how they were read. `claims`/`claimsSource` are absent for papers
 * saved before claims were stored.
 */
export type SearchPaper = {
  id: string;
  title: string;
  text: string;
  claims?: Claim[];
  claimsSource?: ClaimsSource;
  /** The hash of the PDF's contents, which finds the paper of a map file again. */
  fingerprint?: string | null;
};
export type RelatedLink = { kind: "related"; paperId: string; title: string; passage: string };
export type EvidenceLink = RelatedLink | (Omit<RelatedLink, "kind"> & Extract<Judgment, { kind: "judged" }>);

export const RELATED_LABEL = "Related, not judged";
export const MAX_CLAIM_LENGTH = 500;
const PASSAGE_LENGTH = 2_400;
const PASSAGE_OVERLAP = 160;
const MAX_RESULTS = 8;
const COMMON_WORDS = new Set("about also among and are because been being but can could does each for from had has have how into its may more most much must only other our over should some than that the their them then there these they this those through under use used using was were what when where which who will with would you your".split(" "));

function terms(text: string): Set<string> {
  const words = text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.filter((word) => word.length >= 2 && !COMMON_WORDS.has(word)));
}

export function findRelated(claim: string, papers: readonly SearchPaper[], sourcePaperId?: string): RelatedLink[] {
  const query = terms(claim);
  if (!query.size) return [];

  function overlap(text: string) {
    return [...terms(text)].filter((term) => query.has(term)).length;
  }

  return papers
    .filter(({ id }) => id !== sourcePaperId)
    .map(({ id, title, text }) => {
      let passage = "";
      let bestScore = 0;
      for (let offset = 0; offset < text.length; offset += PASSAGE_LENGTH - PASSAGE_OVERLAP) {
        const window = text.slice(offset, offset + PASSAGE_LENGTH);
        const score = overlap(window);
        if (score > bestScore) {
          bestScore = score;
          passage = window;
        }
      }
      return {
        link: { kind: "related" as const, paperId: id, title, passage },
        score: bestScore + overlap(title),
      };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.link.title.localeCompare(b.link.title))
    .slice(0, MAX_RESULTS)
    .map(({ link }) => link);
}

export async function judgeRelated(
  claim: string,
  candidates: readonly RelatedLink[],
  judge: (claim: string, passage: string, signal: AbortSignal) => Promise<Judgment>,
  signal: AbortSignal,
): Promise<{ links: EvidenceLink[]; unverified: number; quoteMismatches: RelatedLink[] }> {
  const links: EvidenceLink[] = [];
  const quoteMismatches: RelatedLink[] = [];
  let unverified = 0;

  for (const candidate of candidates) {
    signal.throwIfAborted();

    let result: Judgment = { kind: "unverified" };
    if (candidate.passage && claim.length <= MAX_CLAIM_LENGTH) {
      try {
        result = await judge(claim, candidate.passage, signal);
      } catch {
        // The rejected attempt conveys no evidence about the relation.
      }
    }

    if (result.kind === "judged" && result.quote.trim() && candidate.passage.includes(result.quote)) {
      links.push({ ...candidate, ...result });
    } else if (result.kind !== "unrelated") {
      // The candidate keeps its keyword association (Related, not judged). A
      // fresh judgment whose quote the parser could not verify is reported
      // separately so the map can record the mismatch; only the sanitized
      // code arrives here, never the unsupported relation, quote or reason.
      links.push(candidate);
      if (result.kind === "unverified" && result.reason === "quote-not-found") quoteMismatches.push(candidate);
      unverified++;
    }
  }

  return { links, unverified, quoteMismatches };
}
