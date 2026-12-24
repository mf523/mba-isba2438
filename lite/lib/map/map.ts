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
import { sha256 } from "../sha256";

export const MAP_SCHEMA_VERSION = 1;
/** A new map id. Every map — from a paper or from the user's own claim — gets one. */
export const NEW_MAP_ID = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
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
  /** See `MapKeywordLink.fromFile`. */
  fromFile?: true;
  /** The map file this link came with does not hold the quote; `quote` is then empty. */
  withheld?: Withheld;
};

/**
 * What a map file leaves out of a judged link, because with it the file would
 * hold the whole text of the paper. The quote is described by its place in the
 * paper's text and its SHA-256 hash, so exactly that quote can be put back once
 * the paper is in the collection.
 */
export type Withheld = { quote: QuotePlace };
export type QuotePlace = { start: number; length: number; hash: string };

export type MapKeywordLink = {
  kind: "related";
  key: string;
  claimId: string;
  paperId: string;
  title: string;
  passage: string;
  /**
   * The link came with a map file (lib/map/map-file.ts), where an empty passage
   * means that the matching text was withheld. Its paper may not be
   * in this collection: the quote is then kept as the file holds it, and the
   * page says that it was not checked here. Once the paper is in the
   * collection, the quote is checked against its text like any other.
   */
  fromFile?: true;
};

export type MapLink = MapJudgedLink | MapKeywordLink;

/** A suppressed judgment. It never carries the relation, quote or reason it could not verify. */
export type MapFailure = {
  key: string;
  claimId: string;
  paperId: string;
  reason: "quote-not-found" | "source-missing";
};

/**
 * A paper that a map from a file refers to. The fingerprint is the hash of the
 * PDF's contents (`PaperRecord.fingerprint`): it finds the same paper again in
 * this collection, where it has another id.
 */
export type MapSource = { id: string; title: string; fingerprint: string | null };

export type PaperMap = {
  schemaVersion: number;
  id: string;
  /** The name the user gave the map; without one, `mapTitle` names it. */
  title?: string;
  /** The papers of a map that was opened from a file. */
  sources?: MapSource[];
  /**
   * Set when the map was opened from a file, afresh each time and in this
   * browser only: a check that began earlier tells by it that the saved map is
   * not the one it began with (`mapGoneSince`). No map file holds it.
   */
  opened?: string;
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

function sameQuote(a: MapJudgedLink, b: MapJudgedLink): boolean {
  if (!a.withheld && !b.withheld) return a.quote === b.quote;
  const hashOf = (link: MapJudgedLink) => link.withheld?.quote.hash ?? sha256(link.quote);
  return hashOf(a) === hashOf(b);
}

/**
 * True when two links under one key say the same, so a choice made on one is a
 * choice on the other: the same relation, quote and reason, or the same
 * matching passage. A quote that a map file withheld is the quote it stands for.
 */
export function sameJudgment(a: MapLink, b: MapLink): boolean {
  if (a.kind === "judged" && b.kind === "judged") {
    return a.relation === b.relation && a.reason === b.reason && sameQuote(a, b);
  }
  return a.kind === "related" && b.kind === "related" && a.passage === b.passage;
}

/** The link with the quote its map file withheld, or null when that quote is not at its place in the text. */
function withQuoteRestored(link: MapJudgedLink, place: QuotePlace, text: string): MapJudgedLink | null {
  const quote = text.slice(place.start, place.start + place.length);
  if (!quote.trim() || sha256(quote) !== place.hash) return null;
  const restored = { ...link, quote };
  delete restored.withheld;
  return restored;
}

/**
 * Verifies a judged link against the stored extracted text of its source.
 * Returns the link when the quote is word for word in the text; otherwise it
 * is dropped and a diagnosable failure is recorded. The judgment itself is
 * never exposed through the failure. A link from a map file whose paper is not
 * in this collection is kept: there is no text here to check it against. A
 * quote that the file withheld is put back from the text, once there is one.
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
  if (text === null && link.fromFile) return link;
  if (text === null) {
    failures.push({ key: link.key, claimId: link.claimId, paperId: link.paperId, reason: "source-missing" });
    return null;
  }
  const place = link.withheld?.quote;
  const verified = place ? withQuoteRestored(link, place, text) : text.includes(link.quote) ? link : null;
  if (!verified) failures.push({ key: link.key, claimId: link.claimId, paperId: link.paperId, reason: "quote-not-found" });
  return verified;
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
      links.push((await verifyJudged(old, failures, textOf)) ?? entry.link);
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
 * The evidence of a set of claims against the current collection, merged with
 * what a map already holds: earlier verified judgments are kept (only while
 * their quotes still verify), review choices and removals are kept, new
 * papers can add links, and suppression records accumulate (deduplicated,
 * capped). A claim's removed candidates are excluded before the ranking cap
 * is applied, so a paper that was crowded out by removed matches can appear.
 *
 * The root paper of a map is never a source for its own claims
 * (`excludePaperId`). A map whose root is the user's own claim has no root
 * paper, and passes `null`: every paper in the collection is a source.
 */
export async function recheckClaims(args: {
  claims: readonly Claim[];
  claimIds: readonly string[];
  links: readonly MapLink[];
  removed: readonly string[];
  failures: readonly MapFailure[];
  excludePaperId?: string | null;
  papers: readonly SearchPaper[];
  textOf: TextSource;
  judge: Judge | null | undefined;
  signal: AbortSignal;
}): Promise<{ links: MapLink[]; failures: MapFailure[] }> {
  const { claims, claimIds, textOf, judge, signal } = args;
  const links: MapLink[] = [];
  const failures: MapFailure[] = [...args.failures];
  const removed = new Set(args.removed);

  for (const claimId of claimIds) {
    const claim = claims.find((candidate) => candidate.id === claimId);
    if (!claim) continue;
    signal.throwIfAborted();
    const removedPaperIds = new Set(
      args.removed.flatMap((key) => {
        const separator = key.indexOf("|");
        return separator >= 0 && key.slice(0, separator) === claim.id ? [key.slice(separator + 1)] : [];
      }),
    );
    const candidates = findRelated(
      claim.text,
      args.papers.filter((paper) => paper.id !== args.excludePaperId && !removedPaperIds.has(paper.id)),
      args.excludePaperId ?? undefined,
    );
    const evidence = await buildClaimEvidence(
      claim,
      candidates,
      judge,
      textOf,
      signal,
      args.links.filter((link) => link.claimId === claimId),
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
    links,
    failures: failures.length > MAX_FAILURES ? failures.slice(failures.length - MAX_FAILURES) : failures,
  };
}

/**
 * Re-checks a map against the current collection and merges the result with
 * what is already on it: review choices and removals are kept, new papers can
 * add links, and suppression records accumulate (deduplicated, capped).
 */
export async function recheckMap(map: PaperMap, args: {
  papers: readonly SearchPaper[];
  textOf: TextSource;
  judge: Judge | null | undefined;
  signal: AbortSignal;
  now: () => Date;
}): Promise<PaperMap> {
  const { textOf, judge, signal, now } = args;
  const { links, failures } = await recheckClaims({
    claims: map.claims,
    claimIds: map.claimIds,
    links: map.links,
    removed: map.removed,
    failures: map.failures,
    excludePaperId: map.rootPaperId,
    papers: args.papers,
    textOf,
    judge,
    signal,
  });

  return {
    ...map,
    reviews: { ...map.reviews },
    removed: [...new Set(map.removed)],
    failures,
    links,
    builtAt: now().toISOString(),
  };
}

/**
 * Verifies the links of a map against the stored text of their sources: a
 * judged link whose quote cannot be found is suppressed with its diagnosable
 * failure, and keyword links are kept untouched. `restored` counts the quotes
 * that a map file had withheld and that are back.
 */
export async function verifyMapLinks(
  links: readonly MapLink[],
  failures: readonly MapFailure[],
  textOf: TextSource,
): Promise<{ links: MapLink[]; failures: MapFailure[]; hidden: number; restored: number }> {
  const found: MapFailure[] = [];
  const kept: MapLink[] = [];
  let hidden = 0;
  let restored = 0;
  for (const link of links) {
    if (link.kind === "judged") {
      const verified = await verifyJudged(link, found, textOf);
      if (verified) kept.push(verified);
      else hidden++;
      if (verified && verified !== link) restored++;
    } else {
      kept.push(link);
    }
  }
  // Record the new failures alongside the stored ones, deduplicated and capped.
  const merged = [...failures];
  for (const failure of found) {
    const same = ({ key, reason }: MapFailure) => key === failure.key && reason === failure.reason;
    if (!merged.some(same)) merged.push(failure);
  }
  return {
    links: kept,
    failures: merged.length > MAX_FAILURES ? merged.slice(merged.length - MAX_FAILURES) : merged,
    hidden,
    restored,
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
): Promise<{ map: PaperMap; hidden: number; restored: number }> {
  const result = await verifyMapLinks(map.links, map.failures, textOf);
  return {
    map: { ...map, links: result.links, failures: result.failures },
    hidden: result.hidden,
    restored: result.restored,
  };
}

/** Stored suppression records accumulate across tabs, deduplicated and capped. */
export function mergeFailures(current: readonly MapFailure[], updated: readonly MapFailure[]): MapFailure[] {
  const merged = [...current];
  for (const failure of updated) {
    if (!merged.some(({ key, reason }) => key === failure.key && reason === failure.reason)) merged.push(failure);
  }
  return merged.length > MAX_FAILURES ? merged.slice(merged.length - MAX_FAILURES) : merged;
}

/** The optional fields of a map: its name, and what a map from a file has besides: its papers and its mark. */
export function hasValidExtras(map: Record<string, unknown>): boolean {
  return (
    (map.title === undefined || typeof map.title === "string") &&
    (map.opened === undefined || typeof map.opened === "string") &&
    (map.sources === undefined ||
      (Array.isArray(map.sources) &&
        map.sources.every(
          (source: Partial<MapSource> | null) =>
            !!source && typeof source.id === "string" && typeof source.title === "string" &&
            (source.fingerprint === null || typeof source.fingerprint === "string"),
        )))
  );
}

/** True for a well-formed map read back from storage; anything else is dropped, never guessed at. */
export function isPaperMap(value: unknown): value is PaperMap {
  if (!value || typeof value !== "object") return false;
  const map = value as Record<string, unknown>;
  return (
    typeof map.id === "string" &&
    hasValidExtras(map) &&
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

function isWithheld(value: unknown): value is Withheld {
  if (!value || typeof value !== "object") return false;
  const { quote } = value as { quote?: Partial<QuotePlace> | null };
  return (
    !!quote && Number.isSafeInteger(quote.start) && quote.start! >= 0 && Number.isSafeInteger(quote.length) && quote.length! > 0 &&
    typeof quote.hash === "string" && /^[0-9a-f]{64}$/.test(quote.hash)
  );
}

export function isMapLink(value: unknown): value is MapLink {
  if (!value || typeof value !== "object") return false;
  const link = value as Record<string, unknown>;
  if (typeof link.key !== "string" || typeof link.claimId !== "string" || typeof link.paperId !== "string"
    || typeof link.title !== "string") return false;
  if (link.kind === "judged") {
    return (
      RELATIONS.includes(link.relation as string) &&
      typeof link.quote === "string" &&
      typeof link.reason === "string" &&
      (link.withheld === undefined || isWithheld(link.withheld))
    );
  }
  return link.kind === "related" && typeof link.passage === "string";
}
