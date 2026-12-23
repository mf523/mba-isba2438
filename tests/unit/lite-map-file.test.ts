import { describe, expect, it } from "vitest";
import { claimOf, type ClaimMap } from "../../lite/lib/map/claim-map";
import { mapTitle, withoutPaper } from "../../lite/lib/map/content";
import { buildClaimEvidence, verifyMapLinks, type MapLink, type PaperMap } from "../../lite/lib/map/map";
import {
  decodeMapFile,
  encodeMapFile,
  type FilePaper,
  fileNameFor,
  MAX_EXCERPT_CHARACTERS,
  type DecodedMapFile,
} from "../../lite/lib/map/map-file";

const NOW = new Date("2026-12-23T12:00:00.000Z");
const hash = (letter: string) => `sha256:${letter.repeat(64)}`;

const PAPERS = [
  { id: "root", title: "Coastal soil survey", fingerprint: hash("a") },
  { id: "src", title: "Carbon report", fingerprint: hash("b") },
  { id: "match", title: "Restoration review", fingerprint: hash("c") },
  { id: "gone", title: "A removed source", fingerprint: hash("d") },
  { id: "unused", title: "A paper the map does not mention", fingerprint: hash("e") },
];

/** A passage as Lite keeps it for a keyword match: 2,400 characters of the paper. */
const PASSAGE = `${"Filler words come first here. ".repeat(40)}Restored marshes store carbon. ${"More filler words follow it. ".repeat(40)}`.slice(0, 2_400);

const judged: MapLink = {
  kind: "judged", key: "c1|src", claimId: "c1", paperId: "src", title: "Carbon report",
  relation: "Contradicts", quote: "The quote\nspans two lines.", reason: "It reports a loss.",
};
const keyword: MapLink = {
  kind: "related", key: "c2|match", claimId: "c2", paperId: "match", title: "Restoration review", passage: PASSAGE,
};

function paperMap(overrides: Partial<PaperMap> = {}): PaperMap {
  return {
    schemaVersion: 1,
    id: "map-1",
    title: "My wetlands map",
    rootPaperId: "root",
    rootTitle: "Coastal soil survey",
    claims: [{ id: "c1", text: "Wetlands keep their carbon." }, { id: "c2", text: "Restored marshes store carbon." }, { id: "c3", text: "An offered claim." }],
    claimIds: ["c1", "c2"],
    links: [judged, keyword],
    reviews: { "c1|src": "disagree", "c2|match": "agree" },
    removed: ["c1|gone"],
    failures: [{ key: "c2|src", claimId: "c2", paperId: "src", reason: "quote-not-found" }],
    builtAt: "2026-12-22T10:00:00.000Z",
    ...overrides,
  };
}

function claimMap(): ClaimMap {
  const claim = claimOf("Restored marshes store carbon.");
  return {
    schemaVersion: 1,
    id: "map-2",
    claimId: claim.id,
    claimText: claim.text,
    links: [{ ...judged, claimId: claim.id, key: `${claim.id}|src` }],
    reviews: { [`${claim.id}|src`]: "agree" },
    removed: [],
    failures: [],
    builtAt: "2026-12-22T10:00:00.000Z",
  };
}

function opened(result: DecodedMapFile) {
  if (!result.ok) throw new Error(result.reason);
  return result.map;
}

const encode = (map: PaperMap | ClaimMap, papers: readonly FilePaper[], now: Date) => encodeMapFile(map, papers, now).contents;

type File = { [key: string]: unknown; map: Record<string, unknown>; papers: Record<string, unknown>[] };
const parsed = (map: PaperMap | ClaimMap = paperMap()) => JSON.parse(encode(map, PAPERS, NOW)) as File;

describe("map file round trip", () => {
  it("keeps the map, claims, links, quotes, review choices and paper titles", () => {
    const map = opened(decodeMapFile(encode(paperMap(), PAPERS, NOW))) as PaperMap;
    const { sources, links, ...rest } = map;
    const { links: before, ...restBefore } = paperMap();
    expect(rest).toEqual(restBefore);
    expect(links[0]).toEqual({ ...before[0], fromFile: true });
    expect(links[1]).toMatchObject({ kind: "related", title: "Restoration review", fromFile: true });
    expect(sources).toEqual([PAPERS[0], PAPERS[1], PAPERS[2], PAPERS[3]]);
  });

  it("keeps a map of the user's own claim, and a map without a name", () => {
    const map = opened(decodeMapFile(encode(claimMap(), PAPERS, NOW)));
    expect(map).toMatchObject({ ...claimMap(), links: [{ quote: "The quote\nspans two lines.", relation: "Contradicts" }] });
    expect(map.title).toBeUndefined();
    expect(mapTitle(map)).toBe("Restored marshes store carbon.");
  });

  it("gives the same file when an opened map is saved again without its papers", () => {
    const first = encode(paperMap(), PAPERS, NOW);
    expect(encode(opened(decodeMapFile(first)), [], NOW)).toBe(first);
  });

  it("never carries a paper's text: a keyword match becomes a short excerpt around the match", () => {
    const raw = encode(paperMap(), PAPERS.map((paper) => ({ ...paper, text: PASSAGE, claims: [] })), NOW);
    const file = JSON.parse(raw) as File;
    const passage = (file.map.links as { passage?: string }[])[1].passage!;
    expect(passage.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARACTERS + 2);
    expect(passage).toContain("Restored marshes store carbon.");
    expect(raw).not.toContain(PASSAGE);
    expect(Object.keys(file).sort()).toEqual(["format", "formatVersion", "map", "papers", "savedAt"]);
    expect(file.papers.map((paper) => Object.keys(paper).sort())).toEqual(Array(4).fill(["fingerprint", "id", "title"]));
  });

  it("never carries even a one-sentence paper as a keyword match", () => {
    const text = "Restored marshes store carbon.";
    const raw = encode(paperMap({ claims: [{ id: "c1", text: "Marsh" }, { id: "c2", text: "Marshes" }], links: [{ ...keyword, passage: text } as MapLink] }), PAPERS, NOW);
    expect(raw).not.toContain(text);
  });

  it("leaves out references to claims the map does not hold, so its own files always open", () => {
    const messy = paperMap({
      claimIds: ["c1", "c2", "stale"],
      links: [judged, keyword, { ...judged, key: "stale|src", claimId: "stale" }],
      reviews: { "stale|src": "agree", "c1|src": "agree" },
      removed: ["stale|gone", "c1|gone"],
    });
    const map = opened(decodeMapFile(encode(messy, PAPERS, NOW))) as PaperMap;
    expect(map.claimIds).toEqual(["c1", "c2"]);
    expect(map.links).toHaveLength(2);
    expect(map.reviews).toEqual({ "c1|src": "agree" });
    expect(map.removed).toEqual(["c1|gone"]);
  });
});

describe("how much of a paper a map file holds", () => {
  const first = "Restored marshes store carbon over many years after rewetting.";
  const second = "Drained fields lose it again within a single dry season.";
  const third = "Salt slows that loss in every core we took.";
  const TEXT = `${first} ${second}\n${third}`;
  const quoting = (claimId: string, quote: string, extra: object = {}) => ({ ...judged, key: `${claimId}|src`, claimId, quote, ...extra }) as MapLink;
  const save = (links: MapLink[], text = TEXT, extra: Partial<PaperMap> = {}) => {
    const all = paperMap({ claimIds: ["c1", "c2", "c3"], links, ...extra });
    const { contents, leftOut } = encodeMapFile(all, PAPERS.map((paper) => ({ ...paper, text: paper.id === "src" ? text : "Another text." })), NOW);
    return { contents, leftOut, links: (JSON.parse(contents) as File).map.links as { claimId: string; quote?: string; passage?: string }[] };
  };

  it("never holds a paper's whole text as a quote, and says that the link was left out", () => {
    const { contents, leftOut, links } = save([quoting("c1", TEXT), quoting("c2", second)]);
    expect(leftOut).toBe(1);
    expect(contents).not.toContain(JSON.stringify(TEXT).slice(1, -1));
    // The other quote is kept word for word, and the choice on the link that was left out is kept too.
    expect(links).toEqual([expect.objectContaining({ claimId: "c2", quote: second })]);
    const map = opened(decodeMapFile(contents)) as PaperMap;
    expect(map.reviews["c1|src"]).toBe("disagree");
    expect(map.claimIds).toContain("c1");
  });

  it("does not hold it as several quotes that add up to it, or as nearly all of it", () => {
    const { leftOut, links } = save([quoting("c1", first), quoting("c2", second), quoting("c3", third)]);
    expect(links.map(({ quote }) => quote)).toEqual([first]);
    expect(leftOut).toBe(2);
    expect(save([quoting("c1", TEXT.slice(1, -1))])).toMatchObject({ leftOut: 1, links: [] });
  });

  it("counts a part that is quoted more than once a single time", () => {
    expect(save([quoting("c1", first), quoting("c2", first), quoting("c3", first.slice(5, 40))])).toMatchObject({ leftOut: 0, links: { length: 3 } });
  });

  it("does not hold it in the model's reason", () => {
    const { contents, leftOut } = save([quoting("c1", second, { reason: `The source says: ${TEXT.replace("\n", "  ")}` })]);
    expect(leftOut).toBe(1);
    expect(contents).not.toContain(third);
  });

  it("shortens the excerpts of keyword matches to what the quotes leave, and keeps the links", () => {
    const related = (claimId: string, passage: string) => ({ ...keyword, key: `${claimId}|src`, claimId, paperId: "src", passage }) as MapLink;
    const { leftOut, links } = save([related("c2", TEXT), quoting("c1", first), related("c3", TEXT)]);
    expect(leftOut).toBe(0);
    expect(links.map(({ claimId }) => claimId)).toEqual(["c2", "c1", "c3"]);
    const held = new Set<number>();
    for (const { quote, passage } of links) {
      const part = (quote ?? passage!).replace(/^…|…$/g, "");
      const at = TEXT.indexOf(part);
      expect(at).toBeGreaterThanOrEqual(0);
      for (let i = at; i < at + part.length; i++) held.add(i);
    }
    expect(held.size).toBeLessThanOrEqual(TEXT.length / 2);
    // Such a file opens like any other.
    expect(opened(decodeMapFile(save([related("c2", TEXT), quoting("c1", first), related("c3", TEXT)]).contents)).links).toHaveLength(3);
  });

  it("leaves nothing out of a paper of ordinary length", () => {
    const quote = "q".repeat(1_000);
    const text = `${"An ordinary sentence of the paper. ".repeat(300)}${quote}`;
    expect(save([quoting("c1", quote), quoting("c2", text.slice(0, 1_000))], text)).toMatchObject({ leftOut: 0, links: [{ quote }, {}] });
  });
});

describe("map file versions", () => {
  it("brings an older version up to date one step at a time", () => {
    const file = parsed();
    const { map, ...rest } = file;
    const oldest = { ...rest, formatVersion: 1, oldMap: map };
    const result = decodeMapFile(JSON.stringify(oldest), {
      1: ({ oldMap, ...others }) => ({ ...others, middle: oldMap }),
      2: ({ middle, ...others }) => ({ ...others, map: middle }),
    }, 3);
    expect(result).toMatchObject({ ok: true, fromVersion: 1 });
    expect(opened(result)).toEqual(opened(decodeMapFile(JSON.stringify(file))));
  });

  it("says so when an old version can no longer be opened, or cannot be brought up to date", () => {
    const raw = JSON.stringify(parsed());
    expect(decodeMapFile(raw, {}, 2)).toMatchObject({ ok: false, kind: "incompatible", reason: expect.stringContaining("old format 1") });
    const broken = { 1: () => { throw new Error("no"); } };
    expect(decodeMapFile(raw, broken, 2)).toMatchObject({ ok: false, kind: "damaged" });
  });

  it("refuses a file from a newer version, and names both versions", () => {
    const result = decodeMapFile(JSON.stringify({ ...parsed(), formatVersion: 9 }));
    expect(result).toMatchObject({ ok: false, kind: "incompatible", reason: expect.stringMatching(/newer version.*format 9.*up to 1/) });
  });
});

describe("files that are not a sound map", () => {
  it.each(["", "{not json", "[]", "null", '{"format":"something-else"}'])("refuses %j as not a map file", (raw) => {
    expect(decodeMapFile(raw)).toMatchObject({ ok: false, kind: "not-a-map" });
  });

  const changed: [string, (file: File) => void][] = [
    ["no version", (file) => { delete file.formatVersion; }],
    ["no map", (file) => { delete (file as Record<string, unknown>).map; }],
    ["no papers", (file) => { delete (file as Record<string, unknown>).papers; }],
    ["a fingerprint of another kind", (file) => { file.papers[0].fingerprint = "oversized|x"; }],
    ["a missing root paper", (file) => { file.papers.shift(); }],
    ["a selected claim that is not listed", (file) => { file.map.claimIds = ["other"]; }],
    ["a link to an unknown claim", (file) => { (file.map.links as Record<string, unknown>[])[0].claimId = "other"; }],
    ["a link to an unknown paper", (file) => { (file.map.links as Record<string, unknown>[])[0].paperId = "other"; }],
    ["a link from the paper to itself", (file) => { (file.map.links as Record<string, unknown>[])[0].paperId = "root"; }],
    ["an unknown relation", (file) => { (file.map.links as Record<string, unknown>[])[0].relation = "Proves"; }],
    ["a judgment without a quote", (file) => { (file.map.links as Record<string, unknown>[])[0].quote = " "; }],
    ["an unknown review choice", (file) => { file.map.reviews = { "c1|src": "maybe" }; }],
    ["a review of an unknown paper", (file) => { file.map.reviews = { "c1|other": "agree" }; }],
    ["an unknown start", (file) => { file.map.start = "folder"; }],
    ["a listed link that was removed", (file) => { file.map.removed = ["c1|src"]; }],
    ["the same link twice", (file) => { (file.map.links as unknown[]).push((file.map.links as unknown[])[0]); }],
  ];
  it.each(changed)("refuses %s", (_, change) => {
    const file = parsed();
    change(file);
    expect(decodeMapFile(JSON.stringify(file))).toMatchObject({ ok: false, kind: "damaged", reason: expect.stringContaining("damaged or incomplete") });
  });

  it("refuses a claim map whose claim was edited in the file", () => {
    const file = parsed(claimMap());
    file.map.claimText = "Another claim.";
    expect(decodeMapFile(JSON.stringify(file))).toMatchObject({ ok: false, kind: "damaged" });
  });

  it("reads only the fields of a map, so nothing else in a file is stored", () => {
    const file = parsed();
    file.map.paperText = "the full text";
    (file.map.links as Record<string, unknown>[])[0].fullText = "the full text";
    file.papers[0].text = "the full text";
    expect(JSON.stringify(opened(decodeMapFile(JSON.stringify(file))))).not.toContain("the full text");
  });
});

describe("quotes of an opened map", () => {
  const claim = { id: "c1", text: "Wetlands keep their carbon." };
  const fromFile = { ...judged, fromFile: true } as MapLink;

  it("are kept while the paper is absent, and checked as soon as its text is here", async () => {
    expect(await verifyMapLinks([fromFile], [], async () => null)).toMatchObject({ links: [fromFile], failures: [], hidden: 0 });
    expect(await verifyMapLinks([fromFile], [], async () => "x The quote\nspans two lines. y")).toMatchObject({ links: [fromFile], hidden: 0 });
    expect(await verifyMapLinks([fromFile], [], async () => "Another text.")).toMatchObject({ links: [], hidden: 1 });
  });

  it("are not kept for a link that did not come from a file", async () => {
    expect(await verifyMapLinks([judged], [], async () => null)).toMatchObject({ links: [], hidden: 1 });
  });

  it("survive a check of the collection that does not find the paper", async () => {
    const { links } = await buildClaimEvidence(claim, [], null, async () => null, new AbortController().signal, [fromFile]);
    expect(links).toEqual([fromFile]);
  });

  it("go with their paper", () => {
    const map = withoutPaper(opened(decodeMapFile(JSON.stringify(parsed()))) as PaperMap, "src")!;
    expect(JSON.stringify(map)).not.toContain("src");
  });
});

describe("file names", () => {
  it.each([
    ["My wetlands: map / 2026?", "My-wetlands-map-2026.md"],
    ["../..", "map.md"],
    ["Études über Moore", "Études-über-Moore.md"],
  ])("%s", (title, expected) => {
    expect(fileNameFor(paperMap({ title }), ".md")).toBe(expected);
  });
});
