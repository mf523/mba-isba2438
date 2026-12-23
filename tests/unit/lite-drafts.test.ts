import { describe, expect, it } from "vitest";
import {
  clearAutoDraft,
  deleteSavedDraft,
  DRAFTS_KEY,
  DRAFT_SCHEMA_VERSION,
  MAX_CLAIM_CHARACTERS,
  readDrafts,
  saveSavedDraft,
  writeAutoDraft,
} from "../../lite/lib/drafts/store";
import { STATE_KEY } from "../../lite/lib/local-state";

/**
 * Unit tests for the claim drafts (Linear LRR-6, lite PRD L-5): the
 * auto-draft that survives a reload, the saved list that can be reused and
 * deleted, the length rule, and what happens when the stored drafts cannot
 * be read.
 */

const NOW = new Date("2026-12-23T08:00:00.000Z");
const CLAIM = "Restored marshes store more carbon than unrestored ones.";

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    length: map.size,
    key: (index: number) => [...map.keys()][index] ?? null,
  };
}

describe("Lite drafts: the auto-draft", () => {
  it("keeps the claim as it is written, so a reload brings it back", () => {
    const storage = fakeStorage();
    const written = writeAutoDraft(CLAIM, storage);
    expect(written.ok).toBe(true);
    // A reload reads the store again, from scratch.
    const reloaded = readDrafts(storage);
    expect(reloaded.state.auto).toBe(CLAIM);
    expect(reloaded.recovered).toBe(false);
  });

  it("clears the auto-draft on purpose, and keeps the saved drafts", () => {
    const storage = fakeStorage();
    writeAutoDraft(CLAIM, storage);
    saveSavedDraft(CLAIM, storage, NOW);
    const cleared = clearAutoDraft(storage);
    expect(cleared.ok).toBe(true);
    expect(cleared.state.auto).toBe("");
    expect(cleared.state.saved).toHaveLength(1);
    expect(readDrafts(storage).state.auto).toBe("");
  });

  it("does not replace a valid draft with a claim that is too long", () => {
    const storage = fakeStorage();
    writeAutoDraft(CLAIM, storage);
    const tooLong = writeAutoDraft("x".repeat(MAX_CLAIM_CHARACTERS + 1), storage);
    expect(tooLong.ok).toBe(false);
    // The valid draft the user already had is not lost.
    expect(readDrafts(storage).state.auto).toBe(CLAIM);
  });

  it("measures a claim with spaces around it the way the page measures it", () => {
    const storage = fakeStorage();
    // 495 characters of claim with blank lines after it: the page counts the
    // claim without them, so the store must not refuse it either.
    const claim = "x".repeat(495);
    const written = writeAutoDraft(`${claim}\n\n\n`, storage);
    expect(written.ok).toBe(true);
    expect(readDrafts(storage).state.auto).toBe(claim);
  });

  it("refuses a claim that is too long once the spaces around it are left out", () => {
    const storage = fakeStorage();
    writeAutoDraft(CLAIM, storage);
    const tooLong = writeAutoDraft(`${"x".repeat(MAX_CLAIM_CHARACTERS + 1)}\n\n`, storage);
    expect(tooLong.ok).toBe(false);
    expect(tooLong.reason).toContain(String(MAX_CLAIM_CHARACTERS));
    // The valid draft the user already had is not lost.
    expect(readDrafts(storage).state.auto).toBe(CLAIM);
  });

  it("writes the auto-draft without losing the saved drafts", () => {
    const storage = fakeStorage();
    saveSavedDraft(CLAIM, storage, NOW);
    writeAutoDraft("Another claim about soil carbon.", storage);
    const read = readDrafts(storage);
    expect(read.state.auto).toBe("Another claim about soil carbon.");
    expect(read.state.saved.map((draft) => draft.text)).toEqual([CLAIM]);
  });
});

describe("Lite drafts: the length rule", () => {
  it("accepts a claim of exactly 500 characters", () => {
    const storage = fakeStorage();
    const claim = "x".repeat(MAX_CLAIM_CHARACTERS);
    const saved = saveSavedDraft(claim, storage, NOW);
    expect(saved.ok).toBe(true);
    expect(saved.state.saved).toHaveLength(1);
    expect(saved.state.saved[0].text).toHaveLength(MAX_CLAIM_CHARACTERS);
  });

  it("refuses a claim of 501 characters and says why", () => {
    const storage = fakeStorage();
    const saved = saveSavedDraft("x".repeat(MAX_CLAIM_CHARACTERS + 1), storage, NOW);
    expect(saved.ok).toBe(false);
    expect(saved.reason).toContain(String(MAX_CLAIM_CHARACTERS));
    expect(saved.state.saved).toHaveLength(0);
  });

  it("refuses an empty claim", () => {
    const storage = fakeStorage();
    const saved = saveSavedDraft("   ", storage, NOW);
    expect(saved.ok).toBe(false);
    expect(saved.state.saved).toHaveLength(0);
  });
});

describe("Lite drafts: the saved list", () => {
  it("adds a saved draft that can be read back and reused", () => {
    const storage = fakeStorage();
    const saved = saveSavedDraft(CLAIM, storage, NOW);
    expect(saved.ok).toBe(true);
    expect(saved.duplicate).toBe(false);
    const read = readDrafts(storage);
    expect(read.state.saved).toHaveLength(1);
    expect(read.state.saved[0].text).toBe(CLAIM);
    expect(read.state.saved[0].id).toBeTruthy();
  });

  it("never saves the same claim twice, and leaves the saved draft as it was", () => {
    const storage = fakeStorage();
    const first = saveSavedDraft(CLAIM, storage, NOW);
    const again = saveSavedDraft(`  ${CLAIM.toUpperCase()}  `, storage, NOW);
    expect(again.duplicate).toBe(true);
    expect(again.reason).toContain("already");
    expect(again.state.saved).toHaveLength(1);
    // The saved draft was not corrupted by the second attempt.
    expect(again.state.saved[0].id).toBe(first.state.saved[0].id);
    expect(again.state.saved[0].text).toBe(CLAIM);
    expect(again.state.saved[0].createdAt).toBe(NOW.toISOString());
  });

  it("deletes a saved draft and leaves the others alone", () => {
    const storage = fakeStorage();
    saveSavedDraft(CLAIM, storage, NOW);
    saveSavedDraft("A second claim about rewetting.", storage, NOW);
    const removed = deleteSavedDraft(readDrafts(storage).state.saved[0].id, storage);
    expect(removed.ok).toBe(true);
    expect(removed.state.saved.map((draft) => draft.text)).toEqual(["A second claim about rewetting."]);
  });

  it("leaves an empty list when the last saved draft is deleted", () => {
    const storage = fakeStorage();
    saveSavedDraft(CLAIM, storage, NOW);
    const removed = deleteSavedDraft(readDrafts(storage).state.saved[0].id, storage);
    expect(removed.state.saved).toEqual([]);
    expect(readDrafts(storage).state.saved).toEqual([]);
  });
});

describe("Lite drafts: storage that cannot be read", () => {
  it("resets drafts that cannot be read, and says so", () => {
    const storage = fakeStorage({ [DRAFTS_KEY]: "{not json" });
    const read = readDrafts(storage);
    expect(read.recovered).toBe(true);
    expect(read.reason).toContain("reset");
    expect(read.state.saved).toEqual([]);
    expect(read.state.auto).toBe("");
    // The store holds an empty drafts state again, so the next read is quiet.
    expect(readDrafts(storage).recovered).toBe(false);
  });

  it("resets drafts written in a newer format, and says so", () => {
    const storage = fakeStorage({
      [DRAFTS_KEY]: JSON.stringify({ schemaVersion: DRAFT_SCHEMA_VERSION + 1, savedAt: NOW.toISOString(), state: { auto: "x", saved: [] } }),
    });
    const read = readDrafts(storage);
    expect(read.recovered).toBe(true);
    expect(read.reason).toContain("newer version");
    expect(read.state.auto).toBe("");
  });

  it("resets drafts that are not in the expected format", () => {
    const storage = fakeStorage({ [DRAFTS_KEY]: JSON.stringify({ schemaVersion: DRAFT_SCHEMA_VERSION, state: "nope" }) });
    const read = readDrafts(storage);
    expect(read.recovered).toBe(true);
    expect(read.state.saved).toEqual([]);
  });

  it("keeps the drafts that can be read, drops only the damaged ones, and says so", () => {
    const storage = fakeStorage({
      [DRAFTS_KEY]: JSON.stringify({
        schemaVersion: DRAFT_SCHEMA_VERSION,
        savedAt: NOW.toISOString(),
        state: { auto: CLAIM, saved: [{ id: "a", text: CLAIM, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() }, 42] },
      }),
    });
    const read = readDrafts(storage);
    // The draft that can be read is kept, the damaged one is dropped, and the
    // user is told that something was removed.
    expect(read.recovered).toBe(true);
    expect(read.reason).toContain("could not be read");
    expect(read.reason).toContain("kept");
    expect(read.state.saved.map((draft) => draft.text)).toEqual([CLAIM]);
    expect(read.state.auto).toBe(CLAIM);
    // The store holds the drafts that can be read, so the report is not
    // repeated on the next read.
    expect(readDrafts(storage).recovered).toBe(false);
    expect(readDrafts(storage).state.saved.map((draft) => draft.text)).toEqual([CLAIM]);
  });

  it("says so when the auto-draft cannot be read, and keeps the saved drafts", () => {
    const storage = fakeStorage({
      [DRAFTS_KEY]: JSON.stringify({
        schemaVersion: DRAFT_SCHEMA_VERSION,
        savedAt: NOW.toISOString(),
        state: { auto: 42, saved: [{ id: "a", text: CLAIM, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() }] },
      }),
    });
    const read = readDrafts(storage);
    expect(read.recovered).toBe(true);
    expect(read.reason).toContain("could not be read");
    expect(read.state.auto).toBe("");
    expect(read.state.saved.map((draft) => draft.text)).toEqual([CLAIM]);
  });

  it("leaves the rest of the workspace alone when the drafts are reset", () => {
    const workspace = JSON.stringify({ schemaVersion: 1, savedAt: NOW.toISOString(), state: { createdAt: NOW.toISOString(), papers: [], maps: [], drafts: [], settings: {} } });
    const storage = fakeStorage({ [STATE_KEY]: workspace, [DRAFTS_KEY]: "{not json" });
    readDrafts(storage);
    expect(storage.map.get(STATE_KEY)).toBe(workspace);
  });

  it("reports a blocked storage instead of throwing", () => {
    const storage = {
      getItem: () => {
        throw new Error("blocked by the browser");
      },
      setItem: () => {
        throw new Error("blocked by the browser");
      },
      removeItem: () => undefined,
    };
    const read = readDrafts(storage);
    expect(read.ok).toBe(false);
    expect(read.reason).toContain("blocked");
  });

  it("reports that there is no storage at all instead of throwing", () => {
    const read = readDrafts(null);
    expect(read.ok).toBe(false);
    expect(read.reason).toContain("no local storage");
    expect(read.state.saved).toEqual([]);
  });
});

describe("Lite drafts: storage that cannot be written", () => {
  /** A storage that reads what it holds, but cannot write anything back. */
  function fullStorage(initial: Record<string, string> = {}) {
    const map = new Map<string, string>(Object.entries(initial));
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: () => {
        throw new Error("the storage is full");
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
      length: map.size,
      key: (index: number) => [...map.keys()][index] ?? null,
    };
  }

  it("does not list a saved draft that could not be stored", () => {
    const storage = fullStorage();
    const saved = saveSavedDraft(CLAIM, storage, NOW);
    expect(saved.ok).toBe(false);
    expect(saved.reason).toContain("save");
    // The list the page shows is the list that is stored: the draft that
    // could not be written is not in it.
    expect(saved.state.saved).toEqual([]);
  });

  it("does not hide a saved draft that could not be deleted", () => {
    const kept = fakeStorage();
    saveSavedDraft(CLAIM, kept, NOW);
    const id = readDrafts(kept).state.saved[0].id;
    const storage = fullStorage({ [DRAFTS_KEY]: kept.map.get(DRAFTS_KEY)! });
    const removed = deleteSavedDraft(id, storage);
    expect(removed.ok).toBe(false);
    expect(removed.reason).toContain("delete");
    // The draft is still there, so the page keeps showing it.
    expect(removed.state.saved.map((draft) => draft.id)).toEqual([id]);
  });
});
