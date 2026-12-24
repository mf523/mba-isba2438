import { describe, expect, it, vi } from "vitest";
import { onChange, type Change } from "../../lite/lib/changes";
import { eraseAll } from "../../lite/lib/erase";
import { PaperCollection } from "../../lite/lib/collection/collection";
import type { Extract } from "../../lite/lib/collection/extractor";
import { newPaperRecord } from "../../lite/lib/collection/records";
import { deletePaperDatabase, MemoryPaperStore } from "../../lite/lib/collection/store";
import type { ExtractionOutcome } from "../../lite/lib/collection/failures";
import { DRAFTS_KEY, saveSavedDraft } from "../../lite/lib/drafts/store";
import { STATE_KEY, type StateStorage } from "../../lite/lib/local-state";
import type { ClaimMap } from "../../lite/lib/map/claim-map";
import { saveClaimMap } from "../../lite/lib/map/claim-store";
import { mapTitle, missingPapers, type SavedMap } from "../../lite/lib/map/content";
import {
  addOpenedMap,
  currentWorkspace,
  deleteMap,
  deletePaper,
  effectOfDeleting,
  findPapersOfMaps,
  followPaperDeletion,
  readSavedMaps,
  removePaperFromMaps,
  renameMap,
} from "../../lite/lib/map/manage";
import type { MapLink, PaperMap } from "../../lite/lib/map/map";
import { encodeMapFile } from "../../lite/lib/map/map-file";
import { saveMap, stopNote } from "../../lite/lib/map/store";
import { textPdf } from "../../lite/test-support/pdfs";

const NOW = "2026-12-23T00:00:00.000Z";
const hash = (letter: string) => `sha256:${letter.repeat(64)}`;

function link(claimId: string, paperId: string, extra: object = {}): MapLink {
  return {
    kind: "judged", key: `${claimId}|${paperId}`, claimId, paperId, title: `Paper ${paperId}`,
    relation: "Supports", quote: "A quote.", reason: "A reason.", ...extra,
  } as MapLink;
}

function paperMap(root: string, sources: string[], extra: Partial<PaperMap> = {}): PaperMap {
  return {
    schemaVersion: 1, id: `map-${root}`, rootPaperId: root, rootTitle: `Paper ${root}`,
    claims: [{ id: "c1", text: "Claim one." }, { id: "c2", text: "Claim two." }], claimIds: ["c1", "c2"],
    links: sources.flatMap((id) => [link("c1", id), link("c2", id)]),
    reviews: Object.fromEntries(sources.map((id) => [`c1|${id}`, "agree" as const])),
    removed: [], failures: [], builtAt: NOW, ...extra,
  };
}

function claimMap(sources: string[], extra: Partial<ClaimMap> = {}): ClaimMap {
  return {
    schemaVersion: 1, id: "map-claim", claimId: "own", claimText: "My own claim.",
    links: sources.map((id) => link("own", id)), reviews: {}, removed: [], failures: [], builtAt: NOW, ...extra,
  };
}

type FakeStorage = StateStorage & { values: Map<string, string>; full: boolean };

function storageWith(maps: unknown[], raw?: string): FakeStorage {
  const values = new Map([[STATE_KEY, raw ?? JSON.stringify({
    schemaVersion: 1, savedAt: NOW, state: { createdAt: NOW, papers: [], maps, drafts: [], settings: { theme: "dark" } },
  })]]);
  return {
    values,
    full: false,
    getItem: (key) => values.get(key) ?? null,
    setItem(key, value) {
      if (this.full) throw new Error("The storage is full.");
      values.set(key, value);
    },
    removeItem: (key) => void values.delete(key),
    get length() { return values.size; },
    key: (index) => [...values.keys()][index] ?? null,
  };
}

const storedMaps = (storage: FakeStorage) => (JSON.parse(storage.values.get(STATE_KEY)!) as { state: { maps: SavedMap[] } }).state.maps;

function changesDuring<T>(run: () => T): { result: T; changes: Change[] } {
  const changes: Change[] = [];
  const stop = onChange((change) => changes.push(change));
  try {
    return { result: run(), changes };
  } finally {
    stop();
  }
}

describe("renaming and deleting maps", () => {
  it("renames one map, and the name survives later edits of the map", () => {
    const storage = storageWith([paperMap("a", ["x"]), claimMap(["x"])]);
    expect(renameMap("map-a", "  My review  ", storage)).toBeNull();
    expect(storedMaps(storage).map(mapTitle)).toEqual(["My review", "My own claim."]);
    saveMap(paperMap("a", ["x"]), { kind: "review", key: "c1|x", choice: "disagree" }, storage);
    expect(readSavedMaps(storage).maps.map(mapTitle)).toContain("My review");
  });

  it("refuses an empty or too long name, and a map that is gone", () => {
    const storage = storageWith([paperMap("a", [])]);
    const before = storage.values.get(STATE_KEY);
    expect(renameMap("map-a", "   ", storage)).toContain("needs a name");
    expect(renameMap("map-a", "x".repeat(201), storage)).toContain("200");
    expect(renameMap("other", "Name", storage)).toContain("not saved");
    expect(storage.values.get(STATE_KEY)).toBe(before);
  });

  it("deletes only the chosen map, tells the panels, and keeps what it cannot read", () => {
    const unreadable = { something: "else" };
    const storage = storageWith([paperMap("a", ["x"]), unreadable, claimMap(["x"])]);
    const { result, changes } = changesDuring(() => deleteMap("map-a", storage));
    expect(result).toBeNull();
    expect(storedMaps(storage)).toEqual([unreadable, claimMap(["x"])]);
    expect(changes).toContainEqual({ kind: "map-deleted", rootPaperId: "a", claimId: null });
  });

  it("reports storage that cannot be opened or written, and changes nothing", () => {
    const damaged = storageWith([], "{not json");
    expect(deleteMap("map-a", damaged)).toContain("could not be opened");
    expect(damaged.values.get(STATE_KEY)).toBe("{not json");
    const full = storageWith([paperMap("a", [])]);
    full.full = true;
    const { result, changes } = changesDuring(() => deleteMap("map-a", full));
    expect(result).toContain("did not let");
    expect(changes).toEqual([]);
    expect(storedMaps(full)).toHaveLength(1);
    expect(deleteMap("map-a", null)).toContain("could not be opened");
  });
});

describe("removing a claim", () => {
  it("takes its links, reviews, removals and failures out, and leaves it on offer", () => {
    const map = paperMap("a", ["x", "y"], {
      reviews: { "c1|x": "agree", "c2|x": "disagree" },
      removed: ["c1|z"],
      failures: [{ key: "c1|y", claimId: "c1", paperId: "y", reason: "quote-not-found" }],
    });
    const storage = storageWith([map]);
    const { map: saved, problem } = saveMap(map, { kind: "remove-claim", claimId: "c1" }, storage);
    expect(problem).toBeNull();
    expect(saved).toEqual({ ...map, claimIds: ["c2"], links: [link("c2", "x"), link("c2", "y")], reviews: { "c2|x": "disagree" }, removed: [], failures: [] });
    expect(storedMaps(storage)).toEqual([saved]);
  });
});

describe("deleting a paper", () => {
  const maps = () => [
    paperMap("a", ["x", "y"], { removed: ["c1|z"], failures: [{ key: "c2|x", claimId: "c2", paperId: "x", reason: "quote-not-found" }] }),
    paperMap("x", ["a"]),
    claimMap(["x", "y"], { reviews: { "own|x": "agree", "own|y": "agree" }, removed: ["own|x2"] }),
  ];

  it("takes it out of every map and leaves no reference to it", () => {
    const storage = storageWith(maps());
    expect(removePaperFromMaps("x", storage)).toBeNull();
    const [first, second, ...rest] = storedMaps(storage) as [PaperMap, ClaimMap];
    expect(rest).toEqual([]);
    expect(first.links.map(({ key }) => key)).toEqual(["c1|y", "c2|y"]);
    expect(first).toMatchObject({ reviews: { "c1|y": "agree" }, removed: ["c1|z"], failures: [] });
    expect(second.links.map(({ key }) => key)).toEqual(["own|y"]);
    // A paper whose id only begins the same is another paper.
    expect(second).toMatchObject({ reviews: { "own|y": "agree" }, removed: ["own|x2"] });
    expect(storage.values.get(STATE_KEY)).not.toMatch(/"x"|\|x"/);
  });

  it("can say beforehand what goes with it", () => {
    const { startedFrom, links } = effectOfDeleting("x", maps());
    expect(startedFrom.map(({ id }) => id)).toEqual(["map-x"]);
    expect(links).toBe(3);
  });

  it("deletes nothing when the maps cannot be updated", async () => {
    const remove = vi.fn(async () => ({ ok: true as const }));
    expect(await deletePaper("x", remove, storageWith([], "{not json"))).toContain("was not deleted");
    const full = storageWith(maps());
    full.full = true;
    expect(await deletePaper("x", remove, full)).toContain("was not deleted");
    expect(remove).not.toHaveBeenCalled();
  });

  it("changes no map and tells nobody when the browser refuses to delete the paper", async () => {
    const storage = storageWith(maps());
    const changes: Change[] = [];
    const stop = onChange((change) => changes.push(change));
    const problem = await deletePaper("x", async () => {
      // An edit made while the browser was trying is kept as well.
      renameMap("map-x", "Renamed meanwhile", storage);
      return { ok: false, reason: "Refused." };
    }, storage);
    stop();
    expect(problem).toBe("Refused. Your maps were not changed.");
    const [first, second, third] = maps();
    expect(storedMaps(storage)).toEqual([first, { ...second, title: "Renamed meanwhile" }, third]);
    expect(changes.map(({ kind }) => kind)).toEqual(["maps-saved"]);
  });

  it("tells the other panels once the paper and its links are gone", async () => {
    const storage = storageWith(maps());
    const seen: string[] = [];
    const stop = onChange((change) => {
      if (change.kind === "paper-deleted") seen.push(`${change.paperId}: ${/"x"|\|x"/.test(storage.values.get(STATE_KEY)!)}`);
    });
    expect(await deletePaper("x", async () => ({ ok: true }), storage)).toBeNull();
    stop();
    expect(seen).toEqual(["x: false"]);
  });

  it("says so when the paper is gone but the maps could not be saved any more", async () => {
    const storage = storageWith(maps());
    const changes: Change[] = [];
    const stop = onChange((change) => changes.push(change));
    const problem = await deletePaper("x", async () => {
      storage.full = true;
      return { ok: true };
    }, storage);
    stop();
    expect(problem).toContain("its links could not be taken out of your maps");
    // The paper is gone, so the other panels and tabs still have to let go of it.
    expect(changes).toEqual([{ kind: "paper-deleted", paperId: "x" }]);
  });

  it("deletes a paper that no map uses, also when the storage of the maps is full", async () => {
    const storage = storageWith([paperMap("a", ["y"])]);
    storage.full = true;
    expect(await deletePaper("x", async () => ({ ok: true }), storage)).toBeNull();
  });

  it("cleans the maps for a check that saved its links while the paper was being deleted", async () => {
    const storage = storageWith([paperMap("a", ["x", "y"])]);
    const problem = await deletePaper("x", async () => {
      saveMap(paperMap("a", ["x", "y"]), { kind: "replace" }, storage);
      return { ok: true };
    }, storage);
    expect(problem).toBeNull();
    expect(storage.values.get(STATE_KEY)).not.toContain("|x");
  });

  it("names the maps from files that were saved then, also the one that is deleted with its paper", async () => {
    const storage = storageWith([paperMap("x", ["y"], { opened: "m1" }), paperMap("a", ["x"]), claimMap(["y"], { opened: "m2" })]);
    const changes: Change[] = [];
    const stop = onChange((change) => changes.push(change));
    expect(await deletePaper("x", async () => ({ ok: true }), storage)).toBeNull();
    stop();
    expect(changes).toContainEqual({ kind: "paper-deleted", paperId: "x", opened: ["m1", "m2"] });
  });

  describe("in a tab that hears of it", () => {
    const gone = async () => new Set(["y"]);
    const from = (opened?: string) => [paperMap("a", ["x", "y"], { opened }), paperMap("x", ["y"], { opened }), claimMap(["x", "y"], { opened })];

    it.each<[string, string | undefined, string[] | undefined]>([
      ["were built here", undefined, undefined],
      ["were opened before", "m1", ["m0", "m1"]],
    ])("takes the paper out of maps that %s", async (_, mark, opened) => {
      const storage = storageWith(from(mark));
      await followPaperDeletion("x", opened, storage, gone);
      expect(storedMaps(storage)).toHaveLength(2);
      expect(storage.values.get(STATE_KEY)).not.toMatch(/"x"|\|x"/);
    });

    it.each([[undefined], [["m0"]]])("leaves alone the maps that were opened since (marks: %s)", async (opened) => {
      const storage = storageWith(from("m1"));
      const before = storage.values.get(STATE_KEY);
      await followPaperDeletion("x", opened, storage, gone);
      expect(storage.values.get(STATE_KEY)).toBe(before);
    });

    it("looks at the maps only after the papers were read", async () => {
      const storage = storageWith(from());
      const replaced = storageWith(from("m1")).values.get(STATE_KEY)!;
      await followPaperDeletion("x", undefined, storage, async () => {
        storage.values.set(STATE_KEY, replaced);
        return gone();
      });
      expect(storage.values.get(STATE_KEY)).toBe(replaced);
    });

    it("cleans the maps also when the papers cannot be read, but not when the paper is there", async () => {
      const storage = storageWith(from());
      const before = storage.values.get(STATE_KEY);
      await followPaperDeletion("x", undefined, storage, async () => new Set(["x"]));
      expect(storage.values.get(STATE_KEY)).toBe(before);
      await followPaperDeletion("x", undefined, storage, () => Promise.reject(new Error("No database.")));
      expect(storage.values.get(STATE_KEY)).not.toMatch(/"x"|\|x"/);
    });
  });

  it("works without browser storage, where no map was ever saved", async () => {
    expect(await deletePaper("x", async () => ({ ok: true }), null)).toBeNull();
  });
});

describe("the collection without a deleted paper", () => {
  const file = (name: string) => new File([textPdf(name)], `${name}.pdf`, { type: "application/pdf" });
  const outcome: ExtractionOutcome = { ok: true, text: "Some text.", title: "A title", pageCount: 1 };

  async function open(extract: Extract, store = new MemoryPaperStore()) {
    const collection = new PaperCollection({ store, extract });
    await collection.open();
    return { collection, store };
  }

  it("has neither its record nor its text, also after it is opened again", async () => {
    const { collection, store } = await open(async () => outcome);
    await collection.addFiles([file("one"), file("two")]);
    await collection.whenIdle();
    const [one, two] = collection.getSnapshot().papers;
    expect(await collection.removePaper(one.id)).toEqual({ ok: true });
    expect(collection.getSnapshot().papers.map(({ id }) => id)).toEqual([two.id]);
    expect([...store.papers.keys(), ...store.texts.keys()]).toEqual([two.id, two.id]);
    // The same PDF can be added again, as a new paper.
    await collection.addFiles([file("one")]);
    await collection.whenIdle();
    expect(collection.getSnapshot().progress).toMatchObject({ total: 2, done: 2 });
    expect(store.papers.has(one.id)).toBe(false);
  });

  it.each<[string, ExtractionOutcome]>([
    ["finishes", outcome],
    ["fails", { ok: false, failure: { code: "crashed", message: "It stopped." } }],
  ])("does not come back when reading it %s after it was deleted, and the queue goes on", async (_, late) => {
    let finish!: (value: ExtractionOutcome) => void;
    let first = true;
    const { collection, store } = await open(() => {
      if (!first) return Promise.resolve(outcome);
      first = false;
      return new Promise((resolve) => { finish = resolve; });
    });
    await collection.addFiles([file("one"), file("two")]);
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    const [one, two] = collection.getSnapshot().papers;
    expect(one.status).toBe("processing");
    await collection.removePaper(one.id);
    finish(late);
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.map(({ id, status }) => [id, status])).toEqual([[two.id, "done"]]);
    expect([...store.papers.keys(), ...store.texts.keys()]).toEqual([two.id, two.id]);
  });

  it("does not take a corrected copy for a paper deleted while the copy was identified", async () => {
    const { collection, store } = await open(async () => ({ ok: false, failure: { code: "crashed", message: "It stopped." } }));
    await collection.addFiles([file("one")]);
    await collection.whenIdle();
    const [one] = collection.getSnapshot().papers;
    const retry = collection.retry(one.id, file("fixed"));
    await collection.removePaper(one.id);
    expect(await retry).toMatchObject({ ok: false });
    expect(store.papers.size).toBe(0);
  });

  it("keeps the paper in the list, with the reason, when the browser refuses to delete it", async () => {
    const { collection, store } = await open(async () => outcome);
    await collection.addFiles([file("one")]);
    await collection.whenIdle();
    store.deletePaper = async () => { throw new Error("Refused."); };
    const [one] = collection.getSnapshot().papers;
    expect(await collection.removePaper(one.id)).toMatchObject({ ok: false, reason: expect.stringContaining("Refused.") });
    expect(collection.getSnapshot().papers).toEqual([one]);
  });

  it("drops a paper that another tab deleted", async () => {
    const store = new MemoryPaperStore();
    const record = newPaperRecord({ id: "p", file: { name: "p.pdf", size: 1, lastModified: 1 }, fingerprint: hash("a"), origin: { kind: "files" }, now: new Date(NOW) });
    await store.savePaperWithText({ ...record, status: "done" }, "Text.");
    const { collection } = await open(async () => outcome, store);
    collection.forget("p");
    expect(collection.getSnapshot().papers).toEqual([]);
  });
});

describe("opening a map from a file", () => {
  const sources = [
    { id: "file-root", title: "Root", fingerprint: hash("a") },
    { id: "file-x", title: "X", fingerprint: hash("b") },
    { id: "file-y", title: "Y", fingerprint: null },
  ];
  const fromFile = (extra: Partial<PaperMap> = {}) =>
    paperMap("file-root", ["file-x"], { id: "map-file", links: [link("c1", "file-x", { fromFile: true })], removed: ["c2|file-x"], sources, ...extra });
  const here = [{ id: "root", fingerprint: hash("a") }, { id: "x", fingerprint: hash("b") }];

  it("finds its papers in this collection by their contents", () => {
    const storage = storageWith([]);
    const result = addOpenedMap(fromFile(), here, {}, storage);
    expect(result).toMatchObject({ status: "saved", map: { rootPaperId: "root", links: [{ key: "c1|x", paperId: "x" }], reviews: { "c1|x": "agree" }, removed: ["c2|x"] } });
    expect(missingPapers(storedMaps(storage)[0], here)).toEqual([]);
  });

  it("names the papers that are missing, and finds them once they are added", () => {
    const storage = storageWith([]);
    addOpenedMap(fromFile(), [], {}, storage);
    expect(missingPapers(storedMaps(storage)[0], []).map(({ id }) => id)).toEqual(["file-root", "file-x"]);
    expect(findPapersOfMaps([here[1]], storage)).toBeNull();
    expect(missingPapers(storedMaps(storage)[0], [here[1]]).map(({ id }) => id)).toEqual(["file-root"]);
    expect(findPapersOfMaps(here, storage)).toBeNull();
    expect(storedMaps(storage)[0]).toMatchObject({ rootPaperId: "root", links: [{ paperId: "x" }] });
    const settled = storage.values.get(STATE_KEY);
    findPapersOfMaps(here, storage);
    expect(storage.values.get(STATE_KEY)).toBe(settled);
  });

  it("adds nothing when all data was deleted after the file was picked", async () => {
    const storage = storageWith([paperMap("a", ["x"])]);
    const workspace = currentWorkspace(storage);
    expect(workspace).toBe(NOW);
    expect(addOpenedMap(fromFile(), here, { workspace }, storage)).toMatchObject({ status: "saved" });
    await eraseAll(storage, async () => {});
    const erased = storage.values.get(STATE_KEY);
    for (const replace of [false, true]) {
      expect(addOpenedMap(fromFile(), here, { workspace, replace }, storage)).toMatchObject({ status: "problem", reason: expect.stringContaining("Your data was deleted") });
    }
    // Also when the new workspace could not be written.
    storage.values.delete(STATE_KEY);
    expect(addOpenedMap(fromFile(), here, { workspace }, storage)).toMatchObject({ status: "problem" });
    expect(storage.values.has(STATE_KEY)).toBe(false);
    storage.values.set(STATE_KEY, erased!);
    expect(addOpenedMap(fromFile(), here, { workspace: currentWorkspace(storage) }, storage)).toMatchObject({ status: "saved" });
  });

  it("never replaces a map of the same paper without being asked", () => {
    const mine = paperMap("root", ["x"], { title: "Mine" });
    const storage = storageWith([mine, claimMap([])]);
    expect(addOpenedMap(fromFile(), here, {}, storage)).toMatchObject({ status: "exists", existing: { title: "Mine" } });
    expect(storedMaps(storage)).toEqual([mine, claimMap([])]);
    expect(addOpenedMap(fromFile(), here, { replace: true }, storage)).toMatchObject({ status: "saved" });
    expect(storedMaps(storage).map(({ id }) => id)).toEqual(["map-claim", "map-file"]);
  });

  it("recognises a second file of the same paper while the paper is absent", () => {
    const storage = storageWith([]);
    addOpenedMap(fromFile(), [], {}, storage);
    const again = fromFile({ rootPaperId: "elsewhere", sources: [{ ...sources[0], id: "elsewhere" }, ...sources.slice(1)] });
    expect(addOpenedMap(again, [], {}, storage)).toMatchObject({ status: "exists" });
  });

  it("does not give two maps one starting paper", () => {
    const storage = storageWith([fromFile(), paperMap("root", [])]);
    findPapersOfMaps(here, storage);
    expect((storedMaps(storage) as PaperMap[]).map((map) => map.rootPaperId)).toEqual(["file-root", "root"]);
  });

  it("gives the map another id when its own is taken, and reports storage that is full", () => {
    const storage = storageWith([claimMap([], { id: "map-file" })]);
    const result = addOpenedMap(fromFile(), [], {}, storage);
    expect(result.status === "saved" && result.map.id).not.toBe("map-file");
    storage.full = true;
    expect(addOpenedMap(fromFile({ rootPaperId: "file-y" }), [], {}, storage)).toMatchObject({ status: "problem" });
  });
});

describe("a check that ends after its map or all data was deleted", () => {
  const raw = (storage: FakeStorage) => storage.values.get(STATE_KEY);
  const own = claimMap(["x"]);
  const checked = claimMap(["x", "y"], { builtAt: "2026-12-23T01:00:00.000Z" });
  /** What a check saves: both kinds of map, with what was saved when it began. */
  const firstChecks = (storage: FakeStorage, workspace: string | null) => [
    () => saveClaimMap(checked, { kind: "replace", base: null, workspace }, storage),
    () => saveMap(paperMap("a", ["x"]), { kind: "replace", base: null, workspace }, storage),
  ];

  it.each([
    ["for evidence", { base: own, workspace: NOW, waiting: [{ kind: "review", key: "own|x", choice: "agree" }] }],
    ["of the saved quotes", { base: own, workspace: NOW }],
  ] as const)("a check %s does not bring back a claim map that was deleted", (_, edit) => {
    const storage = storageWith([own, paperMap("a", ["x"])]);
    expect(saveClaimMap(checked, { kind: "replace", ...edit }, storage).problem).toBeNull();
    expect(deleteMap(own.id, storage)).toBeNull();
    const before = raw(storage);
    expect(saveClaimMap(checked, { kind: "replace", ...edit }, storage).problem).toContain("deleted or replaced");
    expect(raw(storage)).toBe(before);
  });

  it.each(["another-map", own.id])("does not write over a claim map that was opened from a file in its place (%s)", (id) => {
    const storage = storageWith([own]);
    expect(addOpenedMap(claimMap([], { id }), [], { replace: true }, storage)).toMatchObject({ status: "saved" });
    const before = raw(storage);
    expect(saveClaimMap(checked, { kind: "replace", base: own }, storage).problem).toContain("deleted or replaced");
    expect(raw(storage)).toBe(before);
  });

  it("does not write over a map of a paper that was opened from its own file in its place", () => {
    const root = paperMap("a", ["x"]);
    const storage = storageWith([root]);
    addOpenedMap(paperMap("a", []), [], { replace: true }, storage);
    const before = raw(storage);
    expect(saveMap(root, { kind: "replace", base: root }, storage).problem).toContain("deleted or replaced");
    expect(raw(storage)).toBe(before);
  });

  /** Both kinds of map: one that is saved, and what a check makes of it. */
  const kinds = [
    { kind: "claim", map: own, save: (edit: object, storage: FakeStorage) => saveClaimMap(checked, { kind: "replace", ...edit }, storage) },
    { kind: "paper", map: paperMap("a", ["x"]), save: (edit: object, storage: FakeStorage) => saveMap(paperMap("a", ["x", "y"]), { kind: "replace", ...edit }, storage) },
  ];
  const savedMap = (storage: FakeStorage) => storedMaps(storage)[0];

  it.each(kinds)("does not write over a $kind map that was deleted and opened again from its own file", ({ map, save }) => {
    const storage = storageWith([]);
    for (let round = 0; round < 2; round++) {
      // The second time, the map that is deleted came from the file too.
      addOpenedMap(map, [], {}, storage);
      const base = savedMap(storage);
      deleteMap(map.id, storage);
      addOpenedMap(map, [], {}, storage);
      expect(savedMap(storage).id).toBe(map.id);
      const before = raw(storage);
      expect(save({ base }, storage).problem).toContain("deleted or replaced");
      expect(save({ base: map }, storage).problem).toContain("deleted or replaced");
      expect(raw(storage)).toBe(before);
      deleteMap(map.id, storage);
    }
  });

  it.each(kinds)("a first check does not write over a $kind map that was opened from a file meanwhile", ({ map, save }) => {
    const storage = storageWith([]);
    addOpenedMap(map, [], {}, storage);
    // Also when the opened map was changed since: it is still the opened one.
    for (const title of [null, "My map"]) {
      if (title) renameMap(map.id, title, storage);
      const before = raw(storage);
      expect(save({ base: null, workspace: NOW }, storage).problem).toContain("A map was opened from a file while this check was running");
      expect(raw(storage)).toBe(before);
    }
  });

  it.each(kinds)("saves the later one of two first checks of a $kind map", ({ map, save }) => {
    const storage = storageWith([map]);
    expect(stopNote({ base: null, workspace: NOW }, savedMap(storage), storage)).toBeNull();
    expect(save({ base: null, workspace: NOW }, storage).problem).toBeNull();
    expect(savedMap(storage).links.some(({ paperId }) => paperId === "y")).toBe(true);
  });

  it.each(kinds)("saves a check that began with an opened $kind map, which stays the opened one", ({ map, save }) => {
    const storage = storageWith([]);
    addOpenedMap(map, [], {}, storage);
    const base = savedMap(storage);
    expect(base.opened).toEqual(expect.any(String));
    expect(save({ base, workspace: NOW }, storage).problem).toBeNull();
    expect(savedMap(storage).links.some(({ paperId }) => paperId === "y")).toBe(true);
    expect(savedMap(storage).opened).toBe(base.opened);
    expect(save({ base: null, workspace: NOW }, storage).problem).toContain("opened from a file");
  });

  it.each(kinds)("a $kind map that was opened from a file is saved to a file without that mark", async ({ map }) => {
    const storage = storageWith([]);
    addOpenedMap(map, [], {}, storage);
    const { opened, ...rest } = savedMap(storage);
    const now = new Date(NOW);
    const file = (await encodeMapFile(savedMap(storage), [], now)).contents;
    expect(file).not.toContain(opened!);
    expect(file).not.toContain("opened");
    expect(file).toBe((await encodeMapFile(rest as SavedMap, [], now)).contents);
  });

  it.each(kinds)("stops once the papers are read, when the $kind map it began with is not the saved one", async ({ map }) => {
    const storage = storageWith([map]);
    const start = { base: map, workspace: NOW };
    const first = { base: null, workspace: NOW };
    expect(stopNote(start, savedMap(storage), storage)).toBeNull();
    addOpenedMap(map, [], { replace: true }, storage);
    expect(stopNote(start, savedMap(storage), storage)).toContain("deleted or replaced");
    expect(stopNote(first, savedMap(storage), storage)).toContain("opened from a file");
    expect(stopNote(start, null, storage)).toContain("deleted or replaced");
    expect(stopNote(first, null, storage)).toBeNull();
    // Data that cannot be opened now was not deleted: the save says what is wrong.
    const saved = raw(storage)!;
    storage.values.set(STATE_KEY, "{not json");
    expect(stopNote(start, null, storage)).toBeNull();
    expect(stopNote(start, null, null)).toBeNull();
    storage.values.set(STATE_KEY, saved);
    await eraseAll(storage, async () => {});
    expect(stopNote(start, null, storage)).toContain("Your data was deleted");
  });

  it("saves no map into the workspace that follows after all data was deleted", async () => {
    const storage = storageWith([]);
    const workspace = currentWorkspace(storage);
    await eraseAll(storage, async () => {});
    const erased = raw(storage);
    for (const check of firstChecks(storage, workspace)) {
      expect(check().problem).toContain("Your data was deleted");
      expect(raw(storage)).toBe(erased);
    }
    // Also when the new workspace could not be written. The refused save does not make one.
    storage.values.delete(STATE_KEY);
    for (const check of firstChecks(storage, workspace)) expect(check().problem).toContain("Your data was deleted");
    expect(storage.values.has(STATE_KEY)).toBe(false);
    // Data that cannot be opened is still there, and is called that.
    storage.values.set(STATE_KEY, "{not json");
    for (const check of firstChecks(storage, workspace)) expect(check().problem).toContain("could not be opened");
  });

  it("saves a first check while the workspace is the same, also when there was none yet", () => {
    for (const hasWorkspace of [true, false]) {
      for (const [at, saved] of [checked, paperMap("a", ["x"])].entries()) {
        const storage = storageWith([]);
        if (!hasWorkspace) storage.values.delete(STATE_KEY);
        expect(firstChecks(storage, currentWorkspace(storage))[at]().problem).toBeNull();
        expect(storedMaps(storage)).toEqual([saved]);
      }
    }
  });
});

describe("Delete all my data", () => {
  it("clears every Lite key, starts an empty workspace, and leaves other data alone", async () => {
    const storage = storageWith([paperMap("a", ["x"])]);
    storage.values.set("claimatlas.claimDraft.v1", "full edition");
    saveSavedDraft("A saved draft.", storage);
    const deletePapers = vi.fn(async () => {});
    const changes: string[] = [];
    const stop = onChange((change) => changes.push(change.kind));
    const { result, problem } = await eraseAll(storage, deletePapers);
    stop();
    expect(problem).toBeNull();
    expect(result).toMatchObject({ status: "new", state: { maps: [], drafts: [], settings: {} } });
    expect(deletePapers).toHaveBeenCalledOnce();
    expect(storage.values.has(DRAFTS_KEY)).toBe(false);
    expect([...storage.values.keys()].sort()).toEqual(["claimatlas-lite:state", "claimatlas.claimDraft.v1"]);
    expect(changes).toEqual(["erasing", "erased"]);
  });

  it("says so when the papers could not be deleted, and still deletes the rest", async () => {
    const storage = storageWith([paperMap("a", ["x"])]);
    const { problem } = await eraseAll(storage, async () => { throw new Error("Another tab is open."); });
    expect(problem).toContain("Another tab is open.");
    expect(storedMaps(storage)).toEqual([]);
  });

  it("does not report papers as deleted while another tab keeps the database", async () => {
    const request = {} as IDBOpenDBRequest;
    const factory = { deleteDatabase: () => request } as unknown as IDBFactory;
    await expect(deletePaperDatabase(factory, 5)).rejects.toThrow("Another tab");
    const waiting = deletePaperDatabase(factory, 1_000);
    request.onsuccess!(new Event("success"));
    await expect(waiting).resolves.toBeUndefined();
  });
});
