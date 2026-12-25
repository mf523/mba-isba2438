import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { claimId } from "../../lite/lib/collection/claims";
import type { Claim } from "../../lite/lib/collection/records";
import { isPaperMap, sameJudgment, type MapJudgedLink, type MapLink, type MapKeywordLink, type PaperMap } from "../../lite/lib/map/map";
import { asSaved, showsOtherJudgments } from "../../lite/lib/map/content";
import { claimOf, type ClaimMap } from "../../lite/lib/map/claim-map";
import { saveClaimMap } from "../../lite/lib/map/claim-store";
import { sha256 } from "../../lite/lib/sha256";
import {
  changedSince,
  claimsToCheck,
  editsFor,
  editsOn,
  leftOutOf,
  saveMap,
  withEdits,
  withPendingEdit,
  type LinkEdit,
  type MapEdit,
} from "../../lite/lib/map/store";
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

function fakeStorage(initialMaps: (PaperMap | ClaimMap)[] = []) {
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

describe("Lite map store: what another tab did while a check ran", () => {
  const claims = [...makeMap("root").claims, claim("A third claim about salt.")];
  const C2 = claims[2].id;
  const base = makeMap("root", {
    claims,
    reviews: { [KEY0]: "agree", [KEY1]: "agree" },
    removed: [`${C0}|gone`, `${C1}|gone`],
    failures: [{ key: `${C0}|bad`, claimId: C0, paperId: "bad", reason: "quote-not-found" }],
  });
  /** The check's result: everything `base` had, with one more link for each claim. */
  const result: PaperMap = { ...base, links: [...base.links, link(C0, "new"), link(C1, "new")], builtAt: "2026-12-23T01:00:00.000Z" };

  it("a claim it removed stays removed, with its links, review choices, removals and notes", () => {
    const storage = fakeStorage([base]);
    saveMap(base, { kind: "remove-claim", claimId: C0 }, storage);
    const { map, problem } = saveMap(result, { kind: "replace", base }, storage);
    expect(problem).toBeNull();
    expect(map.claimIds).toEqual([C1]);
    expect(map.links.map(({ key }) => key)).toEqual([KEY1, `${C1}|new`]);
    expect(map).toMatchObject({ reviews: { [KEY1]: "agree" }, removed: [`${C1}|gone`], failures: [] });
    expect(Object.keys(map.reviews)).toEqual([KEY1]);
    expect(map.claims).toEqual(claims);
    expect(storedMaps(storage)).toEqual([map]);
  });

  it("a claim it removed and ticked again starts afresh, and one it ticked stays ticked with its links", () => {
    const storage = fakeStorage([base]);
    saveMap(base, { kind: "remove-claim", claimId: C0 }, storage);
    saveMap(base, { kind: "selection", claimId: C0, selected: true }, storage);
    const { map: ticked } = saveMap(base, { kind: "selection", claimId: C2, selected: true }, storage);
    // The other tab's own check has already found a link for it.
    saveMap({ ...ticked, links: [...ticked.links, link(C2, "src")] }, { kind: "replace", base: ticked }, storage);
    const { map } = saveMap(result, { kind: "replace", base }, storage);
    expect([...map.claimIds].sort()).toEqual([C0, C1, C2].sort());
    expect(map.links.map(({ key }) => key)).toContain(`${C2}|src`);
    expect(map.reviews).toEqual({ [KEY1]: "agree" });
    expect(map.removed).toEqual([`${C1}|gone`]);
  });

  it("review choices and removals it made are kept", () => {
    // The other tab's own check has found the same new link already.
    const storage = fakeStorage([{ ...base, links: result.links }]);
    saveMap(base, { kind: "review", key: KEY0, choice: "disagree" }, storage);
    saveMap(base, { kind: "remove", key: `${C1}|new` }, storage);
    const { map } = saveMap(result, { kind: "replace", base }, storage);
    expect(map.reviews[KEY0]).toBe("disagree");
    expect(map.links.map(({ key }) => key)).not.toContain(`${C1}|new`);
    expect(map.claimIds).toEqual([C0, C1]);
  });

  it("a choice about a claim or a link it removed is refused, and does not wait for the link to be found again", () => {
    const storage = fakeStorage([base]);
    saveMap(base, { kind: "remove-claim", claimId: C0 }, storage);
    const before = storedMaps(storage);
    for (const edit of [{ kind: "review", key: KEY0, choice: "agree" }, { kind: "remove", key: KEY0 }] as MapEdit[]) {
      const saved = saveMap(base, edit, storage);
      expect(saved).toMatchObject({ gone: true, problem: null, map: { claimIds: [C1] } });
      expect(asSaved(base, saved.map)).toMatchObject({ claimIds: [C1], links: [{ key: KEY1 }], reviews: { [KEY1]: "agree" }, removed: [`${C1}|gone`] });
      expect(storedMaps(storage)).toEqual(before);
    }
    // Ticked again but not looked for yet: the link is still not there.
    saveMap(base, { kind: "selection", claimId: C0, selected: true }, storage);
    expect(saveMap(base, { kind: "review", key: KEY0, choice: "agree" }, storage).gone).toBe(true);
    // Found again, it has no choice on it, and takes one.
    const [now] = storedMaps(storage) as PaperMap[];
    const { map } = saveMap({ ...now, links: base.links }, { kind: "replace", base: now }, storage);
    expect(map.links.map(({ key }) => key)).toContain(KEY0);
    expect(map.reviews[KEY0]).toBeUndefined();
    expect(saveMap(base, { kind: "review", key: KEY0, choice: "disagree" }, storage).map.reviews[KEY0]).toBe("disagree");
    // A link that was removed on its own.
    saveMap(base, { kind: "remove", key: KEY1 }, storage);
    expect(saveMap(base, { kind: "review", key: KEY1, choice: "disagree" }, storage)).toMatchObject({ gone: true, map: { reviews: { [KEY1]: "agree" } } });
    expect(saveMap(base, { kind: "remove", key: KEY1 }, storage).gone).toBeUndefined();
  });

  it("a choice the browser refused to save does not come back for a claim or a link it removed", () => {
    const edits: MapEdit[] = [{ kind: "review", key: KEY0, choice: "agree" }, { kind: "remove", key: `${C0}|src2` }, { kind: "review", key: KEY1, choice: "disagree" }, { kind: "selection", claimId: C2, selected: true }];
    // It was removed before the check began.
    expect(editsFor({ ...base, claimIds: [C1] }, [C1, C2], edits)).toEqual(edits.slice(2));
    expect(editsFor({ ...base, removed: [KEY1] }, [C0, C1, C2], edits)).toEqual([edits[0], edits[1], edits[3]]);
    // It was removed while the check ran.
    const plain = { ...base, reviews: {}, removed: [] };
    const storage = fakeStorage([plain]);
    saveMap(plain, { kind: "remove-claim", claimId: C0 }, storage);
    const { map } = saveMap(withEdits({ ...result, reviews: {}, removed: [] }, edits), { kind: "replace", base: plain }, storage);
    expect(map.reviews).toEqual({ [KEY1]: "disagree" });
    expect(map.removed).toEqual([]);
  });

  it("another reading of the paper that it saved does not empty the selection", () => {
    const other = [claim("A claim of another reading.")];
    const storage = fakeStorage([{ ...base, claims: other, claimIds: [other[0].id], links: [] }]);
    expect(saveMap(result, { kind: "replace", base }, storage).map).toMatchObject({ claims, claimIds: [C0, C1] });
  });

  it("a map it deleted or replaced is not saved again", () => {
    for (const maps of [[], [makeMap("root", { id: "another-map" })]]) {
      const storage = fakeStorage(maps);
      expect(saveMap(result, { kind: "replace", base }, storage).problem).toContain("deleted or replaced");
      expect(storedMaps(storage)).toEqual(maps);
    }
    // The first check of a paper has no saved map to begin with.
    expect(saveMap(result, { kind: "replace", base: null }, fakeStorage()).problem).toBeNull();
  });

  describe("the claims a check looks for", () => {
    const saved = { ...base, claimIds: [C1] };

    it("are not the ones another tab removed, although this tab still shows them ticked", () => {
      expect(claimsToCheck(saved, { claims, selected: [C0, C1], edits: [] })).toEqual([C1]);
    });

    it("are the ones another tab ticked, and what this tab ticked or unticked itself", () => {
      const tick: MapEdit = { kind: "selection", claimId: C0, selected: true };
      const untick: MapEdit = { kind: "selection", claimId: C1, selected: false };
      expect(claimsToCheck({ ...saved, claimIds: [C1, C2] }, { claims, selected: [C1], edits: [] })).toEqual([C1, C2]);
      expect(claimsToCheck(saved, { claims, selected: [C0], edits: [tick, untick] })).toEqual([C0]);
      // A claim that the browser refused to take off the saved map does not come back, unless it is ticked again.
      const takenOff: MapEdit = { kind: "remove-claim", claimId: C1 };
      const again: MapEdit = { kind: "selection", claimId: C1, selected: true };
      expect(withPendingEdit<MapEdit>([takenOff], again, false)).toEqual([again]);
      expect(withPendingEdit<MapEdit>([takenOff], again, true)).toEqual([]);
      expect(claimsToCheck(saved, { claims, selected: [], edits: [takenOff] })).toEqual([]);
      expect(claimsToCheck(saved, { claims, selected: [C1], edits: [again] })).toEqual([C1]);
    });

    it("are this tab's own when the saved map has another reading of the paper", () => {
      const other = [claim("A claim of another reading.")];
      expect(claimsToCheck({ ...saved, claims: other, claimIds: [other[0].id] }, { claims, selected: [C0, C2], edits: [] })).toEqual([C0, C2]);
    });
  });

  it("edits the browser refused to save are kept until they are saved, the last one for each choice", () => {
    let edits: MapEdit[] = [];
    const add = (edit: MapEdit, inSavedMap = false) => { edits = withPendingEdit(edits, edit, inSavedMap); };
    add({ kind: "review", key: KEY0, choice: "agree" });
    add({ kind: "review", key: KEY0, choice: "disagree" });
    add({ kind: "remove", key: KEY1 });
    add({ kind: "selection", claimId: C2, selected: true });
    expect(edits).toHaveLength(3);
    expect(withEdits(base, edits)).toMatchObject({ reviews: { [KEY0]: "disagree" }, links: [{ key: KEY0 }], claimIds: base.claimIds });
    add({ kind: "review", key: KEY0, choice: "agree" }, true);
    expect(edits.map(({ kind }) => kind)).toEqual(["remove", "selection"]);
    add({ kind: "remove-claim", claimId: C1 });
    expect(edits.map(({ kind }) => kind)).toEqual(["selection", "remove-claim"]);
    add({ kind: "replace" });
    expect(edits).toHaveLength(2);
    add({ kind: "replace" }, true);
    expect(edits).toEqual([]);
  });
});

describe("Lite map stores: a choice counts only for the judgment the user saw", () => {
  const seen = judgedLink(C0, "src");
  const other: MapJudgedLink = { ...seen, relation: "Contradicts", quote: "another sentence.", reason: "It differs." };
  const own = claimOf("My own claim about marsh carbon.");
  const ownLink = (from: MapLink): MapLink => ({ ...from, claimId: own.id, key: `${own.id}|src` });
  const claimMapWith = (link: MapLink): ClaimMap =>
    ({ schemaVersion: 1, id: "own", claimId: own.id, claimText: own.text, links: [ownLink(link)], reviews: {}, removed: [], failures: [], builtAt: NOW });
  const paperMapWith = (link: MapLink) => makeMap("root", { links: [link] });

  /** Everything in `maps`, of either kind. */
  const everyMap = (storage: ReturnType<typeof fakeStorage>) => (JSON.parse(storage.map.get("claimatlas-lite:state")!) as { state: { maps: unknown[] } }).state.maps;

  /** The two clicks of a tab that shows `shown`, on a saved map that has `saved` in its place. */
  function clicks(shown: MapLink, saved: MapLink) {
    return (["review", "remove"] as const).flatMap((kind) => {
      const edit = (link: MapLink) => (kind === "review" ? { kind, key: link.key, choice: "agree" as const, seen: link } : { kind, key: link.key, seen: link });
      const forPaper = fakeStorage([paperMapWith(saved)]);
      const forClaim = fakeStorage([claimMapWith(saved)]);
      return [
        { before: [paperMapWith(saved)], result: saveMap(paperMapWith(shown), edit(shown), forPaper), after: everyMap(forPaper) },
        { before: [claimMapWith(saved)], result: saveClaimMap(claimMapWith(shown), edit(ownLink(shown)), forClaim), after: everyMap(forClaim) },
      ];
    });
  }
  const accepts = (shown: MapLink, saved: MapLink) =>
    clicks(shown, saved).map(({ before, result, after }) => {
      expect(result.problem).toBeNull();
      expect(result.gone).toBeUndefined();
      const same = JSON.stringify(after) === JSON.stringify(before);
      expect(!!result.changed).toBe(same);
      return !result.changed;
    });
  const all = (value: boolean) => Array(4).fill(value);

  it("refuses it when another tab's check replaced the judgment, and saves nothing", () => {
    for (const change of [other, { ...seen, relation: "Extends" }, { ...seen, quote: "another." }, { ...seen, reason: "Another." }, { ...keywordLink(C0, "src") }] as MapLink[]) {
      expect(accepts(seen, change)).toEqual(all(false));
      expect(accepts(change, seen)).toEqual(all(false));
    }
    expect(accepts(keywordLink(C0, "src"), { ...keywordLink(C0, "src"), passage: "another passage." })).toEqual(all(false));
  });

  it("accepts it when another tab found the same judgment again, whatever else changed", () => {
    expect(accepts(seen, { ...seen, title: "A new title", fromFile: true })).toEqual(all(true));
    expect(accepts(keywordLink(C0, "src"), { ...keywordLink(C0, "src"), fromFile: true })).toEqual(all(true));
  });

  it("takes a withheld quote and the quote it stands for as the same", () => {
    const withheld = (quote: string): MapJudgedLink => ({ ...seen, quote: "", withheld: { quote: { start: 4, length: quote.length, hash: sha256(quote) } } });
    expect(accepts(withheld(seen.quote), seen)).toEqual(all(true));
    expect(accepts(seen, withheld(seen.quote))).toEqual(all(true));
    expect(accepts(withheld(seen.quote), withheld(seen.quote))).toEqual(all(true));
    // As long, but not the same.
    const twin = seen.quote.replace("a", "b");
    expect(accepts(withheld(twin), seen)).toEqual(all(false));
    expect(accepts(seen, withheld(twin))).toEqual(all(false));
    expect(sameJudgment(withheld(twin), withheld(seen.quote))).toBe(false);
  });

  it("refuses it on a claim that another tab removed and mapped again with another judgment", () => {
    const base = paperMapWith(seen);
    for (const edit of [{ kind: "review", key: KEY0, choice: "agree", seen }, { kind: "remove", key: KEY0, seen }] as MapEdit[]) {
      const storage = fakeStorage([base]);
      const { map: without } = saveMap(base, { kind: "remove-claim", claimId: C0 }, storage);
      saveMap({ ...without, claimIds: base.claimIds, links: [other] }, { kind: "replace", base: without }, storage);
      saveMap(base, { kind: "selection", claimId: C0, selected: true }, storage);
      const before = storedMaps(storage);
      expect(before).toMatchObject([{ links: [{ quote: other.quote }], reviews: {} }]);
      const { changed, map } = saveMap(base, edit, storage);
      expect(changed).toBe(true);
      expect(showsOtherJudgments(base, map)).toBe(true);
      expect(storedMaps(storage)).toEqual(before);
    }
    expect(showsOtherJudgments(base, { ...base, links: [seen] })).toBe(false);
    expect(showsOtherJudgments(base, { ...base, links: [] })).toBe(false);
  });

  it("keeps the choices the browser refused to save when the saved map is read again, but only on the links they were made on", () => {
    const second = judgedLink(C1, "src");
    const edits: MapEdit[] = [
      { kind: "review", key: seen.key, choice: "agree", seen },
      { kind: "remove", key: second.key, seen: second },
      { kind: "selection", claimId: C1, selected: false },
    ];
    expect(editsOn(makeMap("root", { links: [seen, second] }), edits)).toEqual(edits);
    expect(editsOn(makeMap("root", { links: [other, second] }), edits)).toEqual(edits.slice(1));
    expect(editsOn(makeMap("root", { links: [seen] }), edits)).toEqual([edits[0], edits[2]]);
  });

  describe("a choice that waits for the next check", () => {
    const review: LinkEdit = { kind: "review", key: seen.key, choice: "agree", seen, was: { link: seen, review: null } };
    const removal: LinkEdit = { kind: "remove", key: seen.key, seen, was: { link: seen, review: null } };
    /** What a check that found `found` saves over `saved`, for both kinds of map: the review and the removal of the link. */
    const checked = (saved: MapLink | null, found: MapLink, edit: LinkEdit, reviews: Record<string, "agree" | "disagree"> = {}) => {
      const ownKey = `${own.id}|src`;
      const mine = Object.fromEntries(Object.values(reviews).map((choice) => [ownKey, choice]));
      const paper = fakeStorage(saved ? [{ ...paperMapWith(saved), reviews }] : []);
      const claim = fakeStorage(saved ? [{ ...claimMapWith(saved), reviews: mine }] : []);
      const ownEdit: LinkEdit = { ...edit, key: ownKey, seen: ownLink(edit.seen!), was: edit.was && { ...edit.was, link: edit.was.link && ownLink(edit.was.link) } };
      const results = [
        { map: saveMap(paperMapWith(found), { kind: "replace", waiting: [edit] }, paper).map, key: edit.key, left: edit },
        { map: saveClaimMap(claimMapWith(found), { kind: "replace", waiting: [ownEdit] }, claim).map, key: ownKey, left: ownEdit },
      ].map(({ map, key, left }) => ({ review: map.reviews[key], removed: map.removed.includes(key), links: map.links.length, leftOut: leftOutOf(map, [left]).length }));
      expect(everyMap(paper)).toMatchObject([{ reviews: results[0].review ? { [edit.key]: results[0].review } : {} }]);
      expect(results[1]).toEqual(results[0]);
      return results[0];
    };

    it("is saved with the result when the link says what the user saw, also over an older choice", () => {
      expect(checked(seen, seen, review)).toEqual({ review: "agree", removed: false, links: 1, leftOut: 0 });
      expect(checked(seen, seen, { ...review, was: { link: seen, review: "disagree" } }, { [KEY0]: "disagree" })).toMatchObject({ review: "agree", leftOut: 0 });
      expect(checked(seen, seen, removal)).toEqual({ review: undefined, removed: true, links: 0, leftOut: 0 });
      // A link that only the check found that could not be saved.
      expect(checked(null, seen, { ...review, was: { link: null, review: null } })).toMatchObject({ review: "agree", leftOut: 0 });
    });

    it("is left out when the link has another judgment now, whoever replaced it", () => {
      expect(checked(other, other, review)).toEqual({ review: undefined, removed: false, links: 1, leftOut: 1 });
      expect(checked(other, other, removal)).toEqual({ review: undefined, removed: false, links: 1, leftOut: 1 });
      expect(checked(seen, other, review)).toMatchObject({ review: undefined, leftOut: 1 });
      expect(checked(null, other, review)).toMatchObject({ review: undefined, leftOut: 1 });
      // The saved map had this judgment all along; the one the user saw was never saved.
      const was = { link: other, review: null };
      expect(checked(other, other, { ...review, was })).toMatchObject({ review: undefined, leftOut: 1 });
      expect(checked(other, other, { ...removal, was })).toMatchObject({ removed: true, links: 0, leftOut: 0 });
    });

    it("does not overrule a choice that another tab saved since", () => {
      expect(checked(seen, seen, review, { [KEY0]: "disagree" })).toMatchObject({ review: "disagree", leftOut: 1 });
      expect(checked(seen, seen, review, { [KEY0]: "agree" })).toMatchObject({ review: "agree", leftOut: 0 });
    });

    it("a removal does not take away the judgment that another tab saved while the check ran", () => {
      /** A check that began with `base` and the removal, and found `found` for the link (null: it did not look at it). */
      const recheck = (base: MapLink, found: MapLink | null, now: Partial<PaperMap>) => {
        const result = found ? { links: [found] } : { links: [], removed: [KEY0] };
        const ownKey = `${own.id}|src`;
        const mine = (map: Partial<PaperMap>) => ({
          ...(map.links ? { links: map.links.map(ownLink) } : {}),
          ...(map.removed ? { removed: map.removed.map(() => ownKey) } : {}),
          ...(map.reviews ? { reviews: { [ownKey]: map.reviews[KEY0] } } : {}),
        });
        const ownRemoval: LinkEdit = { kind: "remove", key: ownKey, seen: ownLink(seen), was: { link: ownLink(seen), review: null } };
        const paper = fakeStorage([{ ...paperMapWith(seen), ...now }]);
        const claim = fakeStorage([{ ...claimMapWith(seen), ...mine(now) }]);
        const saves = [
          saveMap({ ...paperMapWith(seen), ...result }, { kind: "replace", base: paperMapWith(base), waiting: [removal] }, paper),
          saveClaimMap({ ...claimMapWith(seen), ...mine(result) }, { kind: "replace", base: claimMapWith(base), waiting: [ownRemoval] }, claim),
        ];
        const [first, second] = saves.map(({ map }, i) => {
          expect(everyMap([paper, claim][i])).toEqual([map]);
          return {
            relations: map.links.map((link) => link.kind === "judged" && link.relation),
            review: Object.values(map.reviews)[0],
            removed: map.removed.length,
            leftOut: leftOutOf(map, [[removal, ownRemoval][i]]).length,
          };
        });
        expect(second).toEqual(first);
        return first;
      };
      // Removed before the check or during it: the replacement stays, with the choice made on it.
      expect(recheck(seen, null, { links: [other], reviews: { [KEY0]: "agree" } })).toEqual({ relations: ["Contradicts"], review: "agree", removed: 0, leftOut: 1 });
      expect(recheck(seen, seen, { links: [other] })).toEqual({ relations: ["Contradicts"], review: undefined, removed: 0, leftOut: 1 });
      // The check began after the other tab saved it: what the check found is the newer judgment.
      expect(recheck(other, { ...seen, relation: "Extends" } as MapLink, { links: [other] })).toMatchObject({ relations: ["Extends"], removed: 0, leftOut: 1 });
      // The same judgment, or a link that another tab removed too: it is removed.
      expect(recheck(seen, null, {})).toEqual({ relations: [], review: undefined, removed: 1, leftOut: 0 });
      expect(recheck(seen, other, {})).toMatchObject({ relations: [], removed: 1, leftOut: 0 });
      expect(recheck(seen, null, { links: [], removed: [KEY0] })).toMatchObject({ relations: [], removed: 1, leftOut: 0 });
    });

    it("a review of a link that is removed after it does not wait any more", () => {
      expect(withPendingEdit<LinkEdit>([review], removal, false)).toEqual([removal]);
      expect(withPendingEdit<LinkEdit>([review], removal, true)).toEqual([]);
      expect(withPendingEdit<LinkEdit>([{ ...review, key: KEY1 }], removal, false)).toHaveLength(2);
    });

    it("is left out when its claim was taken off while the check ran", () => {
      const base = paperMapWith(seen);
      const storage = fakeStorage([base]);
      saveMap(base, { kind: "remove-claim", claimId: C0 }, storage);
      const { map } = saveMap(base, { kind: "replace", base, waiting: [review, removal] }, storage);
      expect(map).toMatchObject({ links: [], reviews: {}, removed: [] });
    });

    it("is kept when the result cannot be saved either", () => {
      const { map, problem } = saveMap(paperMapWith(seen), { kind: "replace", waiting: [review] }, null);
      expect(problem).not.toBeNull();
      expect(map.reviews).toEqual({ [KEY0]: "agree" });
    });

    it("stays when the saved map is read again, if its link was never on it", () => {
      const only: LinkEdit = { ...review, was: { link: null, review: null } };
      expect(editsOn({ ...paperMapWith(seen), links: [] }, [only])).toEqual([only]);
      expect(editsOn({ ...paperMapWith(seen), links: [], removed: [KEY0] }, [only])).toEqual([]);
      expect(editsOn({ ...paperMapWith(seen), links: [] }, [review])).toEqual([]);
      expect(editsOn(paperMapWith(other), [only, review])).toEqual([]);
    });

    it("tells what happened on the saved map from what was never saved", () => {
      const before = paperMapWith(seen);
      expect(changedSince(before, before, KEY0)).toBe(false);
      expect(changedSince(before, paperMapWith(other), KEY0)).toBe(true);
      expect(changedSince(null, paperMapWith(other), KEY0)).toBe(true);
      expect(changedSince(null, { ...before, links: [] }, KEY0)).toBe(false);
      expect(changedSince({ ...before, links: [] }, { ...before, links: [], removed: [KEY0] }, KEY0)).toBe(true);
      expect(changedSince({ ...before, links: [] }, { ...before, links: [], claimIds: [] }, KEY0)).toBe(true);
    });
  });

  it("hashes a text as SHA-256 does", () => {
    for (const length of [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 1_000, 70_000]) {
      const text = Array.from({ length }, (_, i) => "aé–漢😀z\n"[i % 7]).join("");
      expect(sha256(text)).toBe(createHash("sha256").update(new TextEncoder().encode(text)).digest("hex"));
    }
  });
});
