import { describe, expect, it, vi } from "vitest";
import { sameClaim } from "../../lite/lib/drafts/store";
import type { SearchPaper } from "../../lite/lib/model/discovery";
import { buildClaimMap, claimOf, emptyClaimMap, isClaimMap, mergeClaimEdits, recheckClaimMap, verifyClaimMap, type ClaimMap } from "../../lite/lib/map/claim-map";
import { readClaimMaps, saveClaimMap } from "../../lite/lib/map/claim-store";
import { isPaperMap, reviewKey, type MapLink, type PaperMap } from "../../lite/lib/map/map";
import { saveMap } from "../../lite/lib/map/store";
import type { LiteState } from "../../lite/lib/local-state";

/**
 * Unit tests for the map built from a claim of the user's own (Linear LRR-6):
 * the same exact-quote, keyword-only and review rules as the map built from
 * a paper, with every paper of the collection as a source.
 */

const NOW = new Date("2026-12-23T08:00:00.000Z");
const CLAIM = "Restored marshes store more carbon than unrestored ones.";
const quote = "Earlier surveys found the same retention of carbon in restored marshes.";
const source: SearchPaper = { id: "src", title: "Carbon report", text: `Coastal soils hold nitrogen. ${quote}` };
const other: SearchPaper = { id: "other", title: "Field report", text: "Restored marshes are managed by the county." };

const signal = () => new AbortController().signal;
const stored = (textById: Record<string, string | null>) => async (paperId: string) => textById[paperId] ?? null;

function judgeReturning(relation: "Supports" | "Contradicts", quoteText: string) {
  return vi.fn(async () => ({ kind: "judged" as const, relation, quote: quoteText, reason: "The report documents it." }));
}

async function build(overrides: Partial<Parameters<typeof buildClaimMap>[1]> = {}, papers: SearchPaper[] = [source, other]) {
  return buildClaimMap(claimOf(CLAIM), {
    papers,
    textOf: stored({ src: source.text, other: other.text }),
    judge: null,
    signal: signal(),
    now: () => NOW,
    ...overrides,
  });
}

describe("a map from the user's own claim", () => {
  it("uses every paper of the collection as a source", async () => {
    const map = await build();
    expect(map.claimId).toBe(claimOf(CLAIM).id);
    expect(map.claimText).toBe(CLAIM);
    // Both papers match the claim, and neither is excluded: the root is the
    // claim, so no paper of the collection is the root of its own.
    expect(map.links.map((link) => link.paperId).sort()).toEqual(["other", "src"]);
  });

  it("keeps the same claim on the same map, so its reviews are found again", () => {
    expect(claimOf(CLAIM).id).toBe(claimOf(`  ${CLAIM}  `).id);
    expect(claimOf(CLAIM).id).not.toBe(claimOf("A different claim.").id);
  });

  it("treats a claim that differs only in spacing or capitalisation as the same claim", () => {
    // The saved-drafts list refuses such a claim as a duplicate, so it must
    // lead to the same map as well.
    expect(claimOf(CLAIM).id).toBe(claimOf(CLAIM.toUpperCase()).id);
    expect(claimOf(CLAIM).id).toBe(claimOf(`  ${CLAIM.replace(/ /g, "  ")}  `).id);
    expect(sameClaim(CLAIM, claimOf(CLAIM.toUpperCase()).text)).toBe(true);
  });

  it("labels a keyword-only match as related, not judged", async () => {
    const map = await build();
    expect(map.links.every((link) => link.kind === "related")).toBe(true);
    expect(map.links.every((link) => link.kind !== "judged" || !("relation" in link))).toBe(true);
  });

  it("shows a judged link only when its quote is found word for word in the stored text", async () => {
    const judge = judgeReturning("Supports", quote);
    const map = await build({ judge });
    const judged = map.links.filter((link) => link.kind === "judged");
    expect(judged).toHaveLength(1);
    expect(judged[0]).toMatchObject({ kind: "judged", relation: "Supports", quote, paperId: "src" });
    expect(map.failures).toEqual([]);
  });

  it("suppresses a judgment whose quote is not in the stored text, and records the failure", async () => {
    const judge = judgeReturning("Supports", quote);
    // The text stored for the source no longer holds the quote the model
    // gave, as a later re-extraction would leave it.
    const map = await build({
      judge,
      textOf: stored({ src: "Later scans re-extracted different soil data for this report.", other: other.text }),
    });
    // The unsupported judgment is not shown: no relation, no quote, no reason.
    expect(map.links.some((link) => link.kind === "judged")).toBe(false);
    expect(map.failures).toEqual([
      { key: reviewKey(claimOf(CLAIM).id, "src"), claimId: claimOf(CLAIM).id, paperId: "src", reason: "quote-not-found" },
    ]);
  });

  it("records a source that is no longer stored, and shows no link for it", async () => {
    const judge = judgeReturning("Supports", quote);
    const map = await build({ judge, textOf: stored({ src: null, other: other.text }) });
    expect(map.links.some((link) => link.paperId === "src")).toBe(false);
    expect(map.failures.some((failure) => failure.reason === "source-missing")).toBe(true);
  });
});

describe("re-checking a map from the user's own claim", () => {
  it("keeps the review choices and the removals of the saved map", async () => {
    const first = await build();
    const key = reviewKey(claimOf(CLAIM).id, "src");
    const reviewed: typeof first = { ...first, reviews: { [key]: "agree" }, removed: [reviewKey(claimOf(CLAIM).id, "other")] };
    const again = await recheckClaimMap(reviewed, {
      papers: [source, other],
      textOf: stored({ src: source.text, other: other.text }),
      judge: null,
      signal: signal(),
      now: () => NOW,
    });
    expect(again.reviews[key]).toBe("agree");
    // The removed link does not come back.
    expect(again.links.some((link) => link.paperId === "other")).toBe(false);
  });

  it("adds the evidence of a paper that joined the collection later", async () => {
    const first = await build();
    const later: SearchPaper = { id: "later", title: "Restoration review", text: "Restoration rewetting changes soil carbon storage." };
    const again = await recheckClaimMap(first, {
      papers: [source, other, later],
      textOf: stored({ src: source.text, other: other.text, later: later.text }),
      judge: null,
      signal: signal(),
      now: () => NOW,
    });
    expect(again.links.some((link) => link.paperId === "later")).toBe(true);
  });

  it("suppresses a stale quote when the map is verified before it is shown again", async () => {
    const judge = judgeReturning("Supports", quote);
    const map = await build({ judge });
    // The map holds one judged link (the quote is not in the other paper's
    // text, so that candidate stays a keyword match) and one keyword link.
    expect(map.links.filter((link) => link.kind === "judged")).toHaveLength(1);
    expect(map.links.filter((link) => link.kind === "related")).toHaveLength(1);
    // The stored text of the source changes, as a later re-extraction would.
    const reExtracted = "Later scans re-extracted different soil data for this report.";
    const verified = await verifyClaimMap(map, stored({ src: reExtracted, other: other.text }));
    expect(verified.hidden).toBe(1);
    expect(verified.map.links.some((link) => link.kind === "judged")).toBe(false);
    expect(verified.map.failures.some((failure) => failure.reason === "quote-not-found")).toBe(true);
    // The keyword links are kept.
    expect(verified.map.links.some((link) => link.kind === "related")).toBe(true);
  });
});

describe("the edits made while a check runs", () => {
  it("keeps a link that was removed while the check ran", async () => {
    const built = await build();
    const removedKey = reviewKey(claimOf(CLAIM).id, "other");
    // The user removes a link while the check runs.
    const edited: ClaimMap = {
      ...built,
      links: built.links.filter((link) => link.key !== removedKey),
      removed: [removedKey],
    };
    // The check finishes and finds the link again.
    const merged = mergeClaimEdits(built, edited);
    expect(merged.links.some((link) => link.key === removedKey)).toBe(false);
    expect(merged.removed).toContain(removedKey);
  });

  it("keeps the review choices that were made while the check ran", async () => {
    const built = await build();
    const key = reviewKey(claimOf(CLAIM).id, "src");
    const edited: ClaimMap = { ...built, reviews: { [key]: "agree" } };
    const merged = mergeClaimEdits(built, edited);
    expect(merged.reviews[key]).toBe("agree");
  });

  it("changes nothing else", async () => {
    const built = await build();
    const merged = mergeClaimEdits(built, { ...built, reviews: {}, removed: [] });
    expect(merged.links).toEqual(built.links);
    expect(merged.removed).toEqual(built.removed);
    expect(merged.reviews).toEqual(built.reviews);
    expect(merged.failures).toEqual(built.failures);
  });
});

describe("the claim map rules", () => {
  it("accepts a well-formed claim map and drops anything else", () => {
    const map = emptyClaimMap(claimOf(CLAIM), NOW.toISOString());
    expect(isClaimMap(map)).toBe(true);
    expect(isClaimMap({ ...map, claimText: 42 })).toBe(false);
    expect(isClaimMap({ ...map, schemaVersion: 99 })).toBe(false);
    expect(isClaimMap({ ...map, reviews: { [reviewKey(map.claimId, "src")]: "maybe" } })).toBe(false);
    expect(isClaimMap(null)).toBe(false);
  });
});

describe("the claim map store", () => {
  function fakeStorage(maps: unknown[] = []) {
    const state: LiteState = { createdAt: NOW.toISOString(), papers: [], maps, drafts: [], settings: {} };
    const map = new Map<string, string>([["claimatlas-lite:state", JSON.stringify({ schemaVersion: 1, savedAt: NOW.toISOString(), state })]]);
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

  function paperMap(rootPaperId: string): PaperMap {
    return {
      schemaVersion: 1,
      id: `map-${rootPaperId}`,
      rootPaperId,
      rootTitle: `Root ${rootPaperId}`,
      claims: [],
      claimIds: [],
      links: [],
      reviews: {},
      removed: [],
      failures: [],
      builtAt: NOW.toISOString(),
    };
  }

  function storedMaps(storage: { map: Map<string, string> }): unknown[] {
    const envelope = JSON.parse(storage.map.get("claimatlas-lite:state") ?? "{}") as { state?: { maps?: unknown[] } };
    return envelope.state?.maps ?? [];
  }

  it("keeps a claim map next to the maps built from a paper, and keeps both", () => {
    const storage = fakeStorage([paperMap("root")]);
    const claim = emptyClaimMap(claimOf(CLAIM), NOW.toISOString());
    const saved = saveClaimMap(claim, { kind: "replace" }, storage);
    expect(saved.problem).toBeNull();
    const maps = storedMaps(storage);
    expect(maps.filter(isPaperMap)).toHaveLength(1);
    expect(maps.filter(isClaimMap)).toHaveLength(1);
  });

  it("does not lose the claim map when a map built from a paper is saved", () => {
    const storage = fakeStorage([paperMap("root")]);
    const claim = emptyClaimMap(claimOf(CLAIM), NOW.toISOString());
    saveClaimMap(claim, { kind: "replace" }, storage);
    const edited = { ...paperMap("root"), rootTitle: "A new title" };
    saveMap(edited, { kind: "replace" }, storage);
    const maps = storedMaps(storage);
    expect(maps.filter(isClaimMap)).toHaveLength(1);
    expect(maps.filter(isPaperMap)).toHaveLength(1);
  });

  it("applies a review to the claim map in storage, not to a stale snapshot", () => {
    const storage = fakeStorage();
    const empty = emptyClaimMap(claimOf(CLAIM), NOW.toISOString());
    const key = reviewKey(empty.claimId, "src");
    const claim: ClaimMap = { ...empty, links: [{ kind: "related", key, claimId: empty.claimId, paperId: "src", title: "A source", passage: "A passage." }] };
    saveClaimMap({ ...claim, reviews: { [key]: "disagree" } }, { kind: "replace" }, storage);
    // Another tab agrees; the choice in storage wins.
    const stale: ClaimMap = { ...claim, reviews: { [key]: "agree" } };
    const saved = saveClaimMap(stale, { kind: "review", key, choice: "agree" }, storage);
    expect(saved.problem).toBeNull();
    expect(saved.map.reviews[key]).toBe("agree");
    expect(readClaimMaps(storage).maps[0].reviews[key]).toBe("agree");
  });

  it("refuses a review or a removal of a link that another tab took off the map", () => {
    const storage = fakeStorage();
    const empty = emptyClaimMap(claimOf(CLAIM), NOW.toISOString());
    const key = reviewKey(empty.claimId, "src");
    const stale: ClaimMap = { ...empty, links: [{ kind: "related", key, claimId: empty.claimId, paperId: "src", title: "A source", passage: "A passage." }] };
    saveClaimMap(stale, { kind: "replace" }, storage);
    saveClaimMap(stale, { kind: "remove", key }, storage);
    const before = storedMaps(storage);
    expect(saveClaimMap(stale, { kind: "review", key, choice: "agree" }, storage)).toMatchObject({ gone: true, problem: null });
    expect(saveClaimMap(stale, { kind: "remove", key: reviewKey(empty.claimId, "never") }, storage).gone).toBe(true);
    expect(storedMaps(storage)).toEqual(before);
    // Removing it once more is what is saved already.
    expect(saveClaimMap(stale, { kind: "remove", key }, storage)).toMatchObject({ problem: null, map: { links: [], removed: [key] } });
  });

  it("takes a removed link out of the saved claim map and does not bring it back", () => {
    const storage = fakeStorage();
    const claim = emptyClaimMap(claimOf(CLAIM), NOW.toISOString());
    const link: MapLink = {
      kind: "related",
      key: reviewKey(claim.claimId, "src"),
      claimId: claim.claimId,
      paperId: "src",
      title: "Carbon report",
      passage: "a matching passage.",
    };
    saveClaimMap({ ...claim, links: [link] }, { kind: "replace" }, storage);
    const saved = saveClaimMap({ ...claim, links: [link] }, { kind: "remove", key: link.key }, storage);
    expect(saved.map.links).toHaveLength(0);
    expect(saved.map.removed).toEqual([link.key]);
    // A later re-check does not add it back.
    const replaced = saveClaimMap({ ...claim, links: [link] }, { kind: "replace" }, storage);
    expect(replaced.map.links).toHaveLength(0);
    expect(replaced.map.removed).toEqual([link.key]);
  });

  it("reports a workspace that cannot be opened instead of losing the map", () => {
    const storage = fakeStorage();
    storage.map.set("claimatlas-lite:state", "{not json");
    const claim = emptyClaimMap(claimOf(CLAIM), NOW.toISOString());
    const saved = saveClaimMap(claim, { kind: "replace" }, storage);
    expect(saved.problem).toContain("could not be opened");
    expect(readClaimMaps(storage).available).toBe(false);
  });

  it("does not create the workspace when it only reads the claim maps", () => {
    // A panel that reads the maps while it opens must not make a workspace
    // appear: the shell looks for one and tells a first-time visitor about it.
    const map = new Map<string, string>();
    const storage = {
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
    const read = readClaimMaps(storage);
    expect(read.available).toBe(true);
    expect(read.maps).toEqual([]);
    expect(map.has("claimatlas-lite:state")).toBe(false);
  });
});
