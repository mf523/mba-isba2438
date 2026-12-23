/**
 * Maps live in the workspace envelope in localStorage (`state.maps`), so map
 * structure, review choices and removals survive reloads. The envelope shape
 * does not change: `maps` stays an array, only its entries gain meaning.
 *
 * Storage that is damaged or unwritable is never guessed at and never erased:
 * reads return what is valid, writes report a problem the page can show.
 */
import { announce } from "../changes";
import { browserStorage, loadState, saveState, type StateStorage } from "../local-state";
import { isClaimMap } from "./claim-map";
import { withoutClaim } from "./content";
import { isPaperMap, mergeFailures, type PaperMap, type Review } from "./map";

export type MapsRead = { maps: PaperMap[]; available: boolean };

/**
 * All valid maps saved in this browser. A damaged envelope yields none; it is
 * not reset here. The read never creates the workspace: a panel that reads the
 * maps while it opens cannot make a workspace appear before the shell has
 * looked for one.
 */
export function readMaps(): MapsRead {
  const storage = browserStorage();
  if (!storage) return { maps: [], available: false };
  const load = loadState(storage, undefined, { create: false });
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return { maps: [], available: false };
  }
  return { maps: load.state.maps.filter(isPaperMap), available: true };
}

/**
 * The one change a tab makes to a map. Only the action taken is applied to the
 * map currently in storage, so a tab whose map view is stale cannot overwrite
 * another tab's review or bring a link the other tab removed back. A checkbox
 * click names only the claim that changed — its id and whether it is now
 * ticked — so a stale tab's whole list cannot clear claims it does not know.
 * A re-check or saved-map verification rebuilds the links wholesale; that is
 * "replace".
 */
export type MapEdit =
  | { kind: "selection"; claimId: string; selected: boolean }
  | { kind: "review"; key: string; choice: Review }
  | { kind: "remove"; key: string }
  | { kind: "remove-claim"; claimId: string }
  | { kind: "replace" };

export type MapSave = { map: PaperMap; problem: string | null };

/**
 * Saves one edit of a map: the edit is applied to the maps currently in
 * storage, not to the editing tab's snapshot. Review choices made in another
 * tab are preserved and removals never resurrect. Returns the map as it is now
 * in storage, and a problem message when nothing could be kept.
 * `storage` is the page's localStorage; tests pass their own.
 */
export function saveMap(
  updated: PaperMap,
  edit: MapEdit,
  storage: StateStorage | null | undefined = browserStorage(),
): MapSave {
  if (!storage) {
    return { map: updated, problem: "This browser has no local storage available, so map choices were not kept." };
  }
  const load = loadState(storage);
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return {
      map: updated,
      problem: `Your saved Lite data could not be opened, so map choices were not kept in this browser. ${load.reason}`,
    };
  }
  const current = load.state.maps.filter(isPaperMap);
  const same = current.find((candidate) => candidate.rootPaperId === updated.rootPaperId);
  const merged = same ? applyEdit(same, updated, edit) : updated;
  // The maps built from the user's own claim are kept as they are.
  const claimMaps = load.state.maps.filter(isClaimMap);
  const next: unknown[] = [
    ...claimMaps,
    ...current.filter((candidate) => candidate.rootPaperId !== updated.rootPaperId),
    merged,
  ];
  const saved = saveState(storage, { ...load.state, maps: next });
  if (!saved.ok) return { map: merged, problem: saved.reason };
  announce({ kind: "maps-saved" });
  return { map: merged, problem: null };
}

/** Applies one action to the current saved map; unrelated stored state is left as it is. */
function applyEdit(current: PaperMap, updated: PaperMap, edit: MapEdit): PaperMap {
  const failures = mergeFailures(current.failures, updated.failures);
  switch (edit.kind) {
    case "selection": {
      // Only the ticked claim changed; links, reviews, removals and every
      // other selected claim keep what storage holds, so a stale tab cannot
      // clear a claim it does not know. The claim must be one the saved map
      // holds — two tabs can build from different readings of the same
      // paper, and a stale tab's ids may name none of the stored claims;
      // a checkbox for such a claim changes nothing. A claim a saved link
      // needs stays selected (it would otherwise be orphaned by its own
      // map on reload): an untick cannot take hold before the next
      // re-check rebuilds the links from the selection.
      if (!current.claims.some((claim) => claim.id === edit.claimId)) return { ...current, failures };
      const linked = current.links.some((link) => link.claimId === edit.claimId);
      if (edit.selected) {
        if (current.claimIds.includes(edit.claimId)) return { ...current, failures };
        return { ...current, claimIds: [...current.claimIds, edit.claimId], failures };
      }
      if (linked) return { ...current, failures };
      return { ...current, claimIds: current.claimIds.filter((id) => id !== edit.claimId), failures };
    }
    case "review":
      return { ...current, reviews: { ...current.reviews, [edit.key]: edit.choice }, failures };
    case "remove":
      return {
        ...current,
        links: current.links.filter((link) => link.key !== edit.key),
        removed: current.removed.includes(edit.key) ? current.removed : [...current.removed, edit.key],
        failures,
      };
    case "remove-claim":
      return withoutClaim({ ...current, failures }, edit.claimId);
    case "replace":
      // A re-check or saved-map verification rebuilt the links. A link the
      // user removed stays removed, in the saved links too, and review
      // choices in storage win: they are at least as fresh as the
      // checker's snapshot.
      return {
        ...current,
        claims: updated.claims,
        claimIds: updated.claimIds,
        links: updated.links.filter((link) => !current.removed.includes(link.key)),
        reviews: { ...updated.reviews, ...current.reviews },
        removed: [...new Set([...current.removed, ...updated.removed])],
        failures,
        builtAt: updated.builtAt,
      };
  }
}

export { NEW_MAP_ID } from "./map";
