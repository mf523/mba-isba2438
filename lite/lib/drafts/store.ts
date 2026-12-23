/**
 * Claim drafts kept only in this browser (lite PRD L-5).
 *
 * Two things are kept here, in one store of its own:
 *
 * - The **auto-draft**: the claim as it is being written. It is written as
 *   the user types, so a reload brings the claim back, and it can be cleared
 *   on purpose. Only a claim that passes the length rule is kept, so a claim
 *   the page refuses never replaces a valid draft.
 * - The **saved drafts**: the claims the user chose to keep for later. They
 *   can be reused and deleted, and the same claim is never saved twice.
 *
 * The store has its own key and its own format version, so damaged or
 * unreadable drafts are reset on their own: the papers, the maps and the rest
 * of the workspace are never touched by a draft problem. Nothing here throws;
 * every function reports what happened instead.
 */
import { claimText, MAX_CLAIM_CHARACTERS, sameClaim } from "../claim-text";
import { browserStorage, LITE_KEY_PREFIX, type StateStorage } from "../local-state";

export const DRAFTS_KEY = `${LITE_KEY_PREFIX}drafts`;
export const DRAFT_SCHEMA_VERSION = 1;
/** The longest a personal claim may be (lite PRD L-5). The rule lives in `lib/claim-text.ts`. */
export { MAX_CLAIM_CHARACTERS, sameClaim };

/** A claim the user chose to keep for later. */
export type SavedDraft = {
  id: string;
  text: string;
  createdAt: string;
  updatedAt: string;
};

/** Everything the draft store holds. */
export type DraftsState = {
  /** The claim as it is being written. */
  auto: string;
  /** The claims kept for later, in the order they were saved. */
  saved: SavedDraft[];
};

/** What happened to a draft operation. */
export type DraftsOutcome = {
  /** The drafts as they are now in storage. */
  state: DraftsState;
  /** False when the change could not be carried out. */
  ok: boolean;
  /** A message for the user; empty when there is nothing to say. */
  reason: string;
  /** True when stored drafts that could not be read were dropped or reset. */
  recovered: boolean;
  /** True when the claim was already in the saved list. */
  duplicate: boolean;
};

export function emptyDrafts(): DraftsState {
  return { auto: "", saved: [] };
}

/** True for a well-formed saved draft; anything else is dropped, never guessed at. */
export function isSavedDraft(value: unknown): value is SavedDraft {
  if (!value || typeof value !== "object") return false;
  const draft = value as Record<string, unknown>;
  return (
    typeof draft.id === "string" &&
    typeof draft.text === "string" &&
    typeof draft.createdAt === "string" &&
    typeof draft.updatedAt === "string"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function newDraftId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

/**
 * Reads the stored drafts. Damaged entries are dropped and the rest is kept;
 * a store that cannot be read at all is reset, and the reset is reported.
 * `dropped` counts the entries that could not be read, so the user is told
 * that something was removed instead of losing it quietly.
 */
function decode(raw: string): { state: DraftsState; dropped: number } | { reason: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { reason: "Your saved drafts could not be read." };
  }
  if (!isRecord(parsed) || typeof parsed.schemaVersion !== "number" || !Number.isInteger(parsed.schemaVersion)) {
    return { reason: "Your saved drafts are not in the expected format." };
  }
  if (parsed.schemaVersion > DRAFT_SCHEMA_VERSION) {
    return {
      reason: `Your saved drafts were written by a newer version of ClaimAtlas Lite (format ${parsed.schemaVersion}; this page reads up to ${DRAFT_SCHEMA_VERSION}).`,
    };
  }
  if (parsed.schemaVersion < DRAFT_SCHEMA_VERSION) {
    return { reason: `Your saved drafts use format ${parsed.schemaVersion}, which this page cannot upgrade.` };
  }
  const state = parsed.state;
  if (!isRecord(state)) return { reason: "Your saved drafts are incomplete or damaged." };
  if (!Array.isArray(state.saved)) return { reason: "Your saved drafts are incomplete or damaged." };
  const auto = typeof state.auto === "string" ? state.auto : "";
  const saved = state.saved.filter(isSavedDraft);
  // The auto-draft that cannot be read is counted as well: it is dropped too.
  const dropped = state.saved.length - saved.length + (typeof state.auto === "string" ? 0 : 1);
  return { state: { auto, saved }, dropped };
}

function writeState(storage: StateStorage, state: DraftsState, now: Date = new Date()): boolean {
  try {
    storage.setItem(
      DRAFTS_KEY,
      JSON.stringify({ schemaVersion: DRAFT_SCHEMA_VERSION, savedAt: now.toISOString(), state }),
    );
    return true;
  } catch {
    return false;
  }
}

type Loaded = {
  state: DraftsState;
  ok: boolean;
  reason: string;
  recovered: boolean;
};

/**
 * Reads the drafts, and resets them when they cannot be read. Only the draft
 * store is reset: the papers and the maps of the workspace are untouched.
 */
function load(storage: StateStorage | null | undefined): Loaded {
  if (!storage) {
    return {
      state: emptyDrafts(),
      ok: false,
      reason: "This browser has no local storage available to this page, so your claim drafts are not kept.",
      recovered: false,
    };
  }
  let raw: string | null;
  try {
    raw = storage.getItem(DRAFTS_KEY);
  } catch (error) {
    return {
      state: emptyDrafts(),
      ok: false,
      reason: `This browser blocked local storage: ${errorMessage(error)}`,
      recovered: false,
    };
  }
  if (raw === null) return { state: emptyDrafts(), ok: true, reason: "", recovered: false };

  const decoded = decode(raw);
  if ("state" in decoded) {
    if (decoded.dropped > 0) {
      // Some drafts could not be read. The ones that can be read are kept, the
      // damaged ones are dropped, and the user is told that it happened.
      writeState(storage, decoded.state);
      const count = decoded.dropped;
      return {
        state: decoded.state,
        ok: true,
        reason: `${count} of your drafts could not be read and ${count === 1 ? "was" : "were"} removed. The drafts that could be read were kept.`,
        recovered: true,
      };
    }
    return { state: decoded.state, ok: true, reason: "", recovered: false };
  }
  // The drafts could not be read: they are reset, and only they are.
  const state = emptyDrafts();
  writeState(storage, state);
  return {
    state,
    ok: true,
    reason: `${decoded.reason} They were reset; your papers and maps were not changed.`,
    recovered: true,
  };
}

function outcome(loaded: Loaded, extra: Partial<DraftsOutcome> = {}): DraftsOutcome {
  return {
    state: loaded.state,
    ok: loaded.ok,
    reason: loaded.reason,
    recovered: loaded.recovered,
    duplicate: false,
    ...extra,
  };
}

/** The drafts as they are stored, with a reset reported when there was one. */
export function readDrafts(storage: StateStorage | null | undefined = browserStorage()): DraftsOutcome {
  return outcome(load(storage));
}

/**
 * Keeps the claim as it is being written. A claim longer than the limit is
 * not a draft: the stored draft stays as it was, so the valid claim the user
 * already had is never lost. The length is measured the same way the page
 * measures it, so a claim with spaces around it is not refused.
 */
export function writeAutoDraft(text: string, storage: StateStorage | null | undefined = browserStorage()): DraftsOutcome {
  if (!storage) return outcome(load(null));
  const loaded = load(storage);
  if (!loaded.ok) return outcome(loaded);
  const claim = claimText(text);
  if (claim.length > MAX_CLAIM_CHARACTERS) {
    return outcome(loaded, {
      ok: false,
      reason: `A claim can be at most ${MAX_CLAIM_CHARACTERS} characters; this one is ${claim.length}.`,
    });
  }
  const state = { ...loaded.state, auto: claim };
  const saved = writeState(storage, state);
  return outcome(loaded, {
    // A draft that could not be written is not reported as kept: the stored
    // draft stays as it was.
    state: saved ? state : loaded.state,
    ok: saved,
    reason: saved ? loaded.reason : "This browser did not let ClaimAtlas Lite save your claim draft.",
  });
}

/** Clears the auto-draft on purpose. The saved drafts are kept. */
export function clearAutoDraft(storage: StateStorage | null | undefined = browserStorage()): DraftsOutcome {
  if (!storage) return outcome(load(null));
  const loaded = load(storage);
  if (!loaded.ok) return outcome(loaded);
  const state = { ...loaded.state, auto: "" };
  const saved = writeState(storage, state);
  return outcome(loaded, {
    // A clear that could not be written is not reported as done: the stored
    // draft stays as it was.
    state: saved ? state : loaded.state,
    ok: saved,
    reason: saved ? loaded.reason : "This browser did not let ClaimAtlas Lite clear your claim draft.",
  });
}

/**
 * Adds a claim to the saved list. The same claim is never saved twice: the
 * list is read from storage again first, so a draft saved in another tab is
 * still there.
 */
export function saveSavedDraft(
  text: string,
  storage: StateStorage | null | undefined = browserStorage(),
  now: Date = new Date(),
): DraftsOutcome {
  if (!storage) return outcome(load(null));
  const loaded = load(storage);
  if (!loaded.ok) return outcome(loaded);
  const claim = claimText(text);
  if (!claim) return outcome(loaded, { ok: false, reason: "There is no claim to save." });
  if (claim.length > MAX_CLAIM_CHARACTERS) {
    return outcome(loaded, {
      ok: false,
      reason: `A claim can be at most ${MAX_CLAIM_CHARACTERS} characters; this one is ${claim.length}.`,
    });
  }
  if (loaded.state.saved.some((draft) => sameClaim(draft.text, claim))) {
    return outcome(loaded, { ok: true, reason: "This claim is already in your saved drafts.", duplicate: true });
  }
  const stamp = now.toISOString();
  const draft: SavedDraft = { id: newDraftId(), text: claim, createdAt: stamp, updatedAt: stamp };
  const state = { ...loaded.state, saved: [...loaded.state.saved, draft] };
  const saved = writeState(storage, state, now);
  return outcome(loaded, {
    // A draft that could not be written is not reported as kept: the list
    // stays as it was, so the page does not show a draft that is not there.
    state: saved ? state : loaded.state,
    ok: saved,
    reason: saved ? loaded.reason : "This browser did not let ClaimAtlas Lite save your draft.",
  });
}

/** Removes a saved draft. The auto-draft is a separate thing and is kept. */
export function deleteSavedDraft(
  id: string,
  storage: StateStorage | null | undefined = browserStorage(),
): DraftsOutcome {
  if (!storage) return outcome(load(null));
  const loaded = load(storage);
  if (!loaded.ok) return outcome(loaded);
  const state = { ...loaded.state, saved: loaded.state.saved.filter((draft) => draft.id !== id) };
  const saved = writeState(storage, state);
  return outcome(loaded, {
    // A deletion that could not be written is not reported as done: the list
    // stays as it was, so the page does not hide a draft that is still there.
    state: saved ? state : loaded.state,
    ok: saved,
    reason: saved ? loaded.reason : "This browser did not let ClaimAtlas Lite delete that draft.",
  });
}
