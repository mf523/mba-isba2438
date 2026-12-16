import { describe, expect, it } from "vitest";
import { clearClaimDraft, loadClaimDraft, saveClaimDraft } from "../../src/lib/claim-draft";

function fakeStorage(initial: Record<string, string> = {}, failSet = false, failGet = false) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => {
      if (failGet) throw new Error("storage unavailable");
      return map.has(k) ? map.get(k)! : null;
    },
    setItem: (k: string, v: string) => {
      if (failSet) throw new Error("QuotaExceededError");
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

const valid = JSON.stringify({ text: "a saved draft claim" });

describe("claim drafts in localStorage", () => {
  it("round-trips a saved draft", () => {
    const s = fakeStorage();
    saveClaimDraft(s, "Attention beats recurrence.  ");
    expect(loadClaimDraft(s)).toBe("Attention beats recurrence.");
  });

  it("does not save empty or whitespace-only drafts and clears a previous one", () => {
    const s = fakeStorage({ "claimatlas.claimDraft.v1": valid });
    saveClaimDraft(s, "   ");
    expect(loadClaimDraft(s)).toBe("");
  });

  it("returns empty and clears corrupt stored data", () => {
    const s = fakeStorage({ "claimatlas.claimDraft.v1": "{not valid json" });
    expect(loadClaimDraft(s)).toBe("");
    expect(s.getItem("claimatlas.claimDraft.v1")).toBeNull();
  });

  it("treats wrong-shaped payloads as corrupt (empty or removed)", () => {
    for (const raw of [null, "", "5", "null", "[]", JSON.stringify({ text: 7 }), JSON.stringify({ nope: "x" })]) {
      const s = fakeStorage(raw === null ? {} : { "claimatlas.claimDraft.v1": raw });
      expect(loadClaimDraft(s)).toBe("");
    }
  });

  it("truncates overlong drafts to the 500-char form limit", () => {
    const s = fakeStorage();
    saveClaimDraft(s, "x".repeat(600));
    expect(loadClaimDraft(s)).toHaveLength(500);
  });

  it("survives storage failures (quota on write, unavailable on read) without throwing", () => {
    expect(() => saveClaimDraft(fakeStorage(undefined, true), "hello")).not.toThrow();
    expect(loadClaimDraft(fakeStorage(undefined, false, true))).toBe("");
    expect(() => clearClaimDraft(fakeStorage(undefined, true))).not.toThrow();
  });

  it("clearClaimDraft removes the stored draft", () => {
    const s = fakeStorage({ "claimatlas.claimDraft.v1": valid });
    clearClaimDraft(s);
    expect(loadClaimDraft(s)).toBe("");
  });
});
