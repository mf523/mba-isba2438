/**
 * Maps live in the workspace envelope in localStorage (`state.maps`), so map
 * structure, review choices and removals survive reloads. The envelope shape
 * does not change: `maps` stays an array, only its entries gain meaning.
 *
 * Storage that is damaged or unwritable is never guessed at and never erased:
 * reads return what is valid, writes report a problem the page can show.
 */
import { browserStorage, loadState, saveState } from "../local-state";
import { isPaperMap, type PaperMap } from "./map";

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

/** Replaces the saved maps; returns a problem message when nothing could be kept. */
export function writeMaps(maps: readonly PaperMap[]): string | null {
  const storage = browserStorage();
  if (!storage) {
    return "This browser has no local storage available, so map choices were not kept.";
  }
  const load = loadState(storage);
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return `Your saved Lite data could not be opened, so map choices were not kept in this browser. ${load.reason}`;
  }
  const saved = saveState(storage, { ...load.state, maps: [...maps] });
  if (!saved.ok) return saved.reason;
  return null;
}

export const NEW_MAP_ID = () =>
  (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
