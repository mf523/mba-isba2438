/**
 * Maps live in the workspace envelope in localStorage (`state.maps`), so map
 * structure, review choices and removals survive reloads. The envelope shape
 * does not change: `maps` stays an array, only its entries gain meaning.
 *
 * Storage that is damaged or unwritable is never guessed at and never erased:
 * reads return what is valid, writes report a problem the page can show.
 */
import { browserStorage, loadState, saveState } from "../local-state";
import { isPaperMap, MAX_FAILURES, type PaperMap } from "./map";

export type MapsRead = { maps: PaperMap[]; available: boolean };

/** All valid maps saved in this browser. A damaged envelope yields none; it is not reset here. */
export function readMaps(): MapsRead {
  const storage = browserStorage();
  if (!storage) return { maps: [], available: false };
  const load = loadState(storage);
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return { maps: [], available: false };
  }
  return { maps: load.state.maps.filter(isPaperMap), available: true };
}

/**
 * Saves one map by applying the edit to the maps currently in storage, so a
 * tab whose view is stale cannot erase another map or its review choices.
 * Review choices made in another tab are preserved (a key edited here keeps
 * this tab's newest choice) and removals never resurrect.
 * Returns a problem message when nothing could be kept.
 */
export function saveMap(updated: PaperMap): string | null {
  const storage = browserStorage();
  if (!storage) {
    return "This browser has no local storage available, so map choices were not kept.";
  }
  const load = loadState(storage);
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return `Your saved Lite data could not be opened, so map choices were not kept in this browser. ${load.reason}`;
  }
  const current = load.state.maps.filter(isPaperMap);
  const same = current.find((candidate) => candidate.rootPaperId === updated.rootPaperId);
  const next = current
    .filter((candidate) => candidate.rootPaperId !== updated.rootPaperId)
    .concat(mergeMaps(updated, same));
  const saved = saveState(storage, { ...load.state, maps: next });
  if (!saved.ok) return saved.reason;
  return null;
}

/** The edit wins for the keys this tab edited; unrelated choices from another tab survive. */
function mergeMaps(updated: PaperMap, current: PaperMap | undefined): PaperMap {
  if (!current) return updated;
  const failures = [...current.failures];
  for (const failure of updated.failures) {
    if (!failures.some(({ key, reason }) => key === failure.key && reason === failure.reason)) failures.push(failure);
  }
  return {
    ...updated,
    reviews: { ...current.reviews, ...updated.reviews },
    removed: [...new Set([...current.removed, ...updated.removed])],
    failures: failures.length > MAX_FAILURES ? failures.slice(failures.length - MAX_FAILURES) : failures,
  };
}

export const NEW_MAP_ID = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
