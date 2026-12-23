import { describe, expect, it } from "vitest";
import { claimId } from "../../lite/lib/collection/claims";
import type { Claim } from "../../lite/lib/collection/records";
import { isPaperMap, type MapJudgedLink, type MapLink, type MapKeywordLink, type PaperMap } from "../../lite/lib/map/map";
import { saveMap } from "../../lite/lib/map/store";
import type { LiteState } from "../../lite/lib/local-state";

/**
 * Unit tests for the map store: each saved edit is applied to the map
 * currently in storage, so a stale tab editing the same map cannot undo
 * another tab's review or removal (review findings on PR #27, second round).
 */

const NOW = "2026-12-23T00:00:00.000Z";

function claim(text: string): Claim {
  return { id: claimId(text), text };
}

function judgedLink(claimIdValue: string, paperId: string): MapJudgedLink {
  return {
    kind: "judged",
    key: `${claimIdValue}|${paperId}`,
    claimId: claimIdValue,
    paperId,
    title: `Paper ${paperId}`,
    relation: "Supports",
    quote: "a quoted sentence.",
    reason: "It matches.",
  };
}

function keywordLink(claimIdValue: string, paperId: string): MapKeywordLink {
  return {
    kind: "related",
    key: `${claimIdValue}|${paperId}`,
    claimId: claimIdValue,
    paperId,
    title: `Paper ${paperId}`,
    passage: "a matching passage.",
  };
}

function link(claimIdValue: string, paperId: string): MapLink {
  return paperId.startsWith("keyword") ? keywordLink(claimIdValue, paperId) : judgedLink(claimIdValue, paperId);
}

function makeMap(rootPaperId: string, overrides: Partial<PaperMap> = {}): PaperMap {
  const claims = [claim("One claim about wetland carbon storage."), claim("Another claim about rewetting marshes.")];
  return {
    schemaVersion: 1,
    id: `map-${rootPaperId}`,
    rootPaperId,
    rootTitle: `Root ${rootPaperId}`,
    claims,
    claimIds: claims.map(({ id }) => id),
    links: [link(claims[0].id, "src"), link(claims[1].id, "src")],
    reviews: {},
    removed: [],
    failures: [],
    builtAt: NOW,
    ...overrides,
  };
}

function fakeStorage(initialMaps: PaperMap[] = []) {
  const state: LiteState = {
    createdAt: NOW,
    papers: [],
    maps: initialMaps,
    drafts: [],
    settings: {},
  };
  const map = new Map<string, string>([["claimatlas-lite:state", JSON.stringify({ schemaVersion: 1, savedAt: NOW, state })]]);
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

function storedMaps(storage: Pick<typeof fakeStorage.prototype, "map">): PaperMap[] {
  const envelope = JSON.parse(storage.map.get("claimatlas-lite:state") ?? "{}") as { state?: { maps?: unknown[] } };
  return (envelope.state?.maps ?? []).filter(isPaperMap);
}

const C0 = claimId(claim("One claim about wetland carbon storage.").text);
const C1 = claimId(claim("Another claim about rewetting marshes.").text);
const KEY0 = `${C0}|src`;
const KEY1 = `${C1}|src`;

describe("Lite map store: edits apply to the current saved map", () => {
  it("a review edit keeps the fresher choice the other tab stored for a different key", () => {
    // Tab A changed link 1 from Agree to Disagree; storage holds that change.
    const current = makeMap("root", { reviews: { [KEY0]: "disagree", [KEY1]: "agree" } });
    const storage = fakeStorage([current]);
    // Tab B's snapshot is stale: it still records link 1 as agreed. It agrees
    // with link 2 — only that one action is applied.
    const stale = makeMap("root", { reviews: { [KEY0]: "agree", [KEY1]: "agree" } });
    const saved = saveMap(stale, { kind: "review", key: KEY1, choice: "agree" }, storage);
    expect(saved.problem).toBeNull();
    const stored = storedMaps(storage);
    expect(stored).toHaveLength(1);
    // The review change to link 1 survived; the stale agree did not win.
    expect(stored[0].reviews[KEY0]).toBe("disagree");
    expect(stored[0].reviews[KEY1]).toBe("agree");
  });

  it("a removal edit takes the link out of the saved map and is not undone by a stale snapshot", () => {
    const current = makeMap("root", { reviews: { [KEY0]: "agree" } });
    const storage = fakeStorage([current]);
    // Tab B's snapshot still carries the removed link; it agrees with link 2.
    const stale = makeMap("root", { reviews: { [KEY0]: "agree", [KEY1]: "agree" } });
    const saved = saveMap(stale, { kind: "remove", key: KEY0 }, storage);
    expect(saved.problem).toBeNull();
    const stored = storedMaps(storage);
    expect(stored[0].links.map(({ key }) => key)).toEqual([KEY1]);
    expect(stored[0].removed).toEqual([KEY0]);
    expect(stored[0].reviews[KEY0]).toBe("agree");
  });

  it("a re-check result replaces the links but keeps stored removals and review choices", () => {
    const current = makeMap("root", {
      removed: [KEY0],
      reviews: { [KEY0]: "agree", [KEY1]: "disagree" },
    });
    const storage = fakeStorage([current]);
    // The re-check result rebuilds the links (including the removed one) and
    // carries its own snapshot of the reviews.
    const rechecked = makeMap("root", {
      links: [judgedLink(C0, "src"), keywordLink(C1, "src2")],
      reviews: { [KEY0]: "agree", [KEY1]: "agree" },
    });
    const saved = saveMap(rechecked, { kind: "replace" }, storage);
    expect(saved.problem).toBeNull();
    const stored = storedMaps(storage);
    // The removed link is filtered out of the saved links; the removal marker stays.
    expect(stored[0].links.map(({ key }) => key)).toEqual([`${C1}|src2`]);
    expect(stored[0].removed).toEqual([KEY0]);
    // Review choices stored in this browser win over the checker's snapshot.
    expect(stored[0].reviews[KEY1]).toBe("disagree");
    expect(stored[0].reviews[KEY0]).toBe("agree");
    // The re-checked result is what the panel would show again.
    expect(saved.map.links.map(({ key }) => key)).toEqual([`${C1}|src2`]);
  });

  it("a checkbox edit changes only the ticked claim; a claim a link needs stays selected", () => {
    // The saved map holds claims 0 and 1, both linking to "src". Tab B, whose
    // view is stale, unticks claim 0: because a saved link still needs it, the
    // saved selection keeps it (it would otherwise be orphaned by its own map
    // on reload), while claim 1, the reviews and the links are untouched.
    const current = makeMap("root", { reviews: { [KEY0]: "agree" } });
    const storage = fakeStorage([current]);
    const saved = saveMap(makeMap("root", { reviews: { [KEY0]: "agree" } }), { kind: "selection", claimId: C0, selected: false }, storage);
    expect(saved.problem).toBeNull();
    const stored = storedMaps(storage);
    expect(stored[0].claimIds).toEqual([C0, C1]);
    expect(stored[0].reviews[KEY0]).toBe("agree");
    expect(stored[0].links).toHaveLength(2);
  });

  it("a checkbox edit to a claim the saved map does not hold leaves the saved selection as it is", () => {
    // Two tabs built from different claim readings of the same paper: the
    // saved map holds tab A's claims and links, and the stale tab B only
    // knows the ids of its own list. Its checkbox edit cannot name the saved
    // claims, so it changes nothing: the saved map keeps its claims, its
    // selection and its links, instead of links without a selection.
    const current = makeMap("root", { reviews: { [KEY0]: "agree" } });
    const storage = fakeStorage([current]);
    const staleId = claimId("A claim the stale tab offered that storage never held.");
    const stale = makeMap("root", {
      claims: [claim("A claim the stale tab offered that storage never held."), claim("Another claim about rewetting marshes.")],
      claimIds: [staleId, C1],
    });
    const saved = saveMap(stale, { kind: "selection", claimId: staleId, selected: false }, storage);
    expect(saved.problem).toBeNull();
    const stored = storedMaps(storage);
    // The saved claim list and selection stay exactly as they were; the link
    // that needs C0 keeps it selected there.
    expect(stored[0].claims.map((savedClaim) => savedClaim.id)).toEqual([C0, C1]);
    expect(stored[0].claimIds).toEqual([C0, C1]);
    expect(stored[0].reviews[KEY0]).toBe("agree");
    expect(stored[0].links).toHaveLength(2);
  });

  it("an untick of an unlinked claim clears only that claim (the review's two-tab case)", () => {
    // Tab A built from three selected claims, two of which have links; its
    // third claim has none yet. Tab B, with an older disjoint list for the
    // same root, unticks one of its own boxes. Only that one tick is applied,
    // so A's third claim stays selected and its next Find evidence can link
    // the newly matching source to it.
    const waiting = claimId("A third claim waiting for its first link.");
    const current = makeMap("root", {
      claims: [...makeMap("root").claims, claim("A third claim waiting for its first link.")],
      claimIds: [C0, C1, waiting],
    });
    const storage = fakeStorage([current]);
    const staleId = claimId("A claim only the stale tab knows about.");
    const stale = makeMap("root", {
      claims: [claim("A claim only the stale tab knows about."), claim("Another claim about rewetting marshes.")],
      claimIds: [staleId, C1],
    });
    const saved = saveMap(stale, { kind: "selection", claimId: staleId, selected: false }, storage);
    expect(saved.problem).toBeNull();
    const stored = storedMaps(storage);
    expect(stored[0].claims.map((savedClaim) => savedClaim.id)).toEqual([C0, C1, waiting]);
    expect(stored[0].claimIds).toEqual([C0, C1, waiting]);
    // A known, unlinked claim can still be unticked by the later tab.
    const afterKnownUntick = saveMap(stale, { kind: "selection", claimId: waiting, selected: false }, storage);
    expect(afterKnownUntick.problem).toBeNull();
    expect(storedMaps(storage)[0].claimIds).toEqual([C0, C1]);
  });

  it("a checkbox edit keeps another tab's tick in the same claim list (the same-list case)", () => {
    // Tab A ticks claim 0 after tab B was opened; tab B then unticks claim 1
    // from the same list. Each edit names only its own claim, so claim 0
    // stays selected when storage also holds B's untick.
    const current = makeMap("root", { claimIds: [C1], links: [] });
    const storage = fakeStorage([current]);
    const saved = saveMap(makeMap("root", { claimIds: [C1], links: [] }), { kind: "selection", claimId: C0, selected: true }, storage);
    expect(saved.problem).toBeNull();
    expect(storedMaps(storage)[0].claimIds).toEqual([C1, C0]);
    const afterUntick = saveMap(makeMap("root", { claimIds: [C1], links: [] }), { kind: "selection", claimId: C1, selected: false }, storage);
    expect(afterUntick.problem).toBeNull();
    expect(storedMaps(storage)[0].claimIds).toEqual([C0]);
  });

  it("an edit to one root's map leaves another root's map untouched", () => {
    const first = makeMap("root", { reviews: { [KEY0]: "agree" } });
    const other = makeMap("other", { reviews: { [`${C0}|kw`]: "disagree" } });
    const storage = fakeStorage([first, other]);
    const saved = saveMap(makeMap("root", { reviews: { [KEY0]: "agree" } }), { kind: "remove", key: KEY0 }, storage);
    expect(saved.problem).toBeNull();
    const stored = storedMaps(storage);
    expect(stored).toHaveLength(2);
    const untouched = stored.find(({ rootPaperId }) => rootPaperId === "other");
    expect(untouched?.reviews[`${C0}|kw`]).toBe("disagree");
    expect(untouched?.links).toHaveLength(2);
  });

  it("a map that is not in storage yet is saved as a new entry", () => {
    const storage = fakeStorage();
    const fresh = makeMap("root", { reviews: { [KEY0]: "agree" } });
    const saved = saveMap(fresh, { kind: "replace" }, storage);
    expect(saved.problem).toBeNull();
    expect(storedMaps(storage)).toHaveLength(1);
    expect(storedMaps(storage)[0].reviews[KEY0]).toBe("agree");
  });

  it("returns the map unchanged with a problem when storage is unavailable", () => {
    const fresh = makeMap("root");
    const saved = saveMap(fresh, { kind: "review", key: KEY0, choice: "agree" }, null);
    expect(saved.map).toBe(fresh);
    expect(saved.problem).toContain("no local storage");
  });
});
