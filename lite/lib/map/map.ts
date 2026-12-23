/**
 * An evidence map built from one root paper with judged or keyword-only
 * evidence links (lite PRD L-4 and L-6).
 *
 * - Evidence comes only from the other ready papers in the collection; the
 *   root paper is never a source for its own claims (L-4).
 * - Every judged link carries a quote that is verified word for word against
 *   the stored extracted text of its source paper (L-6 quote rule). A judged
 *   link whose quote cannot be found there is suppressed and recorded as a
 *   diagnosable failure; the unsupported judgment is not shown.
 * - Agree and Disagree choices are stored on the map, keyed by claim and
 *   source paper, so they survive reloads and are preserved when re-checking
 *   for evidence. A removed link stays removed across re-checks.
 * - Re-checking ("Find evidence") reads the current collection, so papers
 *   added after the map was built can add evidence. Keyword-only results stay
 *   "Related, not judged": they never gain a relation.
 *
 * Nothing here touches storage; the caller reads the collection and saves the
 * returned map, which keeps this logic testable on its own.
 */
import { findRelated, judgeRelated, type RelatedLink, type SearchPaper } from "../model/discovery";
import type { Judgment, Relation } from "../model/judgment";
import type { Claim } from "../collection/records";

export const MAP_SCHEMA_VERSION = 1;
/** How many claims are preselected when a paper is first chosen (L-4: the first ones). */
export const PRESELECTED_CLAIMS = 3;
/** At most this many evidence links are kept per claim (fresh results first). */
export const MAX_LINKS_PER_CLAIM = 12;
/** Stored suppression records are capped, so a map can never grow without bound. */
export const MAX_FAILURES = 50;

export type Review = "agree" | "disagree";

export type MapJudgedLink = {
  kind: "judged";
  key: string;
  claimId: string;
  paperId: string;
  title: string;
  relation: Relation;
  quote: string;
  reason: string;
};

export type MapKeywordLink = {
  kind: "related";
  key: string;
  claimId: string;
  paperId: string;
  title: string;
  passage: string;
};

export type MapLink = MapJudgedLink | MapKeywordLink;

/** A suppressed judgment. It never carries the relation, quote or reason it could not verify. */
export type MapFailure = {
  key: string;
  claimId: string;
  paperId: string;
  reason: "quote-not-found" | "source-missing";
};

export type PaperMap = {
  schemaVersion: number;
  id: string;
  rootPaperId: string;
  rootTitle: string;
  /** All claims offered for this paper, so the checkboxes keep their labels across reloads. */
  claims: Claim[];
  /** The claims the user selected to map. */
  claimIds: string[];
  links: MapLink[];
  /** Agree/Disagree choices by `claimId|paperId`. */
  reviews: Record<string, Review>;
  /** Review keys whose link the user removed; a re-check never adds them back. */
  removed: string[];
  /** Judgments that were suppressed because their quote could not be verified against the stored text. */
  failures: MapFailure[];
  builtAt: string;
};

export type Judge = (claim: string, passage: string, signal: AbortSignal) => Promise<Judgment>;
/** The stored extracted text of a paper, or null when it is not kept. */
export type TextSource = (paperId: string) => Promise<string | null>;
export type ClaimEvidence = { links: MapLink[]; failures: MapFailure[] };

const RELATIONS = ["Supports", "Contradicts", "Extends", "Background"];

export function reviewKey(claimId: string, paperId: string): string {
  return `${claimId}|${paperId}`;
}

function keywordLink(claim: Claim, link: RelatedLink): MapKeywordLink {
  return {
    kind: "related",
    key: reviewKey(claim.id, link.paperId),
    claimId: claim.id,
    paperId: link.paperId,
    title: link.title,
    passage: link.passage,
  };
}

function judgedLink(claim: Claim, link: { paperId: string; title: string; relation: Relation; quote: string; reason: string }): MapJudgedLink {
  return {
    kind: "judged",
    key: reviewKey(claim.id, link.paperId),
    claimId: claim.id,
    paperId: link.paperId,
    title: link.title,
    relation: link.relation,
    quote: link.quote,
    reason: link.reason,
  };
}

/**
 * Verifies a judged link against the stored extracted text of its source.
 * Returns the link when the quote is word for word in the text; otherwise it
 * is dropped and a diagnosable failure is recorded. The judgment itself is
 * never exposed through the failure.
 */
async function verifyJudged(
  link: MapJudgedLink,
  failures: MapFailure[],
  textOf: TextSource,
): Promise<MapJudgedLink | null> {
  let text: string | null = null;
  try {
    text = await textOf(link.paperId);
  } catch {
    text = null;
  }
  if (text === null) {
    failures.push({ key: link.key, claimId: link.claimId, paperId: link.paperId, reason: "source-missing" });
    return null;
  }
  if (!text.includes(link.quote)) {
    failures.push({ key: link.key, claimId: link.claimId, paperId: link.paperId, reason: "quote-not-found" });
    return null;
  }
  return link;
}

/**
 * The evidence for one claim. `candidates` are the keyword matches from the
 * current collection (already excluding the root paper). With a judge, each
 * candidate that yields a verified judgment becomes a judged link; every
 * other candidate stays a keyword link. Without a judge, fresh results are
 * keyword-only, and an earlier judged link survives only while its quote
 * still verifies word for word.
 */
export async function buildClaimEvidence(
  claim: Claim,
  candidates: readonly RelatedLink[],
  judge: Judge | null | undefined,
  textOf: TextSource,
  signal: AbortSignal,
  oldLinks: readonly MapLink[] = [],
): Promise<ClaimEvidence> {
  const links: MapLink[] = [];
  const failures: MapFailure[] = [];

  const oldJudgedByKey = new Map<string, MapJudgedLink>();
  for (const link of oldLinks) {
    if (link.kind === "judged" && link.claimId === claim.id) oldJudgedByKey.set(link.key, link);
  }

  let fresh: { link: MapLink; judged: boolean }[];
  if (!judge) {
    fresh = candidates.map((link) => ({ link: keywordLink(claim, link), judged: false }));
  } else {
    const { links: judgedCandidates, quoteMismatches } = await judgeRelated(claim.text, candidates, judge, signal);
    fresh = judgedCandidates.map((link) =>
      link.kind === "judged" ? { link: judgedLink(claim, link), judged: true } : { link: keywordLink(claim, link), judged: false },
    );
    // A fresh judgment whose quote the real parser could not verify (the
    // sanitized `quote-not-found` code travels through the model worker and
    // discovery) earns only its keyword association plus a diagnosable
    // failure; the unsupported relation, quote and reason stay out of the map.
    for (const mismatch of quoteMismatches) {
      failures.push({ key: reviewKey(claim.id, mismatch.paperId), claimId: claim.id, paperId: mismatch.paperId, reason: "quote-not-found" });
    }
  }

  // Suppress judged results whose quote is not word for word in the stored text.
  const freshByKey = new Map<string, { link: MapLink; judged: boolean }>();
  for (const entry of fresh) {
    const { link } = entry;
    if (link.kind === "judged") {
      const verified = await verifyJudged(link, failures, textOf);
      if (!verified) {
        // The unsupported judgment is not shown, and it does not silently
        // reappear as a keyword match: the candidate earns no link this round.
        continue;
      }
      freshByKey.set(link.key, { link: verified, judged: true });
    } else {
      freshByKey.set(link.key, entry);
    }
  }

  for (const entry of freshByKey.values()) {
    const old = oldJudgedByKey.get(entry.link.key) ?? null;
    oldJudgedByKey.delete(entry.link.key);
    // A fresh verified judgment replaces an earlier one; an earlier verified
    // judgment is not downgraded to a fresh keyword match, and it still has to
    // verify against the stored text this time.
    if (old && !entry.judged) {
      links.push((await verifyJudged(old, failures, textOf)) ? old : entry.link);
    } else {
      links.push(entry.link);
    }
  }

  // Earlier judged links whose paper is no longer in the candidate list (for
  // example pushed out by newly added papers) are still kept — but only while
  // their quote verifies, so the map never keeps an uncheckable judgment.
  for (const old of oldJudgedByKey.values()) {
    const verified = await verifyJudged(old, failures, textOf);
    if (verified) links.push(verified);
    if (links.length >= MAX_LINKS_PER_CLAIM) break;
  }

  if (links.length > MAX_LINKS_PER_CLAIM) links.length = MAX_LINKS_PER_CLAIM;
  return { links, failures };
}

/**
 * Re-checks a map against the current collection and merges the result with
 * what is already on it: review choices and removals are kept, new papers can
 * add links, and suppression records accumulate (deduplicated, capped).
 * A claim's removed candidates are excluded before the ranking cap is
 * applied, so a paper that was crowded out by removed matches can appear.
 */
export async function recheckMap(map: PaperMap, args: {
  papers: readonly SearchPaper[];
  textOf: TextSource;
  judge: Judge | null | undefined;
  signal: AbortSignal;
  now: () => Date;
}): Promise<PaperMap> {
  const { papers, textOf, judge, signal, now } = args;
  const links: MapLink[] = [];
  const failures: MapFailure[] = [...map.failures];
  const removed = new Set(map.removed);

  for (const claimId of map.claimIds) {
    const claim = map.claims.find((candidate) => candidate.id === claimId);
    if (!claim) continue;
    signal.throwIfAborted();
    const removedPaperIds = new Set(
      map.removed.flatMap((key) => {
        const separator = key.indexOf("|");
        return separator >= 0 && key.slice(0, separator) === claim.id ? [key.slice(separator + 1)] : [];
      }),
    );
    const candidates = findRelated(
      claim.text,
      papers.filter((paper) => paper.id !== map.rootPaperId && !removedPaperIds.has(paper.id)),
      map.rootPaperId,
    );
    const evidence = await buildClaimEvidence(
      claim,
      candidates,
      judge,
      textOf,
      signal,
      map.links.filter((link) => link.claimId === claimId),
    );
    for (const link of evidence.links) {
      if (!removed.has(link.key)) links.push(link);
    }
    for (const failure of evidence.failures) {
      const same = ({ key, reason }: MapFailure) => key === failure.key && reason === failure.reason;
      if (!failures.some(same)) failures.push(failure);
    }
  }

  return {
    ...map,
    reviews: { ...map.reviews },
    removed: [...removed],
    failures: failures.length > MAX_FAILURES ? failures.slice(failures.length - MAX_FAILURES) : failures,
    links,
    builtAt: now().toISOString(),
  };
}

/**
 * Verifies a map reopened from storage before it is shown again: every judged
 * link's quote is checked against the text currently stored for its source, a
 * stale quote is suppressed with its diagnosable failure, and keyword links,
 * review choices and removals are kept untouched.
 */
export async function verifySavedMap(
  map: PaperMap,
  textOf: TextSource,
): Promise<{ map: PaperMap; hidden: number }> {
  const failures: MapFailure[] = [];
  const links: MapLink[] = [];
  let hidden = 0;
  for (const link of map.links) {
    if (link.kind === "judged") {
      const verified = await verifyJudged(link, failures, textOf);
      if (verified) links.push(verified);
      else hidden++;
    } else {
      links.push(link);
    }
  }
  // Record the new failures alongside the stored ones, deduplicated and capped.
  const merged = [...map.failures];
  for (const failure of failures) {
    const same = ({ key, reason }: MapFailure) => key === failure.key && reason === failure.reason;
    if (!merged.some(same)) merged.push(failure);
  }
  return {
    map: {
      ...map,
      links,
      failures: merged.length > MAX_FAILURES ? merged.slice(merged.length - MAX_FAILURES) : merged,
    },
    hidden,
  };
}

/** True for a well-formed map read back from storage; anything else is dropped, never guessed at. */
export function isPaperMap(value: unknown): value is PaperMap {
  if (!value || typeof value !== "object") return false;
  const map = value as Record<string, unknown>;
  return (
    typeof map.id === "string" &&
    typeof map.rootPaperId === "string" &&
    typeof map.rootTitle === "string" &&
    typeof map.builtAt === "string" &&
    map.schemaVersion === MAP_SCHEMA_VERSION &&
    Array.isArray(map.claims) &&
    map.claims.every(
      (claim) => !!claim && typeof claim === "object" && typeof (claim as Claim).id === "string" && typeof (claim as Claim).text === "string",
    ) &&
    Array.isArray(map.claimIds) &&
    map.claimIds.every((id) => typeof id === "string") &&
    Array.isArray(map.links) &&
    map.links.every((link) => !!link && typeof link === "object" && isMapLink(link)) &&
    !!map.reviews &&
    typeof map.reviews === "object" &&
    !Array.isArray(map.reviews) &&
    Object.values(map.reviews).every((review) => review === "agree" || review === "disagree") &&
    Array.isArray(map.removed) &&
    map.removed.every((key) => typeof key === "string") &&
    Array.isArray(map.failures) &&
    map.failures.every(
      (failure) =>
        !!failure && typeof failure === "object" &&
        typeof (failure as MapFailure).key === "string" &&
        typeof (failure as MapFailure).claimId === "string" &&
        typeof (failure as MapFailure).paperId === "string" &&
        ["quote-not-found", "source-missing"].includes((failure as MapFailure).reason),
    )
  );
}

function isMapLink(value: unknown): value is MapLink {
  if (!value || typeof value !== "object") return false;
  const link = value as Record<string, unknown>;
  if (typeof link.key !== "string" || typeof link.claimId !== "string" || typeof link.paperId !== "string"
    || typeof link.title !== "string") return false;
  if (link.kind === "judged") {
    return (
      RELATIONS.includes(link.relation as string) &&
      typeof link.quote === "string" &&
      typeof link.reason === "string"
    );
  }
  return link.kind === "related" && typeof link.passage === "string";
}
