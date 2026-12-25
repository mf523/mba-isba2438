/**
 * What one part of the page tells the others about the user's data.
 *
 * Deleting a paper or a map, and erasing everything, must take effect
 * everywhere at once: a check that is still running would otherwise save a
 * deleted paper's links again, and another open tab would write a deleted map
 * back with its next edit. These messages go to every panel of this page and,
 * for the deletions, to the other Lite tabs of this browser. They stay in the
 * browser: `BroadcastChannel` reaches only pages of the same origin.
 */
import type { SavedMap } from "./map/content";

/** A deletion, which every open Lite tab has to follow. */
export type Deletion =
  /**
   * `opened`: the marks of the maps from files that were saved when the paper was deleted, if there
   * were any. A tab can hear of it late: a map with another mark was opened after the deletion.
   */
  | { kind: "paper-deleted"; paperId: string; opened?: string[] }
  | { kind: "map-deleted"; rootPaperId: string | null; claimId: string | null }
  /** Everything is being deleted: let go of the data and write nothing. */
  | { kind: "erasing" }
  /** The deletion is over, whether or not all of it worked. */
  | { kind: "erased" };

export type Change =
  | Deletion
  /** The saved maps changed in this tab. */
  | { kind: "maps-saved" }
  /** The papers that are ready changed, and maps from files were given the papers they were missing. */
  | { kind: "papers-changed"; ready: { id: string }[] }
  /** The user asked to see a saved map. */
  | { kind: "open-map"; map: SavedMap };

const CHANNEL = "claimatlas-lite";

const listeners = new Set<(change: Change) => void>();
let channel: BroadcastChannel | null = null;

function isDeletion(value: unknown): value is Deletion {
  if (!value || typeof value !== "object") return false;
  const change = value as Record<string, unknown>;
  const idOrNull = (id: unknown) => id === null || typeof id === "string";
  const idsOrNone = (ids: unknown) => ids === undefined || (Array.isArray(ids) && ids.every((id) => typeof id === "string"));
  return (
    change.kind === "erasing" ||
    change.kind === "erased" ||
    (change.kind === "paper-deleted" && typeof change.paperId === "string" && idsOrNone(change.opened)) ||
    (change.kind === "map-deleted" && idOrNull(change.rootPaperId) && idOrNull(change.claimId))
  );
}

function tell(change: Change) {
  for (const listener of [...listeners]) listener(change);
}

function otherTabs(): BroadcastChannel | null {
  if (channel || typeof window === "undefined" || typeof BroadcastChannel !== "function") return channel;
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => {
    if (isDeletion(event.data)) tell(event.data);
  };
  return channel;
}

/** Tells every panel of this page, and the other tabs when it is a deletion. */
export function announce(change: Change) {
  tell(change);
  if (isDeletion(change)) otherTabs()?.postMessage(change);
}

/** Listens until the returned function is called. */
export function onChange(listener: (change: Change) => void): () => void {
  otherTabs();
  listeners.add(listener);
  return () => listeners.delete(listener);
}
