/**
 * ClaimAtlas Lite — versioned application state kept only in this browser.
 *
 * Contract (see lite/README.md):
 * - Every key Lite writes starts with LITE_KEY_PREFIX. The full edition uses
 *   `claimatlas.` keys on its own origin; Lite never reads, writes or removes
 *   anything outside its own prefix.
 * - The stored value is an envelope `{ schemaVersion, savedAt, state }`.
 *   Older schema versions are migrated forward one step at a time. A newer
 *   version (written by a later Lite release) or an unreadable value is never
 *   guessed at: loading reports it, and the user chooses to reset.
 * - No function here throws. Storage that is missing, blocked or full is
 *   reported as a status the page can show.
 */

export const LITE_KEY_PREFIX = "claimatlas-lite:";
export const STATE_KEY = `${LITE_KEY_PREFIX}state`;
export const CURRENT_SCHEMA_VERSION = 1;

export type LiteStateV1 = {
  /** When this browser's Lite workspace was first created (ISO 8601). */
  createdAt: string;
  /**
   * Unused: paper records and their text live in IndexedDB (lib/collection/store.ts),
   * because localStorage holds only a few MB. Kept so stored version-1 data stays valid.
   */
  papers: unknown[];
  /** Later slices fill these; the shell only establishes their shape. */
  maps: unknown[];
  /**
   * Unused: the claim drafts live in their own versioned key
   * (lib/drafts/store.ts), so damaged drafts can be reset without touching
   * the papers and the maps. Kept so stored version-1 data stays valid.
   */
  drafts: unknown[];
  settings: Record<string, unknown>;
};

export type LiteState = LiteStateV1;

export type Envelope = {
  schemaVersion: number;
  savedAt: string;
  state: unknown;
};

export type StateStorage = Pick<Storage, "getItem" | "setItem" | "removeItem"> & {
  readonly length?: number;
  key?: (index: number) => string | null;
};

/** Migrates the `state` of version N to version N + 1. */
export type Migration = (state: unknown) => unknown;
export type Migrations = Record<number, Migration>;

/** Version 1 is the first schema, so there is nothing to migrate yet. */
export const MIGRATIONS: Migrations = {};

export type LoadResult =
  | { status: "new"; state: LiteState }
  | { status: "loaded"; state: LiteState }
  | { status: "migrated"; state: LiteState; fromVersion: number }
  | { status: "corrupt"; reason: string }
  | { status: "incompatible"; foundVersion: number; reason: string }
  | { status: "unavailable"; reason: string };

export type SaveResult = { ok: true } | { ok: false; reason: string };

export function createInitialState(now: Date = new Date()): LiteState {
  return { createdAt: now.toISOString(), papers: [], maps: [], drafts: [], settings: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isLiteStateV1(value: unknown): value is LiteStateV1 {
  if (!isRecord(value)) return false;
  return (
    typeof value.createdAt === "string" &&
    !Number.isNaN(Date.parse(value.createdAt)) &&
    Array.isArray(value.papers) &&
    Array.isArray(value.maps) &&
    Array.isArray(value.drafts) &&
    isRecord(value.settings)
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Parses a stored envelope and brings it up to `targetVersion`.
 * Pure: it never touches storage, so it can be tested on its own.
 */
export function decodeEnvelope(
  raw: string,
  migrations: Migrations = MIGRATIONS,
  targetVersion: number = CURRENT_SCHEMA_VERSION,
  validate: (state: unknown) => boolean = isLiteStateV1,
): LoadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: "corrupt", reason: "The saved data is not readable." };
  }
  if (!isRecord(parsed) || !("state" in parsed)) {
    return { status: "corrupt", reason: "The saved data is not in the expected format." };
  }
  const version = parsed.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    return { status: "corrupt", reason: "The saved data has no valid version." };
  }
  if (version > targetVersion) {
    return {
      status: "incompatible",
      foundVersion: version,
      reason: `The saved data was written by a newer version of ClaimAtlas Lite (format ${version}; this page reads up to ${targetVersion}).`,
    };
  }

  let state: unknown = parsed.state;
  for (let v = version; v < targetVersion; v++) {
    const migrate = migrations[v];
    if (!migrate) {
      return {
        status: "incompatible",
        foundVersion: version,
        reason: `The saved data uses format ${version}, which this page cannot upgrade.`,
      };
    }
    try {
      state = migrate(state);
    } catch (error) {
      return {
        status: "corrupt",
        reason: `The saved data could not be upgraded from format ${v}: ${errorMessage(error)}`,
      };
    }
  }

  if (!validate(state)) {
    return { status: "corrupt", reason: "The saved data is incomplete or damaged." };
  }
  return version === targetVersion
    ? { status: "loaded", state: state as LiteState }
    : { status: "migrated", state: state as LiteState, fromVersion: version };
}

export function encodeEnvelope(
  state: LiteState,
  now: Date = new Date(),
  schemaVersion: number = CURRENT_SCHEMA_VERSION,
): string {
  const envelope: Envelope = {
    schemaVersion,
    savedAt: now.toISOString(),
    state,
  };
  return JSON.stringify(envelope);
}

export function saveState(
  storage: StateStorage,
  state: LiteState,
  now: Date = new Date(),
  schemaVersion: number = CURRENT_SCHEMA_VERSION,
): SaveResult {
  try {
    storage.setItem(STATE_KEY, encodeEnvelope(state, now, schemaVersion));
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: `This browser did not let ClaimAtlas Lite save: ${errorMessage(error)}` };
  }
}

/** Overrides for tests; the page always uses the defaults. */
export type SchemaOptions = {
  migrations?: Migrations;
  targetVersion?: number;
  validate?: (state: unknown) => boolean;
  /**
   * Whether a missing value starts a new workspace and saves it. A read that
   * must not create the workspace passes `false`: a panel that reads the
   * stored maps while it opens cannot make a workspace appear before the
   * shell has looked for one.
   */
  create?: boolean;
};

/**
 * Loads the state. A missing value starts a new workspace and saves it.
 * A migrated value is written back in the current format.
 * Corrupt or incompatible values are left in place untouched, so nothing is
 * lost until the user chooses to reset.
 */
export function loadState(
  storage: StateStorage | null | undefined,
  now: Date = new Date(),
  { migrations = MIGRATIONS, targetVersion = CURRENT_SCHEMA_VERSION, validate = isLiteStateV1, create = true }: SchemaOptions = {},
): LoadResult {
  if (!storage) {
    return { status: "unavailable", reason: "This browser has no local storage available to this page." };
  }
  let raw: string | null;
  try {
    raw = storage.getItem(STATE_KEY);
  } catch (error) {
    return { status: "unavailable", reason: `This browser blocked local storage: ${errorMessage(error)}` };
  }

  if (raw === null) {
    const state = createInitialState(now);
    if (!create) return { status: "new", state };
    const saved = saveState(storage, state, now, targetVersion);
    if (!saved.ok) return { status: "unavailable", reason: saved.reason };
    return { status: "new", state };
  }

  const result = decodeEnvelope(raw, migrations, targetVersion, validate);
  if (result.status === "migrated" && create) {
    const saved = saveState(storage, result.state, now, targetVersion);
    if (!saved.ok) return { status: "unavailable", reason: saved.reason };
  }
  return result;
}

/** Every key Lite owns in this storage. Keys of the full edition are never included. */
export function liteKeys(storage: StateStorage): string[] {
  const keys: string[] = [];
  if (typeof storage.length !== "number" || typeof storage.key !== "function") return [STATE_KEY];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null && key.startsWith(LITE_KEY_PREFIX)) keys.push(key);
  }
  if (!keys.includes(STATE_KEY)) keys.push(STATE_KEY);
  return keys;
}

/**
 * Removes everything Lite stored and starts a fresh workspace.
 * Only keys under LITE_KEY_PREFIX are touched.
 */
export function resetState(
  storage: StateStorage | null | undefined,
  now: Date = new Date(),
): LoadResult {
  if (!storage) {
    return { status: "unavailable", reason: "This browser has no local storage available to this page." };
  }
  try {
    for (const key of liteKeys(storage)) storage.removeItem(key);
  } catch (error) {
    return { status: "unavailable", reason: `This browser did not let ClaimAtlas Lite clear its data: ${errorMessage(error)}` };
  }
  const state = createInitialState(now);
  const saved = saveState(storage, state, now);
  if (!saved.ok) return { status: "unavailable", reason: saved.reason };
  return { status: "new", state };
}

/** Returns window.localStorage, or null when the browser refuses access. */
export function browserStorage(): StateStorage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}
