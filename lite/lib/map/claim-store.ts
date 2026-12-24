/**
 * Claim maps live in the workspace envelope in localStorage (`state.maps`),
 * next to the maps built from a paper: the envelope shape does not change,
 * `maps` stays an array and only its entries gain meaning.
 *
 * A claim map is found by its claim, so the same claim always leads to the
 * same map. Each edit (a review, a removal, a re-check) is applied to the
 * claim map currently in storage, so a stale tab cannot undo another tab's
 * review or bring a link the other tab removed back.
 *
 * Storage that is damaged or unwritable is never guessed at and never erased:
 * reads return what is valid, writes report a problem the page can show.
 */
import { announce } from "../changes";
import { browserStorage, loadState, saveState, type StateStorage } from "../local-state";
import { isClaimMap, type ClaimMap } from "./claim-map";
import { isPaperMap, mergeFailures } from "./map";
import {
  DATA_ERASED,
  erasedSince,
  goneNote,
  mapGoneSince,
  refusalOf,
  withoutWaitingRemovals,
  withWaiting,
  type LinkEdit,
  type Refusal,
} from "./store";

export type ClaimMapsRead = { maps: ClaimMap[]; available: boolean };

/**
 * All valid claim maps saved in this browser. A damaged envelope yields none;
 * it is not reset here. The read never creates the workspace: a panel that
 * reads the maps while it opens cannot make a workspace appear before the
 * shell has looked for one.
 */
export function readClaimMaps(storage: StateStorage | null | undefined = browserStorage()): ClaimMapsRead {
  if (!storage) return { maps: [], available: false };
  const load = loadState(storage, undefined, { create: false });
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return { maps: [], available: false };
  }
  return { maps: load.state.maps.filter(isClaimMap), available: true };
}

/**
 * The one change a tab makes to a claim map. Only the action taken is applied
 * to the claim map currently in storage, so a tab whose view is stale cannot
 * overwrite another tab's review or bring a link the other tab removed back.
 * A re-check rebuilds the links wholesale; that is "replace", with the saved
 * map and the workspace it began with, and the choices that waited for it (see
 * `MapEdit`).
 */
export type ClaimMapEdit = LinkEdit | { kind: "replace"; base?: ClaimMap | null; workspace?: string | null; waiting?: readonly LinkEdit[] };

export type ClaimMapSave = { map: ClaimMap; problem: string | null } & Refusal;

/**
 * Saves one edit of a claim map: the edit is applied to the claim maps
 * currently in storage, not to the editing tab's snapshot. Review choices
 * made in another tab are preserved and removals never resurrect. Returns the
 * map as it is now in storage, and a problem message when nothing could be
 * kept: also when the map that a check began with, or all data, was deleted or
 * replaced while it ran, or a map was opened from a file during a first check.
 */
export function saveClaimMap(
  updated: ClaimMap,
  edit: ClaimMapEdit,
  storage: StateStorage | null | undefined = browserStorage(),
): ClaimMapSave {
  const check = edit.kind === "replace" ? edit : {};
  const notSaved = () => withWaiting(updated, null, check, withClaimMapEdits);
  if (!storage) {
    return { map: notSaved(), problem: "This browser has no local storage available, so your claim map was not kept." };
  }
  if (erasedSince(check, storage)) return { map: notSaved(), problem: DATA_ERASED };
  const load = loadState(storage);
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return {
      map: notSaved(),
      problem: `Your saved Lite data could not be opened, so your claim map was not kept in this browser. ${load.reason}`,
    };
  }
  const current = load.state.maps.filter(isClaimMap);
  const same = current.find((candidate) => candidate.claimId === updated.claimId);
  if (mapGoneSince(check, same)) return { map: notSaved(), problem: goneNote(check) };
  const refusal = same && refusalOf(same, edit);
  if (refusal) return { map: same, problem: null, ...refusal };
  const merged = withWaiting(same ? applyEdit(same, withoutWaitingRemovals(updated, check), edit) : updated, same ?? null, check, withClaimMapEdits);
  // The maps built from a paper are kept as they are.
  const paperMaps = load.state.maps.filter(isPaperMap);
  const next: unknown[] = [
    ...paperMaps,
    ...current.filter((candidate) => candidate.claimId !== updated.claimId),
    merged,
  ];
  const saved = saveState(storage, { ...load.state, maps: next });
  if (!saved.ok) return { map: merged, problem: saved.reason };
  announce({ kind: "maps-saved" });
  return { map: merged, problem: null };
}

/** A claim map with choices that could not be saved. */
export function withClaimMapEdits(map: ClaimMap, edits: readonly ClaimMapEdit[]): ClaimMap {
  return edits.reduce((result, edit) => (edit.kind === "replace" ? result : applyEdit(result, result, edit)), map);
}

/** Applies one action to the current saved claim map; unrelated stored state is left as it is. */
function applyEdit(current: ClaimMap, updated: ClaimMap, edit: ClaimMapEdit): ClaimMap {
  const failures = mergeFailures(current.failures, updated.failures);
  switch (edit.kind) {
    case "review":
      return { ...current, reviews: { ...current.reviews, [edit.key]: edit.choice }, failures };
    case "remove":
      return {
        ...current,
        links: current.links.filter((link) => link.key !== edit.key),
        removed: current.removed.includes(edit.key) ? current.removed : [...current.removed, edit.key],
        failures,
      };
    case "replace":
      // A re-check rebuilt the links. A link the user removed stays removed,
      // in the saved links too, and review choices in storage win: they are
      // at least as fresh as the checker's snapshot.
      return {
        ...current,
        claimText: updated.claimText,
        links: updated.links.filter((link) => !current.removed.includes(link.key)),
        reviews: { ...updated.reviews, ...current.reviews },
        removed: [...new Set([...current.removed, ...updated.removed])],
        failures,
        builtAt: updated.builtAt,
      };
  }
}
