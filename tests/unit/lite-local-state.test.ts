import { describe, expect, it } from "vitest";
import {
  CURRENT_SCHEMA_VERSION,
  LITE_KEY_PREFIX,
  STATE_KEY,
  createInitialState,
  decodeEnvelope,
  encodeEnvelope,
  isLiteStateV1,
  loadState,
  resetState,
  saveState,
  type Migrations,
} from "../../lite/lib/local-state";

const NOW = new Date("2026-12-21T12:00:00.000Z");
const LATER = new Date("2026-12-22T08:30:00.000Z");
const FULL_EDITION_KEY = "claimatlas.claimDraft.v1";

function fakeStorage(initial: Record<string, string> = {}, opts: { failGet?: boolean; failSet?: boolean } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => {
      if (opts.failGet) throw new Error("SecurityError: access denied");
      return map.has(k) ? map.get(k)! : null;
    },
    setItem: (k: string, v: string) => {
      if (opts.failSet) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe("Lite local state: first open and reload", () => {
  it("creates and saves a new versioned workspace when nothing is stored", () => {
    const s = fakeStorage();
    const result = loadState(s, NOW);
    expect(result).toEqual({ status: "new", state: createInitialState(NOW) });

    const stored = JSON.parse(s.map.get(STATE_KEY)!);
    expect(stored).toEqual({
      schemaVersion: CURRENT_SCHEMA_VERSION,
      savedAt: NOW.toISOString(),
      state: createInitialState(NOW),
    });
  });

  it("returns the same workspace after a reload", () => {
    const s = fakeStorage();
    loadState(s, NOW);
    const again = loadState(s, LATER);
    expect(again.status).toBe("loaded");
    if (again.status !== "loaded") return;
    expect(again.state.createdAt).toBe(NOW.toISOString());
  });

  it("round-trips saved changes", () => {
    const s = fakeStorage();
    const state = { ...createInitialState(NOW), settings: { theme: "light" } };
    expect(saveState(s, state, NOW)).toEqual({ ok: true });
    const loaded = loadState(s, LATER);
    expect(loaded).toEqual({ status: "loaded", state });
  });

  it("only uses keys under the Lite prefix and never touches full-edition keys", () => {
    const s = fakeStorage({ [FULL_EDITION_KEY]: '{"text":"keep me"}' });
    loadState(s, NOW);
    resetState(s, LATER);
    expect(STATE_KEY.startsWith(LITE_KEY_PREFIX)).toBe(true);
    expect(FULL_EDITION_KEY.startsWith(LITE_KEY_PREFIX)).toBe(false);
    expect(s.map.get(FULL_EDITION_KEY)).toBe('{"text":"keep me"}');
    expect([...s.map.keys()].sort()).toEqual([FULL_EDITION_KEY, STATE_KEY].sort());
  });
});

describe("Lite local state: migrations", () => {
  const v1State = createInitialState(NOW);
  // A hypothetical history: format 1 stored `created`, format 2 renamed it.
  const migrations: Migrations = {
    1: (state) => {
      const { created, ...rest } = state as { created: string };
      return { ...rest, createdAt: created };
    },
    2: (state) => ({ ...(state as object), settings: {} }),
  };
  const validateV3 = (state: unknown) => isLiteStateV1(state);

  it("migrates step by step from an older format", () => {
    const old = JSON.stringify({
      schemaVersion: 1,
      savedAt: NOW.toISOString(),
      state: { created: v1State.createdAt, papers: [], maps: [], drafts: [] },
    });
    const result = decodeEnvelope(old, migrations, 3, validateV3);
    expect(result).toEqual({ status: "migrated", fromVersion: 1, state: v1State });
  });

  it("writes a migrated workspace back in the current format", () => {
    // Pretend the current format is 2 and an upgrade from format 1 exists.
    const s = fakeStorage({
      [STATE_KEY]: JSON.stringify({ schemaVersion: 1, savedAt: NOW.toISOString(), state: { legacy: true } }),
    });
    const options = { migrations: { 1: () => v1State } as Migrations, targetVersion: 2 };
    expect(loadState(s, LATER, options)).toEqual({ status: "migrated", fromVersion: 1, state: v1State });
    expect(JSON.parse(s.map.get(STATE_KEY)!)).toEqual({
      schemaVersion: 2,
      savedAt: LATER.toISOString(),
      state: v1State,
    });
    expect(loadState(s, LATER, options)).toEqual({ status: "loaded", state: v1State });
  });

  it("treats format 0 as corrupt: versions start at 1", () => {
    const raw = JSON.stringify({ schemaVersion: 0, savedAt: "x", state: {} });
    const s = fakeStorage({ [STATE_KEY]: raw });
    expect(loadState(s, NOW, { migrations: { 0: () => v1State } }).status).toBe("corrupt");
    expect(s.map.get(STATE_KEY)).toBe(raw);
  });

  it("reports a missing migration step as incompatible", () => {
    const old = JSON.stringify({ schemaVersion: 1, state: {} });
    const result = decodeEnvelope(old, {}, 3, validateV3);
    expect(result.status).toBe("incompatible");
  });

  it("reports a migration that throws as corrupt instead of throwing", () => {
    const old = JSON.stringify({ schemaVersion: 1, state: {} });
    const broken: Migrations = {
      1: () => {
        throw new Error("boom");
      },
    };
    const result = decodeEnvelope(old, broken, 2);
    expect(result.status).toBe("corrupt");
    if (result.status === "corrupt") expect(result.reason).toContain("boom");
  });

  it("reports a migration result that fails validation as corrupt", () => {
    const old = JSON.stringify({ schemaVersion: 1, state: {} });
    const result = decodeEnvelope(old, { 1: () => ({ nope: true }) }, 2);
    expect(result.status).toBe("corrupt");
  });
});

describe("Lite local state: corrupt or incompatible data", () => {
  const cases: Array<[string, string]> = [
    ["not JSON", "{not json"],
    ["JSON but not an object", "[1,2,3]"],
    ["no state field", JSON.stringify({ schemaVersion: 1 })],
    ["no version", JSON.stringify({ state: createInitialState(NOW) })],
    ["a non-integer version", JSON.stringify({ schemaVersion: "1", state: createInitialState(NOW) })],
    ["a state with missing fields", JSON.stringify({ schemaVersion: 1, state: { createdAt: NOW.toISOString() } })],
    [
      "a state with an invalid date",
      JSON.stringify({ schemaVersion: 1, state: { ...createInitialState(NOW), createdAt: "yesterday" } }),
    ],
  ];

  it.each(cases)("reports %s as corrupt and leaves it in place", (_label, raw) => {
    const s = fakeStorage({ [STATE_KEY]: raw });
    const result = loadState(s, NOW);
    expect(result.status).toBe("corrupt");
    if (result.status === "corrupt") expect(result.reason.length).toBeGreaterThan(0);
    expect(s.map.get(STATE_KEY)).toBe(raw);
  });

  it("reports data from a newer Lite version as incompatible and leaves it in place", () => {
    const raw = JSON.stringify({ schemaVersion: CURRENT_SCHEMA_VERSION + 1, savedAt: NOW.toISOString(), state: {} });
    const s = fakeStorage({ [STATE_KEY]: raw });
    const result = loadState(s, NOW);
    expect(result).toMatchObject({ status: "incompatible", foundVersion: CURRENT_SCHEMA_VERSION + 1 });
    expect(s.map.get(STATE_KEY)).toBe(raw);
  });
});

describe("Lite local state: reset", () => {
  it("replaces corrupt data with a fresh workspace", () => {
    const s = fakeStorage({ [STATE_KEY]: "{not json" });
    expect(loadState(s, NOW).status).toBe("corrupt");
    expect(resetState(s, LATER)).toEqual({ status: "new", state: createInitialState(LATER) });
    expect(loadState(s, LATER).status).toBe("loaded");
  });

  it("removes every Lite key, including ones later slices add, and nothing else", () => {
    const s = fakeStorage({
      [STATE_KEY]: "{not json",
      [`${LITE_KEY_PREFIX}future-slice`]: "x",
      [FULL_EDITION_KEY]: "keep",
      "unrelated-site-key": "keep",
    });
    resetState(s, LATER);
    expect([...s.map.keys()].sort()).toEqual([FULL_EDITION_KEY, STATE_KEY, "unrelated-site-key"].sort());
  });

  it("works on storage that cannot list its keys", () => {
    const s = fakeStorage({ [STATE_KEY]: "{not json" });
    const minimal = { getItem: s.getItem, setItem: s.setItem, removeItem: s.removeItem };
    expect(resetState(minimal, LATER).status).toBe("new");
  });
});

describe("Lite local state: unavailable storage never throws", () => {
  it("reports missing storage", () => {
    expect(loadState(null, NOW).status).toBe("unavailable");
    expect(resetState(undefined, NOW).status).toBe("unavailable");
  });

  it("reports storage that refuses reads", () => {
    const result = loadState(fakeStorage({}, { failGet: true }), NOW);
    expect(result.status).toBe("unavailable");
    if (result.status === "unavailable") expect(result.reason).toContain("SecurityError");
  });

  it("reports storage that refuses writes (for example, when full)", () => {
    const s = fakeStorage({}, { failSet: true });
    expect(loadState(s, NOW).status).toBe("unavailable");
    expect(saveState(s, createInitialState(NOW), NOW)).toMatchObject({ ok: false });
    expect(resetState(s, NOW).status).toBe("unavailable");
  });

  it("encodes the envelope with the current version", () => {
    expect(JSON.parse(encodeEnvelope(createInitialState(NOW), NOW)).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  });
});
