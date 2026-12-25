/**
 * What a saved map holds, whether it was built from a paper or from the user's
 * own claim: its name, the papers it refers to, and what is left of it when a
 * claim or a paper is taken out. Nothing here touches storage.
 */
import type { ClaimMap } from "./claim-map";
import { reviewKey, sameJudgment, type MapLink, type PaperMap } from "./map";

export type SavedMap = PaperMap | ClaimMap;

/** The longest name a map can have; the full edition has the same limit. */
export const MAX_TITLE_CHARACTERS = 200;
/** How much of the user's own claim names a map without a name, as in the full edition. */
const CLAIM_TITLE_CHARACTERS = 80;

export function isFromPaper(map: SavedMap): map is PaperMap {
  return "rootPaperId" in map;
}

/** The map's name: the one the user gave it, or its paper's title or its claim. */
export function mapTitle(map: SavedMap): string {
  const given = map.title?.trim();
  if (given) return given;
  const fallback = isFromPaper(map)
    ? map.rootTitle.trim().slice(0, MAX_TITLE_CHARACTERS)
    : map.claimText.trim().slice(0, CLAIM_TITLE_CHARACTERS);
  return fallback || "Paper map";
}

/** A review, removal or failure key is `claimId|paperId`. */
export function splitKey(key: string): { claimId: string; paperId: string } | null {
  const separator = key.indexOf("|");
  return separator < 0 ? null : { claimId: key.slice(0, separator), paperId: key.slice(separator + 1) };
}

/** The papers a map needs: the one it starts from, and the source of every link. */
export function neededPapers(map: SavedMap): { id: string; title: string }[] {
  const titles = new Map<string, string>();
  if (isFromPaper(map)) titles.set(map.rootPaperId, map.rootTitle);
  for (const link of map.links) if (!titles.has(link.paperId)) titles.set(link.paperId, link.title);
  return [...titles].map(([id, title]) => ({ id, title }));
}

/** The papers a map needs that are not ready in this collection. While there are any, evidence cannot be looked for. */
export function missingPapers(map: SavedMap, ready: readonly { id: string }[]): { id: string; title: string }[] {
  const ids = new Set(ready.map((paper) => paper.id));
  return neededPapers(map).filter((paper) => !ids.has(paper.id));
}

/** Keeps the parts of a map whose claim and paper pass, so no reference is left to one that does not. */
function keepReferences<T extends SavedMap>(map: T, keep: (claimId: string, paperId: string) => boolean): T {
  const kept = (key: string) => {
    const ids = splitKey(key);
    return !!ids && keep(ids.claimId, ids.paperId);
  };
  return {
    ...map,
    links: map.links.filter((link) => keep(link.claimId, link.paperId)),
    reviews: Object.fromEntries(Object.entries(map.reviews).filter(([key]) => kept(key))),
    removed: map.removed.filter(kept),
    failures: map.failures.filter((failure) => keep(failure.claimId, failure.paperId)),
  };
}

/** True when the map holds anything about a paper. */
export function refersTo(map: SavedMap, paperId: string): boolean {
  if (isFromPaper(map) && map.rootPaperId === paperId) return true;
  const keyed = (key: string) => splitKey(key)?.paperId === paperId;
  return (
    map.links.some((link) => link.paperId === paperId) ||
    map.failures.some((failure) => failure.paperId === paperId) ||
    map.removed.some(keyed) ||
    Object.keys(map.reviews).some(keyed) ||
    !!map.sources?.some((source) => source.id === paperId)
  );
}

/**
 * The map without a paper: its links go, with their review choices. A map
 * that starts from that paper has nothing left, because all of its claims are
 * the paper's: the result is null, and the map is deleted.
 */
export function withoutPaper<T extends SavedMap>(map: T, paperId: string): T | null {
  if (isFromPaper(map) && map.rootPaperId === paperId) return null;
  const next = keepReferences(map, (_, id) => id !== paperId);
  return next.sources ? { ...next, sources: next.sources.filter((source) => source.id !== paperId) } : next;
}

/**
 * The map without a claim: its links go, with their review choices and
 * removals. The claim stays in the list of claims the paper offers, unticked,
 * so the user can map it again and start afresh.
 */
export function withoutClaim(map: PaperMap, claimId: string): PaperMap {
  return {
    ...keepReferences(map, (id) => id !== claimId),
    claimIds: map.claimIds.filter((id) => id !== claimId),
  };
}

/** A map as a page shows it, without the claims, links and choices that the saved map does not have any more. */
export function asSaved<T extends SavedMap>(shown: T, saved: SavedMap): T {
  const keys = new Set(saved.links.map((link) => link.key));
  return {
    ...shown,
    ...(isFromPaper(shown) && isFromPaper(saved) ? { claimIds: shown.claimIds.filter((id) => saved.claimIds.includes(id)) } : {}),
    links: shown.links.filter((link) => keys.has(link.key)),
    reviews: saved.reviews,
    removed: saved.removed,
  };
}

/** True when a page shows a link with another judgment than the saved map has for it. */
export function showsOtherJudgments(shown: SavedMap, saved: SavedMap): boolean {
  return shown.links.some((link) => saved.links.some((other) => other.key === link.key && !sameJudgment(other, link)));
}

/** The map with other paper ids: a paper of a map file has another id in this collection. */
export function withPaperIds<T extends SavedMap>(map: T, idFor: (paperId: string) => string): T {
  const keyFor = (key: string) => {
    const ids = splitKey(key);
    return ids ? reviewKey(ids.claimId, idFor(ids.paperId)) : key;
  };
  return {
    ...map,
    ...(isFromPaper(map) ? { rootPaperId: idFor(map.rootPaperId) } : {}),
    links: map.links.map((link): MapLink => ({ ...link, paperId: idFor(link.paperId), key: keyFor(link.key) })),
    reviews: Object.fromEntries(Object.entries(map.reviews).map(([key, review]) => [keyFor(key), review])),
    removed: map.removed.map(keyFor),
    failures: map.failures.map((failure) => ({ ...failure, paperId: idFor(failure.paperId), key: keyFor(failure.key) })),
    ...(map.sources ? { sources: map.sources.map((source) => ({ ...source, id: idFor(source.id) })) } : {}),
  };
}
