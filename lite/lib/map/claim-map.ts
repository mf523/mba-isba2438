/**
 * A map built from the user's own claim (lite PRD L-5).
 *
 * The claim is the root of the map and the evidence comes from the papers of
 * the local collection: every ready paper is a source, because a claim of
 * the user's own has no paper of its own that could be excluded.
 *
 * The rules are the ones of the paper-first map (lite PRD L-6):
 *
 * - A judged link is shown only when its quote is found word for word in the
 *   extracted text stored in this browser for its source; a judgment that
 *   cannot be verified is suppressed and recorded as a diagnosable failure.
 * - A keyword-only match never gains a relation: it is labelled
 *   "Related, not judged".
 * - Agree and Disagree choices are stored on the map, keyed by claim and
 *   source paper, so they survive reloads and are kept when the collection is
 *   re-checked. A removed link stays removed.
 */
import { claimId } from "../collection/claims";
import { normalizeClaim } from "../claim-text";
import type { Claim } from "../collection/records";
import type { SearchPaper } from "../model/discovery";
import {
  hasValidExtras,
  NEW_MAP_ID,
  recheckClaims,
  verifyMapLinks,
  type Judge,
  type MapFailure,
  type MapLink,
  type MapSource,
  type Review,
  type TextSource,
} from "./map";

export const CLAIM_MAP_SCHEMA_VERSION = 1;

export type ClaimMap = {
  schemaVersion: number;
  id: string;
  /** The name the user gave the map; without one, `mapTitle` names it. */
  title?: string;
  /** The papers of a map that was opened from a file. */
  sources?: MapSource[];
  /** The id of the user's own claim, which is the root of this map. */
  claimId: string;
  /** The claim as the user wrote it. */
  claimText: string;
  /** The evidence links found for the claim. */
  links: MapLink[];
  /** Agree/Disagree choices by `claimId|paperId`. */
  reviews: Record<string, Review>;
  /** Review keys whose link the user removed; a re-check never adds them back. */
  removed: string[];
  /** Judgments that were suppressed because their quote could not be verified. */
  failures: MapFailure[];
  builtAt: string;
};

/**
 * The claim as the map rules see it: its id is derived from its text, so the
 * same claim keeps its map. Two claims that differ only in spacing or
 * capitalisation are the same claim, the same way the saved-drafts list
 * treats them.
 */
export function claimOf(claim: string): Claim {
  const text = claim.trim();
  return { id: claimId(normalizeClaim(text)), text };
}

/** A map for a claim that has no evidence yet. */
export function emptyClaimMap(claim: Claim, builtAt: string = new Date().toISOString()): ClaimMap {
  return {
    schemaVersion: CLAIM_MAP_SCHEMA_VERSION,
    id: NEW_MAP_ID(),
    claimId: claim.id,
    claimText: claim.text,
    links: [],
    reviews: {},
    removed: [],
    failures: [],
    builtAt,
  };
}

/**
 * Builds (or re-checks) the map of a claim against the current collection.
 * The map as it is saved is the base: its review choices and removals are
 * kept, and a link the user removed never comes back.
 */
export async function recheckClaimMap(map: ClaimMap, args: {
  papers: readonly SearchPaper[];
  textOf: TextSource;
  judge: Judge | null | undefined;
  signal: AbortSignal;
  now: () => Date;
}): Promise<ClaimMap> {
  const claim: Claim = { id: map.claimId, text: map.claimText };
  const { links, failures } = await recheckClaims({
    claims: [claim],
    claimIds: [map.claimId],
    links: map.links,
    removed: map.removed,
    failures: map.failures,
    // The root is the user's own claim: no paper of the collection is excluded.
    excludePaperId: null,
    papers: args.papers,
    textOf: args.textOf,
    judge: args.judge,
    signal: args.signal,
  });
  return {
    ...map,
    reviews: { ...map.reviews },
    removed: [...new Set(map.removed)],
    failures,
    links,
    builtAt: args.now().toISOString(),
  };
}

/** Builds the map of a claim from the collection, keeping an earlier map of the same claim as its base. */
export async function buildClaimMap(
  claim: Claim,
  args: {
    papers: readonly SearchPaper[];
    textOf: TextSource;
    judge: Judge | null | undefined;
    signal: AbortSignal;
    now: () => Date;
    earlier?: ClaimMap | null;
  },
): Promise<ClaimMap> {
  const base = args.earlier ?? emptyClaimMap(claim, args.now().toISOString());
  return recheckClaimMap({ ...base, claimId: claim.id, claimText: claim.text }, args);
}

/**
 * Reconciles the edits the user made while a check was running: a link
 * removed in the meantime stays removed, and review choices are kept by key.
 * Nothing else changes.
 *
 * The map on the screen is the one the user is looking at, so it is the one
 * that holds the edits. A check that started before an edit must not undo it,
 * not even when the check could not be written to storage.
 */
export function mergeClaimEdits(result: ClaimMap, current: ClaimMap): ClaimMap {
  const removedDuringRun = current.removed.filter((key) => !result.removed.includes(key));
  return {
    ...result,
    links: result.links.filter((link) => !removedDuringRun.includes(link.key)),
    reviews: { ...result.reviews, ...current.reviews },
    removed: [...new Set([...result.removed, ...removedDuringRun])],
  };
}

/**
 * Verifies a saved claim map before it is shown again: every judged link's
 * quote is checked against the text currently stored for its source, a stale
 * quote is suppressed with its diagnosable failure, and keyword links, review
 * choices and removals are kept untouched.
 */
export async function verifyClaimMap(
  map: ClaimMap,
  textOf: TextSource,
): Promise<{ map: ClaimMap; hidden: number }> {
  const result = await verifyMapLinks(map.links, map.failures, textOf);
  return {
    map: { ...map, links: result.links, failures: result.failures },
    hidden: result.hidden,
  };
}

/** True for a well-formed claim map read back from storage; anything else is dropped, never guessed at. */
export function isClaimMap(value: unknown): value is ClaimMap {
  if (!value || typeof value !== "object") return false;
  const map = value as Record<string, unknown>;
  return (
    typeof map.id === "string" &&
    hasValidExtras(map) &&
    typeof map.claimId === "string" &&
    typeof map.claimText === "string" &&
    typeof map.builtAt === "string" &&
    map.schemaVersion === CLAIM_MAP_SCHEMA_VERSION &&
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
      ["Supports", "Contradicts", "Extends", "Background"].includes(link.relation as string) &&
      typeof link.quote === "string" &&
      typeof link.reason === "string"
    );
  }
  return link.kind === "related" && typeof link.passage === "string";
}
