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
import { readPaperIds } from "../collection/search-papers";
import { browserStorage, loadState, saveState, type LoadResult, type StateStorage } from "../local-state";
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

/**
 * Which workspace is saved now; null when there is none. Delete all my data
 * starts a new one, so work that began before it can tell that it is late.
 */
export function currentWorkspace(storage: MaybeStorage = browserStorage()): string | null {
  const load = loadState(storage, undefined, { create: false });
  return load.status === "loaded" || load.status === "migrated" ? load.state.createdAt : null;
}

function cannotOpen(load: LoadResult): string {
  return `Your saved maps could not be opened. ${"reason" in load ? load.reason : ""}`.trim();
}

/** Applies a change to the maps in storage. Entries that are not readable maps are left alone. */
function changeMaps(storage: MaybeStorage, change: (maps: SavedMap[]) => SavedMap[] | { problem: string }): Problem {
  const load = loadState(storage, undefined, { create: false });
  if (!storage || !("state" in load)) return cannotOpen(load);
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

/** Takes a paper out of every saved map, but for the ones that `stays` names; a map that starts from it is deleted. */
export function removePaperFromMaps(
  paperId: string,
  storage: MaybeStorage = browserStorage(),
  stays: (map: SavedMap) => boolean = () => false,
): Problem {
  // Without browser storage no map was ever saved, so there is nothing to take the paper out of.
  if (!storage) return null;
  return changeMaps(storage, (maps) =>
    maps.flatMap((map) => (refersTo(map, paperId) && !stays(map) ? withoutPaper(map, paperId) ?? [] : [map])),
  );
}

/** The marks of the saved maps that were opened from a file. */
function openedMarks(storage: MaybeStorage): string[] {
  return readSavedMaps(storage).maps.flatMap((map) => map.opened ?? []);
}

/**
 * True when a map was opened from a file after a paper was deleted: its mark
 * is not among the ones that were saved then (`opened` of the message). Such a
 * map keeps what its file says of the paper.
 */
export function openedAfter(map: SavedMap, opened: readonly string[] = []): boolean {
  return !!map.opened && !opened.includes(map.opened);
}

/**
 * What a tab does with the saved maps when it hears that a paper was deleted.
 * They are clean already, unless a check in this tab saved links to the paper
 * at that very moment. The message can come late, so a map that was opened
 * since is left alone. A tab that was busy can still see the maps as they were
 * before, and would write them back: they are read only after the papers.
 */
export async function followPaperDeletion(
  paperId: string,
  opened?: readonly string[],
  storage: MaybeStorage = browserStorage(),
  paperIds: () => Promise<ReadonlySet<string>> = readPaperIds,
): Promise<void> {
  // The papers cannot be read: the message alone says that this one is gone.
  const kept = await paperIds().catch(() => null);
  if (!kept?.has(paperId)) removePaperFromMaps(paperId, storage, (map) => openedAfter(map, opened));
}

/** Why the maps that hold something about a paper could not be saved without it, or null. Changes nothing. */
function cannotRemovePaper(paperId: string, storage: MaybeStorage): Problem {
  if (!storage) return null;
  const load = loadState(storage, undefined, { create: false });
  if (!("state" in load)) return cannotOpen(load);
  if (!load.state.maps.some((map) => isSavedMap(map) && refersTo(map, paperId))) return null;
  // What is stored is written again as it is: without the paper it only gets smaller.
  const saved = saveState(storage, load.state);
  return saved.ok ? null : saved.reason;
}

/**
 * Deletes a paper everywhere: its record and text, then its links and claims
 * in every map. The two are kept in different stores that cannot change
 * together, so the maps are changed only once the paper is really gone: when
 * the browser refuses to delete it, no map has lost anything, and nothing has
 * to be put back over edits made meanwhile. That the maps can be saved is
 * checked first, so that a paper is not deleted when its links would stay.
 * Other panels and tabs are told only when the paper was deleted.
 */
export async function deletePaper(
  paperId: string,
  removeFromCollection: () => Promise<{ ok: true } | { ok: false; reason: string }>,
  storage: MaybeStorage = browserStorage(),
): Promise<Problem> {
  const problem = cannotRemovePaper(paperId, storage);
  if (problem) return `The paper was not deleted. ${problem}`;
  const removed = await removeFromCollection();
  if (!removed.ok) return `${removed.reason} Your maps were not changed.`;
  // Read before the maps change: a map that is deleted now, and that a check in another tab saves
  // again at this moment, was not opened later.
  const opened = openedMarks(storage);
  const left = removePaperFromMaps(paperId, storage);
  announce({ kind: "paper-deleted", paperId, ...(opened.length ? { opened } : {}) });
  return left && `The paper was deleted, but its links could not be taken out of your maps. ${left}`;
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

/**
 * Adds a map from a file to the saved maps. An existing map of the same paper
 * or claim is replaced only when asked. Reading a file takes time: `workspace`
 * is the one that was saved when the user picked it (`currentWorkspace`), and
 * a map is never added to another, because all data was deleted in between,
 * here or in another tab. A map that replaces another never has its id. Every
 * map that is added gets a new mark (`opened`), also when no map was replaced:
 * a check that is still running tells by it that it is late.
 */
export function addOpenedMap(
  opened: SavedMap,
  papers: readonly KnownPaper[],
  { replace = false, workspace }: { replace?: boolean; workspace?: string | null } = {},
  storage: MaybeStorage = browserStorage(),
): OpenedMap {
  if (workspace !== undefined && workspace !== currentWorkspace(storage)) {
    return { status: "problem", reason: "Your data was deleted while the file was being opened. Open the file again to add its map." };
  }
  const found = withPapersFound(opened, papers);
  let result: SavedMap = found;
  let existing: SavedMap[] = [];
  const problem = changeMaps(storage, (maps) => {
    existing = maps.filter((map) => sameStart(map, found, papers));
    if (existing.length && !replace) return maps;
    const others = maps.filter((map) => !existing.includes(map));
    const id = maps.some((map) => map.id === found.id) ? NEW_MAP_ID() : found.id;
    result = { ...found, id, opened: NEW_MAP_ID() };
    return [...others, result];
  });
  if (problem) return { status: "problem", reason: problem };
  if (existing.length && !replace) return { status: "exists", existing: existing[0] };
  for (const map of existing) announceDeleted(map);
  return { status: "saved", map: result };
}
