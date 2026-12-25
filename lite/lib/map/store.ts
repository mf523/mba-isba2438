/**
 * Maps live in the workspace envelope in localStorage (`state.maps`), so map
 * structure, review choices and removals survive reloads. The envelope shape
 * does not change: `maps` stays an array, only its entries gain meaning.
 *
 * Storage that is damaged or unwritable is never guessed at and never erased:
 * reads return what is valid, writes report a problem the page can show.
 */
import { announce } from "../changes";
import type { Claim } from "../collection/records";
import { browserStorage, loadState, saveState, type StateStorage } from "../local-state";
import { isClaimMap } from "./claim-map";
import { isFromPaper, splitKey, withoutClaim, type SavedMap } from "./content";
import { currentWorkspace } from "./manage";
import { isPaperMap, mergeFailures, sameJudgment, type MapFailure, type MapLink, type PaperMap, type Review } from "./map";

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
 * "replace". It takes time, so it names the saved map it began with (`base`,
 * null when there was none): what another tab changed since then is kept, a
 * removed claim above all. When that map was deleted or replaced since, a map
 * was opened from a file since, or all data was deleted (`workspace` is the one
 * the check began in, `currentWorkspace`), the result is not saved. `waiting`
 * are the choices that the browser refused to save before: the ones that still
 * count are saved with the result.
 */
export type MapEdit =
  | { kind: "selection"; claimId: string; selected: boolean }
  | LinkEdit
  | { kind: "remove-claim"; claimId: string }
  | { kind: "replace"; base?: PaperMap | null; workspace?: string | null; waiting?: readonly LinkEdit[] };

/**
 * A review or a removal. It names the link the user saw (`seen`), because
 * another tab may have put another judgment under its key. When it could not be
 * saved, `was` is what the saved map had under the key at that moment.
 */
export type LinkEdit = ({ kind: "review"; key: string; choice: Review } | { kind: "remove"; key: string }) & {
  seen?: MapLink;
  was?: SavedUnderKey;
};
export type SavedUnderKey = { link: MapLink | null; review: Review | null };

/**
 * Why a review or a removal was not saved, when the saved map does not have the
 * link the user saw: `gone` when it has no such link, `changed` when it has
 * another judgment in its place. Nothing was changed then.
 */
export type Refusal = { gone?: true; changed?: true };
export type MapSave = { map: PaperMap; problem: string | null } & Refusal;

/** Said instead of saving a review or a removal, when another tab has taken the link off the map. */
export const LINK_GONE =
  "This link is not on your saved map any more: it, or its claim, was taken off in another tab. Your choice was not saved.";
/** Said when another tab has replaced the judgment. The page then shows the one that is saved. */
export const LINK_CHANGED =
  "This link was changed in another tab, so your choice was not saved. Read the link as it is now, and choose again.";
export const CHECK_STOPPED = "The check that was running was stopped. You can start it again.";

/**
 * Whether a review or a removal is about a link that the saved map does not
 * have, or not with the judgment the user saw: another tab, which this tab has
 * not followed, took it off or checked the map again. The choice must not wait
 * for a link that is found afresh later, nor count for a judgment the user
 * never saw. Removing a link that is removed already is what the user asked for.
 */
export function refusalOf(
  saved: { links: readonly MapLink[]; removed: readonly string[] },
  edit: { kind: string; key?: string; seen?: MapLink },
): Refusal | null {
  if (edit.kind !== "review" && edit.kind !== "remove") return null;
  const link = saved.links.find((candidate) => candidate.key === edit.key);
  if (link) return edit.seen && !sameJudgment(edit.seen, link) ? { changed: true } : null;
  return edit.kind === "review" || !saved.removed.includes(edit.key!) ? { gone: true } : null;
}

/** What a saved map has under a link's key. */
export function savedUnder(saved: SavedMap | null | undefined, key: string): SavedUnderKey {
  return { link: saved?.links.find((link) => link.key === key) ?? null, review: saved?.reviews[key] ?? null };
}

const sameLink = (a: MapLink | null, b: MapLink | null) => (a && b ? sameJudgment(a, b) : a === b);
const hasClaimOf = (map: SavedMap, key: string) => !isFromPaper(map) || map.claimIds.includes(splitKey(key)?.claimId ?? "");

/**
 * True when another tab took a link off the saved map or replaced its judgment
 * since the map was saved as `before` (null when there was none).
 */
export function changedSince(before: SavedMap | null, saved: SavedMap, key: string): boolean {
  return (
    !sameLink(savedUnder(before, key).link, savedUnder(saved, key).link) ||
    (saved.removed.includes(key) && !before?.removed.includes(key)) ||
    (!!before && hasClaimOf(before, key) && !hasClaimOf(saved, key))
  );
}

/**
 * Whether a choice that could not be saved still counts on `map`, which is the
 * saved map or what a check made of it. A review counts only on the judgment
 * the user saw, and not when another tab has saved a review of the link since.
 * A removal counts while the saved map has the same under its key as when the
 * user removed the link: it is about the paper, not about its judgment. When
 * the saved map has another link there now, that link must be the one the user
 * saw, whatever the check found.
 */
function stillCounts(map: SavedMap, saved: SavedMap | null, edit: LinkEdit): boolean {
  if (!hasClaimOf(map, edit.key)) return false;
  const { link } = savedUnder(map, edit.key);
  const onSeen = !!link && (!edit.seen || sameJudgment(edit.seen, link));
  if (!saved) return onSeen || edit.kind === "remove";
  const now = savedUnder(saved, edit.key);
  if (edit.kind === "review") return onSeen && (!edit.was || now.review === edit.was.review || now.review === edit.choice);
  if (saved.removed.includes(edit.key) || (edit.was && sameLink(now.link, edit.was.link))) return true;
  return now.link ? !edit.seen || sameJudgment(edit.seen, now.link) : onSeen;
}

/** What a check that is saved builds on: the saved map and the workspace it began with, and the choices that waited for it. */
type CheckEdit = { base?: SavedMap | null; workspace?: string | null; waiting?: readonly LinkEdit[] };

/** Said instead of saving the result of a check whose map is not the one that is saved now. */
export const MAP_GONE = "This map was deleted or replaced while it was being checked, so the result was not saved.";
/** Said when the check began without a saved map, and one from a file is saved now. */
export const MAP_OPENED = "A map was opened from a file while this check was running, so the result was not saved. The opened map is under Your maps.";
/** Said when a map was opened on this page while a check was running in the panel that shows it. */
export const STOPPED_BY_OPENING = "A map was opened while a check was running, so the check was stopped and its result was not saved.";
/** Said instead of saving the result of a check that began before all data was deleted. */
export const DATA_ERASED = "Your data was deleted while this map was being checked, so the result was not saved.";

/**
 * True when all data was deleted since the check began, here or in another tab.
 * To be asked before the workspace is loaded for a save, which creates a missing
 * one. Data that cannot be opened was not deleted: the save says what is wrong.
 */
export function erasedSince({ workspace }: CheckEdit, storage: StateStorage): boolean {
  return workspace !== undefined && "state" in loadState(storage, undefined, { create: false }) && currentWorkspace(storage) !== workspace;
}

/**
 * True when the saved map is not the one the check began with: that one was
 * deleted or replaced since, or there was none and a map was opened from a file
 * since. A first map that another tab's check saved meanwhile does not count.
 */
export function mapGoneSince({ base }: CheckEdit, saved: SavedMap | null | undefined): boolean {
  if (base === undefined) return false;
  return base ? saved?.id !== base.id || saved.opened !== base.opened : !!saved?.opened;
}

/** What to say then. */
export const goneNote = ({ base }: CheckEdit) => (base ? MAP_GONE : MAP_OPENED);

/**
 * Why a check that has read the papers must stop, or null when it can go on:
 * what it would build on is not the map it began with. While the saved data
 * cannot be opened that is not known, and the save says what is wrong.
 */
export function stopNote(check: CheckEdit, saved: SavedMap | null, storage: StateStorage | null | undefined = browserStorage()): string | null {
  if (!storage || !("state" in loadState(storage, undefined, { create: false })) || !mapGoneSince(check, saved)) return null;
  return erasedSince(check, storage) ? DATA_ERASED : goneNote(check);
}

/**
 * The result of a check without the removals that wait to be saved. The check
 * began with them, but they are not saved yet: `withWaiting` decides on them.
 */
export function withoutWaitingRemovals<M extends SavedMap>(checked: M, { waiting = [] }: CheckEdit): M {
  return withoutWaiting(checked, waiting.filter(({ kind }) => kind === "remove"));
}

/**
 * The result of a check with the choices that waited for it, as far as they
 * still count. A removal that does not count leaves the link that another tab
 * saved: the check did not look at it, or began before it was there.
 */
export function withWaiting<M extends SavedMap>(
  checked: M,
  saved: SavedMap | null,
  { base, waiting = [] }: CheckEdit,
  apply: (map: M, edits: readonly LinkEdit[]) => M,
): M {
  const counting = waiting.filter((edit) => stillCounts(checked, saved, edit));
  const result = apply(checked, counting);
  const kept = waiting.flatMap((edit) => {
    const { link } = savedUnder(saved, edit.key);
    if (edit.kind !== "remove" || counting.includes(edit) || !link || !hasClaimOf(result, edit.key)) return [];
    const found = savedUnder(result, edit.key).link;
    return !found || (base !== undefined && !sameLink(savedUnder(base, edit.key).link, link)) ? [link] : [];
  });
  if (!kept.length) return result;
  return { ...result, links: [...result.links.filter(({ key }) => !kept.some((link) => link.key === key)), ...kept] };
}

/** The choices that a check left out, because their link is not what the user saw any more. */
export function leftOutOf(map: SavedMap, waiting: readonly LinkEdit[]): LinkEdit[] {
  return waiting.filter((edit) => (edit.kind === "review" ? map.reviews[edit.key] !== edit.choice : !map.removed.includes(edit.key)));
}

/** Said after such a check. */
export function leftOutNote(count: number): string {
  if (!count) return "";
  return count === 1
    ? " A choice that could not be saved before was left out, because its link has changed since. Read the link as it is now, and choose again."
    : ` ${count} choices that could not be saved before were left out, because their links have changed since. Read the links as they are now, and choose again.`;
}

/** The choices among some edits: the ones that are about one link. */
export function linkEdits(edits: readonly MapEdit[]): LinkEdit[] {
  return edits.filter((edit): edit is LinkEdit => "key" in edit);
}

/** A map on a page without choices that wait to be saved: a check adds them to its result, if they still count. */
export function withoutWaiting<M extends SavedMap>(map: M, waiting: readonly LinkEdit[]): M {
  const waits = (kind: LinkEdit["kind"], key: string) => waiting.some((edit) => edit.kind === kind && edit.key === key);
  return {
    ...map,
    reviews: Object.fromEntries(Object.entries(map.reviews).filter(([key]) => !waits("review", key))),
    removed: map.removed.filter((key) => !waits("remove", key)),
  };
}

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
  const check = edit.kind === "replace" ? edit : {};
  const notSaved = () => withWaiting(updated, null, check, withEdits);
  if (!storage) {
    return { map: notSaved(), problem: "This browser has no local storage available, so map choices were not kept." };
  }
  if (erasedSince(check, storage)) return { map: notSaved(), problem: DATA_ERASED };
  const load = loadState(storage);
  if (load.status !== "new" && load.status !== "loaded" && load.status !== "migrated") {
    return {
      map: notSaved(),
      problem: `Your saved Lite data could not be opened, so map choices were not kept in this browser. ${load.reason}`,
    };
  }
  const current = load.state.maps.filter(isPaperMap);
  const same = current.find((candidate) => candidate.rootPaperId === updated.rootPaperId);
  if (mapGoneSince(check, same)) return { map: notSaved(), problem: goneNote(check) };
  const refusal = same && refusalOf(same, edit);
  if (refusal) return { map: same, problem: null, ...refusal };
  const merged = withWaiting(same ? applyEdit(same, withoutWaitingRemovals(updated, check), edit) : updated, same ?? null, check, withEdits);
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
    case "replace": {
      // A re-check or saved-map verification rebuilt the links. A link the
      // user removed stays removed, in the saved links too, and review
      // choices in storage win: they are at least as fresh as the
      // checker's snapshot.
      const result = edit.base ? withChangesSince(edit.base, current, updated) : updated;
      return {
        ...current,
        claims: result.claims,
        claimIds: result.claimIds,
        links: result.links.filter((link) => !current.removed.includes(link.key)),
        reviews: { ...result.reviews, ...current.reviews },
        removed: [...new Set([...current.removed, ...result.removed])],
        failures: mergeFailures(current.failures, result.failures),
        builtAt: result.builtAt,
      };
    }
  }
}

/**
 * The result of a check with what happened to the saved map while it ran:
 * `base` is the map as it was saved when the check began, `current` as it is
 * saved now. A claim that was taken out in the meantime is out of the result
 * too, one that was ticked is in it, and a review choice, removal or failure
 * note that went with its claim does not come back. Claims are compared only
 * where both maps know them: two tabs can hold different readings of a paper.
 */
function withChangesSince(base: PaperMap, current: PaperMap, result: PaperMap): PaperMap {
  const isOffered = (map: PaperMap, id: string) => map.claims.some((claim) => claim.id === id);
  const takenOut = new Set(base.claimIds.filter((id) => isOffered(current, id) && !current.claimIds.includes(id)));
  const claimIds = result.claimIds.filter((id) => !takenOut.has(id));
  const added = current.claimIds.filter(
    (id) => isOffered(base, id) && !base.claimIds.includes(id) && isOffered(result, id) && !claimIds.includes(id),
  );
  const isTakenOut = (key: string) => takenOut.has(splitKey(key)?.claimId ?? "");
  const isGone = (key: string) => isTakenOut(key) || (key in base.reviews && !(key in current.reviews));
  const sameFailure = (a: MapFailure) => (b: MapFailure) => a.key === b.key && a.reason === b.reason;
  return {
    ...result,
    claimIds: [...claimIds, ...added],
    links: [
      ...result.links.filter((link) => !takenOut.has(link.claimId)),
      ...current.links.filter((link) => added.includes(link.claimId)),
    ],
    reviews: Object.fromEntries(Object.entries(result.reviews).filter(([key]) => !isGone(key))),
    removed: result.removed.filter((key) => !isTakenOut(key) && (!base.removed.includes(key) || current.removed.includes(key))),
    failures: result.failures.filter(
      (failure) =>
        !takenOut.has(failure.claimId) &&
        (!base.failures.some(sameFailure(failure)) || current.failures.some(sameFailure(failure))),
    ),
  };
}

/**
 * The claims a check looks for: the ones selected in the saved map now, with
 * what the user ticked, unticked and took off in this tab on top (`edits`, as
 * far as the saved map does not have them yet). A claim that is ticked here
 * only because this tab read the map before another tab removed the claim is
 * left out. A claim the saved map does not know was never removed from it, so
 * the tab's own tick counts.
 */
export function claimsToCheck(
  saved: PaperMap,
  view: { claims: readonly Claim[]; selected: Iterable<string>; edits: readonly MapEdit[] },
): string[] {
  const chosen = new Map(view.edits.flatMap((edit) => ("claimId" in edit ? [[edit.claimId, edit.kind === "selection" && edit.selected] as const] : [])));
  const offered = new Set(view.claims.map(({ id }) => id));
  const known = new Set(saved.claims.map(({ id }) => id));
  const kept = saved.claimIds.filter((id) => offered.has(id) && chosen.get(id) !== false);
  const own = [...view.selected].filter((id) => !kept.includes(id) && (chosen.get(id) === true || !known.has(id)));
  return [...kept, ...own];
}

/** Adds an edit to the ones that are not in the saved map, in place of those it overrules. */
export function withPendingEdit<Edit extends MapEdit>(edits: readonly Edit[], edit: Edit, inSavedMap: boolean): Edit[] {
  const overruled = (other: Edit) => {
    if (edit.kind === "replace") return inSavedMap;
    if (edit.kind === "remove-claim") {
      return "claimId" in other ? other.claimId === edit.claimId : "key" in other && splitKey(other.key)?.claimId === edit.claimId;
    }
    // Also a claim that could not be taken off: ticking it again is what the user wants now.
    if (edit.kind === "selection") return "claimId" in other && other.claimId === edit.claimId;
    // A review of a link that the user removed after it means nothing any more.
    return "key" in other && other.key === edit.key && (edit.kind === "remove" || other.kind === edit.kind);
  };
  const kept = edits.filter((other) => !overruled(other));
  return inSavedMap || edit.kind === "replace" ? kept : [...kept, edit];
}

/**
 * The edits that still mean something for a check of `claimIds`: a choice the
 * browser refused to save is dropped when another tab has taken its link or its
 * claim off the saved map since.
 */
export function editsFor(saved: PaperMap, claimIds: readonly string[], edits: readonly MapEdit[]): MapEdit[] {
  return edits.filter((edit) => !("key" in edit) || (claimIds.includes(splitKey(edit.key)?.claimId ?? "") && !saved.removed.includes(edit.key)));
}

/**
 * The edits that could not be saved and still mean something on the saved map,
 * when it is read again: a choice only on the link the user made it on. A
 * choice on a link that only a check in this tab found, and that was never on
 * the saved map, waits for the next check.
 */
export function editsOn<Edit extends MapEdit>(saved: SavedMap, edits: readonly Edit[]): Edit[] {
  const waits = (edit: LinkEdit) =>
    !!edit.was && !edit.was.link && !savedUnder(saved, edit.key).link && !saved.removed.includes(edit.key) && hasClaimOf(saved, edit.key);
  return edits.filter((edit) => !("key" in edit) || stillCounts(saved, saved, edit) || waits(edit));
}

/** The removals that a check starts with, so that it does not look at those links again. Reviews wait for its result. */
export function removalsFor(saved: SavedMap, waiting: readonly LinkEdit[]): LinkEdit[] {
  return waiting.filter((edit) => edit.kind === "remove" && stillCounts(saved, saved, edit));
}

/** A map with edits that could not be saved. Selections are left to `claimsToCheck`. */
export function withEdits(map: PaperMap, edits: readonly MapEdit[]): PaperMap {
  return edits.reduce((result, edit) => (edit.kind === "selection" || edit.kind === "replace" ? result : applyEdit(result, result, edit)), map);
}

export { NEW_MAP_ID } from "./map";
