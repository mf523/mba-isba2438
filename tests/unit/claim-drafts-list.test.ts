import { describe, expect, it } from "vitest";
import {
  deleteDraftFromList,
  loadDraftList,
  saveDraftToList,
} from "../../src/lib/claim-draft";

const KEY = "claimatlas.draftList.v1";

function fakeStorage(initial: Record<string, string> = {}, failSet = false) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      if (failSet) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe("saved-draft list", () => {
  it("starts empty with no reset flag", () => {
    const { items, reset } = loadDraftList(fakeStorage());
    expect(items).toEqual([]);
    expect(reset).toBe(false);
  });

  it("saves newest-first and persists across loads", () => {
    const s = fakeStorage();
    saveDraftToList(s, "first draft");
    saveDraftToList(s, "second draft");
    const { items, reset } = loadDraftList(s);
    expect(reset).toBe(false);
    expect(items.map((d) => d.text)).toEqual(["second draft", "first draft"]);
  });

  it("refuses empty drafts", () => {
    const s = fakeStorage();
    saveDraftToList(s, "   ");
    expect(loadDraftList(s).items).toEqual([]);
  });

  it("deletes by id", () => {
    const s = fakeStorage();
    const { items } = saveDraftToList(s, "keep me");
    const target = saveDraftToList(s, "drop me").items[0];
    const { items: after } = deleteDraftFromList(s, target.id);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(items[0].id);
  });

  it("caps the list at 10, dropping the oldest", () => {
    const s = fakeStorage();
    for (let i = 0; i < 12; i += 1) saveDraftToList(s, `draft ${i}`);
    const { items } = loadDraftList(s);
    expect(items).toHaveLength(10);
    expect(items[0].text).toBe("draft 11");
    expect(items[9].text).toBe("draft 2");
  });

  it("reports reset and clears the key when stored data is corrupt", () => {
    const s = fakeStorage({ [KEY]: "{broken json" });
    const { items, reset } = loadDraftList(s);
    expect(items).toEqual([]);
    expect(reset).toBe(true);
    expect(s.getItem(KEY)).toBeNull();
  });

  it("reports reset for wrong-shaped payloads (non-array, bad entries)", () => {
    for (const raw of ["5", "null", "[]", JSON.stringify({ nope: 1 }), JSON.stringify([{ id: "x", text: 5, savedAt: 1 }])]) {
      const s = fakeStorage({ [KEY]: raw });
      const { reset } = loadDraftList(s);
      if (raw !== "[]") expect(reset).toBe(true);
      else expect(reset).toBe(false);
    }
  });

  it("truncates overlong drafts to the 500-char form limit", () => {
    const s = fakeStorage();
    saveDraftToList(s, "y".repeat(600));
    expect(loadDraftList(s).items[0].text).toHaveLength(500);
  });

  it("survives quota failures on write without throwing or losing the old list", () => {
    const s = fakeStorage();
    saveDraftToList(s, "survivor");
    s.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    expect(() => saveDraftToList(s, "new one")).not.toThrow();
    expect(loadDraftList({ getItem: s.getItem, setItem: s.setItem, removeItem: s.removeItem }).items[0].text).toBe("survivor");
  });
});
