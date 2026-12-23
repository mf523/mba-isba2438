/**
 * Managing the saved maps as a whole (lite PRD L-7 and L-8): the list of maps,
 * renaming and deleting one, taking a deleted paper out of all of them, and
 * adding one that was opened from a file.
 *
 * Maps built from a paper and maps built from the user's own claim share
 * `state.maps` in the workspace envelope, so one function changes both kinds.
 * As in the two stores, storage that is damaged or cannot be written is
 * reported and left as it is, and every change is applied to the maps in
 * storage now, not to what a page read earlier.
 */
import { announce } from "../changes";
import { isContentFingerprint } from "../collection/records";
import { browserStorage, loadState, saveState, type StateStorage } from "../local-state";
import { isClaimMap } from "./claim-map";
import { isFromPaper, MAX_TITLE_CHARACTERS, refersTo, withoutPaper, withPaperIds, type SavedMap } from "./content";
import { isPaperMap, NEW_MAP_ID } from "./map";

type MaybeStorage = StateStorage | null | undefined;
/** What is wrong, or null when the change was saved. */
type Problem = string | null;

/** A paper in the collection, as far as finding the papers of a map file needs it. */
export type KnownPaper = { id: string; fingerprint?: string | null };

const NOT_SAVED_ANY_MORE = "This map is not saved in this browser any more.";

function isSavedMap(value: unknown): value is SavedMap {
  return isPaperMap(value) || isClaimMap(value);
}

/** Every readable map saved in this browser. Reading never creates the workspace. */
export function readSavedMaps(storage: MaybeStorage = browserStorage()): { maps: SavedMap[]; available: boolean } {
  const load = loadState(storage, undefined, { create: false });
  if (!("state" in load)) return { maps: [], available: false };
  return { maps: load.state.maps.filter(isSavedMap), available: true };
}

/** Applies a change to the maps in storage. Entries that are not readable maps are left alone. */
function changeMaps(storage: MaybeStorage, change: (maps: SavedMap[]) => SavedMap[] | { problem: string }): Problem {
  const load = loadState(storage, undefined, { create: false });
  if (!storage || !("state" in load)) {
    return `Your saved maps could not be opened. ${"reason" in load ? load.reason : ""}`.trim();
  }
  const before = load.state.maps.filter(isSavedMap);
  const after = change(before);
  if ("problem" in after) return after.problem;
  if (after.length === before.length && after.every((map, i) => map === before[i])) return null;
  const unreadable = load.state.maps.filter((entry) => !isSavedMap(entry));
  const saved = saveState(storage, { ...load.state, maps: [...unreadable, ...after] });
  if (!saved.ok) return saved.reason;
  announce({ kind: "maps-saved" });
  return null;
}

function announceDeleted(map: SavedMap) {
  announce({
    kind: "map-deleted",
    rootPaperId: isFromPaper(map) ? map.rootPaperId : null,
    claimId: isFromPaper(map) ? null : map.claimId,
  });
}

export function renameMap(id: string, title: string, storage: MaybeStorage = browserStorage()): Problem {
  const name = title.trim();
  if (!name) return "A map needs a name.";
  if (name.length > MAX_TITLE_CHARACTERS) return `A map's name can be at most ${MAX_TITLE_CHARACTERS} characters.`;
  return changeMaps(storage, (maps) =>
    maps.some((map) => map.id === id)
      ? maps.map((map) => (map.id === id ? { ...map, title: name } : map))
      : { problem: NOT_SAVED_ANY_MORE },
  );
}

/** Deletes a map. A map that is already gone is what the user asked for, so it is not a problem. */
export function deleteMap(id: string, storage: MaybeStorage = browserStorage()): Problem {
  let deleted: SavedMap | undefined;
  const problem = changeMaps(storage, (maps) => {
    deleted = maps.find((map) => map.id === id);
    return maps.filter((map) => map.id !== id);
  });
  if (!problem && deleted) announceDeleted(deleted);
  return problem;
}

/** What deleting a paper takes out of the saved maps, so the user can be told before they confirm. */
export function effectOfDeleting(paperId: string, maps: readonly SavedMap[]): { startedFrom: SavedMap[]; links: number } {
  const startedFrom = maps.filter((map) => isFromPaper(map) && map.rootPaperId === paperId);
  const links = maps
    .filter((map) => !startedFrom.includes(map))
    .reduce((sum, map) => sum + map.links.filter((link) => link.paperId === paperId).length, 0);
  return { startedFrom, links };
}

/** Takes a paper out of every saved map; a map that starts from it is deleted. */
export function removePaperFromMaps(paperId: string, storage: MaybeStorage = browserStorage()): Problem {
  // Without browser storage no map was ever saved, so there is nothing to take the paper out of.
  if (!storage) return null;
  return changeMaps(storage, (maps) =>
    maps.flatMap((map) => (refersTo(map, paperId) ? withoutPaper(map, paperId) ?? [] : [map])),
  );
}

/**
 * Deletes a paper everywhere: its links and claims in every map, then its
 * record and text. The maps come first, so a failure at any point leaves the
 * paper in the list, where the user can try again, and never a link to a paper
 * that is gone. They are cleaned once more at the end, for a check in another
 * tab that saved its links in between.
 */
export async function deletePaper(
  paperId: string,
  removeFromCollection: () => Promise<{ ok: true } | { ok: false; reason: string }>,
  storage: MaybeStorage = browserStorage(),
): Promise<Problem> {
  const problem = removePaperFromMaps(paperId, storage);
  if (problem) return `The paper was not deleted. ${problem}`;
  const removed = await removeFromCollection();
  const left = removePaperFromMaps(paperId, storage);
  announce({ kind: "paper-deleted", paperId });
  if (!removed.ok) return removed.reason;
  return left && `The paper was deleted, but not every map could be updated. ${left}`;
}

/**
 * The map with the ids its papers have in this collection. A paper of a map
 * file is the same paper when it has the same id (the file was saved in this
 * browser) or the same contents. `taken` are papers other maps start from: two
 * maps never start from one paper.
 */
export function withPapersFound<T extends SavedMap>(map: T, papers: readonly KnownPaper[], taken: ReadonlySet<string> = new Set()): T {
  if (!map.sources?.length) return map;
  const here = new Set(papers.map((paper) => paper.id));
  const used = new Set(map.sources.map((source) => source.id));
  const found = new Map<string, string>();
  for (const source of map.sources) {
    if (here.has(source.id) || !source.fingerprint || !isContentFingerprint(source.fingerprint)) continue;
    const match = papers.find((paper) => paper.fingerprint === source.fingerprint);
    if (!match || used.has(match.id)) continue;
    if (isFromPaper(map) && source.id === map.rootPaperId && taken.has(match.id)) continue;
    used.add(match.id);
    found.set(source.id, match.id);
  }
  return found.size ? withPaperIds(map, (id) => found.get(id) ?? id) : map;
}

/** Finds the papers of maps from files again, after papers were added to the collection. */
export function findPapersOfMaps(papers: readonly KnownPaper[], storage: MaybeStorage = browserStorage()): Problem {
  return changeMaps(storage, (maps) => {
    const roots = new Set(maps.filter(isFromPaper).map((map) => map.rootPaperId));
    return maps.map((map) => {
      const next = withPapersFound(map, papers, roots);
      if (isFromPaper(next)) roots.add(next.rootPaperId);
      return next;
    });
  });
}

function rootFingerprint(map: SavedMap, papers: readonly KnownPaper[]): string | null {
  if (!isFromPaper(map)) return null;
  const known = [...papers, ...(map.sources ?? [])].find((paper) => paper.id === map.rootPaperId);
  return known?.fingerprint && isContentFingerprint(known.fingerprint) ? known.fingerprint : null;
}

/** True when two maps start from the same paper, or from the same claim. Only one of them can be kept. */
function sameStart(a: SavedMap, b: SavedMap, papers: readonly KnownPaper[]): boolean {
  if (isFromPaper(a) !== isFromPaper(b)) return false;
  if (!isFromPaper(a) || !isFromPaper(b)) return "claimId" in a && "claimId" in b && a.claimId === b.claimId;
  const fingerprint = rootFingerprint(a, papers);
  return a.rootPaperId === b.rootPaperId || (!!fingerprint && fingerprint === rootFingerprint(b, papers));
}

export type OpenedMap =
  | { status: "saved"; map: SavedMap }
  /** A map with the same start is already here. Nothing was changed; ask before replacing it. */
  | { status: "exists"; existing: SavedMap }
  | { status: "problem"; reason: string };

/** Adds a map from a file to the saved maps. An existing map of the same paper or claim is replaced only when asked. */
export function addOpenedMap(
  opened: SavedMap,
  papers: readonly KnownPaper[],
  { replace = false }: { replace?: boolean } = {},
  storage: MaybeStorage = browserStorage(),
): OpenedMap {
  const found = withPapersFound(opened, papers);
  let result: SavedMap = found;
  let existing: SavedMap[] = [];
  const problem = changeMaps(storage, (maps) => {
    existing = maps.filter((map) => sameStart(map, found, papers));
    if (existing.length && !replace) return maps;
    const others = maps.filter((map) => !existing.includes(map));
    if (others.some((map) => map.id === found.id)) result = { ...found, id: NEW_MAP_ID() };
    return [...others, result];
  });
  if (problem) return { status: "problem", reason: problem };
  if (existing.length && !replace) return { status: "exists", existing: existing[0] };
  for (const map of existing) announceDeleted(map);
  return { status: "saved", map: result };
}
