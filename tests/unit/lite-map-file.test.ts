import { describe, expect, it } from "vitest";
import { claimOf, type ClaimMap } from "../../lite/lib/map/claim-map";
import { mapTitle, missingPapers, withoutPaper } from "../../lite/lib/map/content";
import { buildClaimEvidence, isPaperMap, verifyMapLinks, type MapLink, type PaperMap } from "../../lite/lib/map/map";
import {
  decodeMapFile,
  encodeMapFile,
  type FilePaper,
  fileNameFor,
  MapFileRefused,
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

const encode = async (map: PaperMap | ClaimMap, papers: readonly FilePaper[], now: Date) => (await encodeMapFile(map, papers, now)).contents;

type File = { [key: string]: unknown; map: Record<string, unknown>; papers: Record<string, unknown>[] };
const parsed = async (map: PaperMap | ClaimMap = paperMap()) => JSON.parse(await encode(map, PAPERS, NOW)) as File;

describe("map file round trip", () => {
  it("keeps the map, claims, links, quotes, review choices and paper titles", async () => {
    const map = opened(decodeMapFile(await encode(paperMap(), PAPERS, NOW))) as PaperMap;
    const { sources, links, ...rest } = map;
    const { links: before, ...restBefore } = paperMap();
    expect(rest).toEqual(restBefore);
    expect(links[0]).toEqual({ ...before[0], fromFile: true });
    expect(links[1]).toMatchObject({ kind: "related", title: "Restoration review", fromFile: true });
    expect(sources).toEqual([PAPERS[0], PAPERS[1], PAPERS[2], PAPERS[3]]);
  });

  it("keeps a map of the user's own claim, and a map without a name", async () => {
    const map = opened(decodeMapFile(await encode(claimMap(), PAPERS, NOW)));
    expect(map).toMatchObject({ ...claimMap(), links: [{ quote: "The quote\nspans two lines.", relation: "Contradicts" }] });
    expect(map.title).toBeUndefined();
    expect(mapTitle(map)).toBe("Restored marshes store carbon.");
  });

  it("gives the same file when an opened map is saved again without its papers", async () => {
    const first = await encode(paperMap(), PAPERS, NOW);
    expect(await encode(opened(decodeMapFile(first)), [], NOW)).toBe(first);
  });

  it("never carries a paper's text: a keyword match becomes a short excerpt around the match", async () => {
    const raw = await encode(paperMap(), PAPERS.map((paper) => ({ ...paper, text: PASSAGE, claims: [] })), NOW);
    const file = JSON.parse(raw) as File;
    const passage = (file.map.links as { passage?: string }[])[1].passage!;
    expect(passage.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARACTERS + 2);
    expect(passage).toContain("Restored marshes store carbon.");
    expect(raw).not.toContain(PASSAGE);
    expect(Object.keys(file).sort()).toEqual(["format", "formatVersion", "map", "papers", "savedAt"]);
    expect(file.papers.map((paper) => Object.keys(paper).sort())).toEqual(Array(4).fill(["fingerprint", "id", "title"]));
  });

  it("never carries even a one-sentence paper as a keyword match", async () => {
    const text = "Restored marshes store carbon.";
    const raw = await encode(paperMap({ claims: [{ id: "c1", text: "Marsh" }, { id: "c2", text: "Marshes" }], links: [{ ...keyword, passage: text } as MapLink] }), PAPERS, NOW);
    expect(raw).not.toContain(text);
  });

  it("leaves out references to claims the map does not hold, so its own files always open", async () => {
    const messy = paperMap({
      claimIds: ["c1", "c2", "stale"],
      links: [judged, keyword, { ...judged, key: "stale|src", claimId: "stale" }],
      reviews: { "stale|src": "agree", "c1|src": "agree" },
      removed: ["stale|gone", "c1|gone"],
    });
    const map = opened(decodeMapFile(await encode(messy, PAPERS, NOW))) as PaperMap;
    expect(map.claimIds).toEqual(["c1", "c2"]);
    expect(map.links).toHaveLength(2);
    expect(map.reviews).toEqual({ "c1|src": "agree" });
    expect(map.removed).toEqual(["c1|gone"]);
  });
});

describe("a file never holds the whole text of a paper", () => {
  const first = "Restored marshes store carbon over many years after rewetting.";
  const second = "Drained fields lose it again within a single dry season.";
  const third = "Salt slows that loss in every core we took.";
  const TEXT = `${first} ${second}\n${third}`;
  const quoting = (claimId: string, quote: string, extra: object = {}) => ({ ...judged, key: `${claimId}|src`, claimId, quote, ...extra }) as MapLink;
  const related = (claimId: string, passage: string, paperId = "src") => ({ ...keyword, key: `${claimId}|${paperId}`, claimId, paperId, passage }) as MapLink;
  const papersWith = (text: string, others: Record<string, string> = {}) =>
    PAPERS.map((paper) => ({ ...paper, text: paper.id === "src" ? text : others[paper.id] ?? "Another text, about something else." }));
  type Written = { claimId: string; quote?: string; reason?: string; passage?: string; withheld?: { quote?: { start: number; length: number; hash: string }; reason?: true } };
  const save = async (links: MapLink[], text = TEXT, extra: Partial<PaperMap> = {}, others: Record<string, string> = {}) => {
    const { contents, withheld } = await encodeMapFile(paperMap({ claimIds: ["c1", "c2", "c3"], links, ...extra }), papersWith(text, others), NOW);
    return { contents, withheld, links: (JSON.parse(contents) as File).map.links as Written[] };
  };
  const textOf = (texts: Record<string, string>) => async (id: string) => texts[id] ?? null;

  it("keeps a link whose quote is the whole text, says that the quote is withheld, and puts exactly that quote back from the paper", async () => {
    const { contents, withheld, links } = await save([quoting("c1", TEXT), quoting("c2", second)]);
    expect(withheld).toBe(1);
    expect(contents).not.toContain(first);
    expect(links).toEqual([
      expect.objectContaining({ claimId: "c1", title: "Carbon report", relation: "Contradicts", reason: "It reports a loss.", quote: "", withheld: { quote: { start: 0, length: TEXT.length, hash: expect.stringMatching(/^[0-9a-f]{64}$/) } } }),
      expect.objectContaining({ claimId: "c2", quote: second }),
    ]);

    const map = opened(decodeMapFile(contents)) as PaperMap;
    expect(isPaperMap(map)).toBe(true);
    expect(map.reviews["c1|src"]).toBe("disagree");
    expect(map.links).toHaveLength(2);
    // The paper is still one that the map needs, so Find evidence stays off without it.
    expect(missingPapers(map, [{ id: "root" }])).toEqual([{ id: "src", title: "Carbon report" }]);
    expect(missingPapers({ ...map, links: [map.links[0]] }, [{ id: "root" }])).toHaveLength(1);

    // Without the paper it stays withheld, also through another file.
    const absent = await verifyMapLinks(map.links, [], async () => null);
    expect(absent).toEqual({ links: map.links, failures: [], hidden: 0, restored: 0 });
    expect(await encode(map, [], NOW)).toBe(contents);
    // With it, the exact quote is back.
    const here = await verifyMapLinks(map.links, [], textOf({ src: TEXT }));
    expect(here).toMatchObject({ hidden: 0, restored: 1, failures: [] });
    expect(here.links[0]).toEqual({ ...quoting("c1", TEXT), fromFile: true });
    // Another text at that place is never shown as the quote.
    const other = await verifyMapLinks(map.links, [], textOf({ src: `${TEXT.slice(1)}. ${second}` }));
    expect(other).toMatchObject({ hidden: 1, restored: 0, failures: [{ key: "c1|src", reason: "quote-not-found" }] });
    expect(other.links.map(({ key }) => key)).toEqual(["c2|src"]);
  });

  it("puts the quote back in a check that finds the paper by keyword only, and keeps the link in one that does not find it", async () => {
    const map = opened(decodeMapFile((await save([quoting("c1", TEXT)])).contents)) as PaperMap;
    const candidate = { kind: "related" as const, paperId: "src", title: "Carbon report", passage: TEXT };
    const check = (candidates: (typeof candidate)[], text: string | null) =>
      buildClaimEvidence(map.claims[0], candidates, null, async () => text, new AbortController().signal, map.links);
    expect((await check([candidate], TEXT)).links).toEqual([{ ...quoting("c1", TEXT), fromFile: true }]);
    expect((await check([], TEXT)).links).toEqual([{ ...quoting("c1", TEXT), fromFile: true }]);
    expect((await check([], null)).links).toEqual(map.links);
  });

  it("keeps every quote that holds a part of the text only, however large", async () => {
    const most = TEXT.slice(0, TEXT.indexOf(third)).trim();
    expect(await save([quoting("c1", most)])).toMatchObject({ withheld: 0, links: [{ quote: most }] });
    expect(await save([quoting("c1", first), quoting("c2", second), quoting("c3", most)])).toMatchObject({ withheld: 0, links: [{ quote: first }, { quote: second }, { quote: most }] });
    // The words of the sentence that is missing are in the file, but not the sentence.
    const text = "Restored marshes store carbon. Drained marshes lose carbon.";
    expect(await save([quoting("c1", "Restored marshes store carbon.", { reason: "What is drained would lose it." })], text)).toMatchObject({ withheld: 0 });
  });

  it("withholds no more than it takes when several quotes add up to the text", async () => {
    const { withheld, links } = await save([quoting("c1", first), quoting("c2", second), quoting("c3", third)]);
    expect(withheld).toBe(1);
    expect(links.map(({ quote }) => quote)).toEqual(["", second, third]);
    const map = opened(decodeMapFile((await save([quoting("c1", first), quoting("c2", second), quoting("c3", third)])).contents));
    expect((await verifyMapLinks(map.links, [], textOf({ src: TEXT }))).links.map((link) => "quote" in link && link.quote)).toEqual([first, second, third]);
    // What the paper says twice, a quote that says it once does not hold.
    expect(await save([quoting("c1", `${first} ${second}`)], `${first} ${second} ${first}`)).toMatchObject({ withheld: 0 });
    expect(await save([quoting("c1", `${first} ${second}`), quoting("c2", first)], `${first} ${second} ${first}`)).toMatchObject({ withheld: 1 });
    // Also when each of them is only a few letters long.
    expect(await save([quoting("c1", "Salt fell."), quoting("c2", "Peat rose."), quoting("c3", "Clay held.")], "Salt fell. Peat rose. Clay held.")).toMatchObject({ withheld: 1 });
  });

  it("does not take a text without its line breaks, capitals, last stop or first letter for a part of it", async () => {
    for (const quote of [TEXT.slice(0, -1), TEXT.slice(1)]) expect(await save([quoting("c1", quote)])).toMatchObject({ withheld: 1, links: [{ quote: "" }] });
    const { withheld, links } = await save([quoting("c1", third, { reason: `The source says: ${first.toUpperCase()}  ${second.replace(" ", "\n")}` })]);
    expect(withheld).toBe(1);
    expect(links[0]).toMatchObject({ quote: "", withheld: { quote: {} } });
  });

  it("counts the quote and the reason together, and keeps the reason", async () => {
    const reason = `The next observation was: ${second} ${third}`;
    const { contents, withheld, links } = await save([quoting("c1", first, { reason })]);
    expect(withheld).toBe(1);
    expect(links[0]).toMatchObject({ quote: "", reason });
    expect(contents).not.toContain(first);
    // Also across links, and with the user's own claim.
    expect(await save([quoting("c1", first), quoting("c2", third, { reason: `Next: ${second}` })])).toMatchObject({ withheld: 1, links: [{ quote: "" }, { quote: third }] });
    const own = claimOf(first);
    const link = { ...judged, claimId: own.id, key: `${own.id}|src`, quote: `${second}\n${third}` };
    expect(await encodeMapFile({ ...claimMap(), claimId: own.id, claimText: own.text, links: [link], reviews: {} }, papersWith(TEXT), NOW)).toMatchObject({ withheld: 1 });
  });

  it("never withholds a reason: a reason that holds the whole text by itself refuses the file", async () => {
    const reason = `The source says: ${TEXT.replace("\n", "  ")}`;
    await expect(save([quoting("c1", second, { reason })])).rejects.toMatchObject({ blocked: [{ title: "Carbon report", fields: ["reason"] }] });
  });

  it("counts what is quoted from another copy of the paper", async () => {
    const copy = (claimId: string, quote: string) => ({ ...quoting(claimId, quote), key: `${claimId}|match`, paperId: "match" }) as MapLink;
    const { withheld, contents } = await save([quoting("c1", `${first} ${second}`), copy("c2", third)], TEXT, {}, { match: TEXT });
    expect(withheld).toBe(1);
    expect(contents).toContain(third);
    expect(contents).not.toContain(first);
  });

  it("withholds the excerpt of a keyword match before a quote, and keeps the link", async () => {
    const { contents, withheld, links } = await save([related("c2", `${third} ${third} ${third}`), quoting("c1", `${first} ${second}`)]);
    expect(withheld).toBe(1);
    expect(links).toMatchObject([{ claimId: "c2", passage: "" }, { claimId: "c1", quote: `${first} ${second}` }]);
    expect(opened(decodeMapFile(contents)).links).toHaveLength(2);
  });

  it("refuses the file for a paper that says no more than its title or the claims", async () => {
    for (const quote of ["report", "Carbon report"]) {
      await expect(save([quoting("c1", quote)], "Carbon report")).rejects.toMatchObject({ blocked: [{ title: "Carbon report", fields: ["title"] }] });
    }
    // The paper the map starts from, whose claims belong in the file.
    const root = "Coastal soil survey. Abstract. Wetlands keep their carbon. Restored marshes store carbon. An offered claim.";
    await expect(save([quoting("c1", second, { reason: "The abstract reports it." })], TEXT, {}, { root })).rejects.toMatchObject({ blocked: [{ title: "Coastal soil survey", fields: ["title", "claim"] }] });
  });

  it("withholds nothing from a paper of ordinary length", async () => {
    const quote = "q".repeat(1_000);
    const text = `${"An ordinary sentence of the paper. ".repeat(300)}It ends here. ${quote}`;
    expect(await save([quoting("c1", quote), quoting("c2", text.slice(0, 1_000))], text)).toMatchObject({ withheld: 0, links: [{ quote }, {}] });
  });
});

describe("what counts as the whole text of a paper", () => {
  const long = "Restored marshes store carbon over many years after rewetting, and drained fields lose it again within a single dry season.";
  const papersWith = (texts: Record<string, string>) => PAPERS.map((paper) => ({ ...paper, text: texts[paper.id] ?? "Another text, about something else." }));
  const link = (claimId: string, quote: string, reason = "It reports a loss.") => ({ ...judged, key: `${claimId}|src`, claimId, quote, reason }) as MapLink;
  type Result = { quotes: string[]; withheld: number; contents: string } | { refused: string; blocked: unknown };
  const save = async (text: string, links: MapLink[], extra: Partial<PaperMap> = {}, texts: Record<string, string> = {}): Promise<Result> => {
    const map = paperMap({ claimIds: ["c1", "c2", "c3"], links, ...extra });
    const before = structuredClone(map);
    try {
      const { contents, withheld } = await encodeMapFile(map, papersWith({ src: text, ...texts }), NOW);
      return { contents, withheld, quotes: (JSON.parse(contents) as { map: { links: { quote: string }[] } }).map.links.map(({ quote }) => quote) };
    } catch (error) {
      if (!(error instanceof MapFileRefused)) throw error;
      return { refused: error.message, blocked: error.blocked };
    } finally {
      expect(map).toEqual(before);
    }
  };
  const titled = (title: string, paperId = "src") => (candidate: MapLink) => (candidate.paperId === paperId ? { ...candidate, title } : candidate);

  // The numbers are the ones of the decision on LRR-7 (MYPA-139).
  it("1, 2: short sentences inside longer reasons count, in one reason or two, in any order", async () => {
    const source = `${long}\nAdults only. No children.`;
    const two = await save(source, [link("c1", long, "It limits the sample to adults. Adults only."), link("c2", long.slice(0, 60), "The sample is described so: no children.")]);
    expect(two).toMatchObject({ withheld: 1, quotes: ["", long.slice(0, 60)] });
    expect(await save(source, [link("c1", long, "The sample had no children, and it was adults only.")])).toMatchObject({ withheld: 1, quotes: [""] });
  });

  it("3, 4, 11: a sentence that is not in the file, or only in other words or scattered, is missing", async () => {
    expect(await save(`${long}\nAdults only. No children.`, [link("c1", long, "The sample was adults only.")])).toMatchObject({ withheld: 0, quotes: [long] });
    expect(await save(`${long} No.`, [link("c1", long, "Nothing else is noted.")])).toMatchObject({ withheld: 0, quotes: [long] });
    expect(await save(`${long} No.`, [link("c1", long, "Is it lost? No, it stays.")])).toMatchObject({ withheld: 1, quotes: [""] });
    expect(await save(`${long} Adults saw no children.`, [link("c1", long, "Adults reported that they saw them, but no such children.")])).toMatchObject({ withheld: 0, quotes: [long] });
  });

  it("5, 6: a sentence that the paper has twice must be in the file twice", async () => {
    const twice = `${long} ${long}`;
    const reason = "It says that restored marshes store carbon over many years, which bears on the claim, and it goes on to say at some length why that is so and where it was seen.";
    expect(await save(twice, [link("c1", long, reason)])).toMatchObject({ withheld: 0, quotes: [long] });
    expect(await save(twice, [titled(`Study: ${long}`)(link("c1", long))])).toMatchObject({ withheld: 1, quotes: [""] });
    // The title of a paper is in the file once for every link to it. That says it once.
    const links = [link("c1", "Restored marshes store carbon"), link("c2", "within a single dry season")].map(titled(`Study: ${long}`));
    expect(await save(twice, links)).toMatchObject({ withheld: 0 });
  });

  it("counts a whole phrase that overlaps a longer piece, as often as the file has it", async () => {
    const before = "Restored marshes store carbon over many years after rewetting, in all of the coastal sites that were sampled.";
    const after = "were part of the survey, and drained fields lose the same carbon again within a single dry season of farming.";
    const start = `${before} Adults`;
    const source = `${before} Adults only. No children. ${after}`;
    const quoted = [link("c1", start, "It limits the sample: Adults only."), link("c2", `children. ${after}`, "It adds this: No children.")];
    expect(await save(source, quoted)).toMatchObject({ withheld: 1 });
    expect(await save(source, [quoted[0], { ...quoted[1], reason: "It says who was left out." } as MapLink])).toMatchObject({ withheld: 0 });
    // The paper says it twice: one reason that says it covers one of them.
    const twice = `${before} Adults only. Adults only. No children. ${after}`;
    expect(await save(twice, quoted)).toMatchObject({ withheld: 0 });
    expect(await save(twice, [...quoted, link("c3", "store carbon", "Again: Adults only.")])).toMatchObject({ withheld: 1 });
    // The letters of one reason do not count for two places.
    expect(await save(`${before} Adults only. No adults. ${after}`, [link("c1", start, "It limits the sample: Adults only."), link("c2", after)])).toMatchObject({ withheld: 0 });
  });

  it("finds the places of texts that fit in several, whether the file can leave them out or not", async () => {
    // The six pieces cover every word, but only when each of them is taken for its own place in the paper.
    const source = "soil. silt soil moss soil silt soil. rain mud silt soil rain mud silt reed. moss reed moss reed.";
    const pieces = ["soil. silt soil", "soil moss soil silt soil.", "soil. rain mud silt", "silt soil rain mud silt", "mud silt reed. moss", "reed moss reed."];
    const claims = pieces.map((_, i) => ({ id: `k${i}`, text: `Claim number ${i}` }));
    const quoting = (quotes: string[]) => save(source, quotes.map((quote, i) => link(`k${i}`, quote)), { claims, claimIds: claims.map(({ id }) => id), reviews: {}, removed: [], failures: [] });
    const saved = await quoting(pieces);
    expect(saved).toMatchObject({ withheld: 1 });
    expect((saved as { quotes: string[] }).quotes.filter((quote) => !quote)).toHaveLength(1);
    // The first one can be done without: the other five fit in another way. Without any of those, some word is missing.
    for (const left of pieces.slice(1)) expect(await quoting(pieces.filter((piece) => piece !== left))).toMatchObject({ withheld: 0 });

    const asClaims = pieces.map((text, i) => ({ id: `k${i}`, text }));
    const required = (texts: typeof claims) => save("Another text.", [], { claims: texts, claimIds: texts.map(({ id }) => id), reviews: {}, removed: [], failures: [] }, { root: source });
    expect(await required(asClaims)).toMatchObject({ blocked: [{ title: "Coastal soil survey", fields: ["claim"] }], refused: expect.stringContaining("With the claims, the file would repeat the whole text of “Coastal soil survey”.") });
    for (const left of asClaims.slice(1)) expect(await required(asClaims.filter((claim) => claim !== left))).toMatchObject({ withheld: 0 });
  });

  it("counts words that the file joins, but not a letter that another word ends in", async () => {
    // "restored marshes store" fits twice, so the search has to try both places.
    const source = "Data base. Restored marshes store more restored marshes store.";
    const quoted = [link("c1", "Restored marshes store more restored marshes"), link("c2", "restored marshes store")];
    expect(await save(source, [quoted[0], { ...quoted[1], reason: "See the database here." } as MapLink])).toMatchObject({ withheld: 1 });
    expect(await save(source, quoted)).toMatchObject({ withheld: 0 });
    // The "e" of "twelve" is not the word "the". A part of a word that is a word in the file was cut off there.
    const start = "We measured the carbon in";
    expect(await save(`${start} the restored marshes`, [link("c1", start, "It lists twelve restored marshes.")])).toMatchObject({ withheld: 0 });
    expect(await save(`${start} the restored marshes`, [link("c1", start, "It lists he restored marsh sites.")])).toMatchObject({ withheld: 1 });
  });

  it("does not take long over an abstract that repeats itself, or over a paper of a few words", async () => {
    const abstract = "The effect of restored marshes on the storage of carbon in the soils of the coastal zone is not known. We measured the carbon in the soils of twelve restored marshes and of twelve natural marshes in the north of the country. The carbon in the soils of the restored marshes was lower than the carbon in the soils of the natural marshes in the first years after the restoration. The results show that the restoration of the marshes is a slow way to store carbon in the soils of the coastal zone.";
    const words = abstract.split(" ");
    const reasons = ["It says the soils of the marshes and the storage of the carbon in the soils.", "It says carbon in the soils of the north and the restored marshes in the zone."];
    // One "the" is missing between the two quotes, and the reasons have it.
    const at = words.indexOf("the", 40);
    const quoted = [words.slice(0, at).join(" "), words.slice(at + 1).join(" ")];
    expect(await save(abstract, quoted.map((quote, i) => link(`c${i + 1}`, quote, reasons[i])))).toMatchObject({ withheld: 1 });
    expect(await save(abstract, quoted.map((quote, i) => link(`c${i + 1}`, quote)))).toMatchObject({ withheld: 0 });

    let random = 11;
    const next = (n: number) => (random = (random * 48_271) % 2_147_483_647) % n;
    const few = Array.from({ length: 300 }, () => ["soil", "moss"][next(2)] + (next(6) ? "" : "."));
    const claims = Array.from({ length: 20 }, (_, i) => ({ id: `k${i}`, text: `Claim number ${i}` }));
    const links = claims.map(({ id }, i) => link(id, few.slice(Math.max(0, i * 15 - next(4)), i * 15 + 15).join(" ")));
    const started = performance.now();
    const saved = await save(few.join(" "), links, { claims, claimIds: claims.map(({ id }) => id), reviews: {}, removed: [], failures: [] });
    expect((saved as { withheld: number }).withheld).toBeGreaterThan(0);
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  describe("a paper that repeats a word more often than the search for places can try", () => {
    const soil = (times: number) => Array(times).fill("soil").join(" ");
    const quoted = (times: number) => save(soil(800), [link("c1", soil(times))]);
    const required = (times: number) =>
      save("Another text.", [], { claims: [{ id: "c1", text: soil(times) }], claimIds: ["c1"], reviews: {}, removed: [], failures: [] }, { root: soil(800) });

    it("keeps a quote when the file has too few of the word", async () => {
      // The title "Coastal soil survey" is in the file too, and has the word once.
      for (const times of [450, 798]) expect(await quoted(times)).toMatchObject({ withheld: 0, quotes: [soil(times)] });
    }, 30_000);

    it("saves a claim when the file has too few of the word", async () => {
      const saved = await required(740);
      expect(saved).toMatchObject({ withheld: 0 });
      expect((JSON.parse((saved as { contents: string }).contents) as { map: { claims: unknown } }).map.claims).toEqual([{ id: "c1", text: soil(740) }]);
    }, 30_000);

    it("withholds the quote, and refuses the claim, that has all of them", async () => {
      expect(await quoted(800)).toMatchObject({ withheld: 1, quotes: [""] });
      expect(await required(800)).toMatchObject({ blocked: [{ title: "Coastal soil survey", fields: ["claim"] }] });
    }, 30_000);
  });

  it("counts long pieces that overlap each other, also when what each adds is short", async () => {
    // Between the two quotes "at every site" is missing. One reason has its first words, the other its last.
    const start = "Restored marshes store carbon over many years after careful rewetting";
    const end = "where cores were taken in spring and drained fields lose it again within one dry season.";
    const source = `${start} at every site ${end}`;
    const reasons = ["They do so after careful rewetting at, it says.", "It holds for every site where cores were taken."];
    expect(await save(source, [link("c1", start, reasons[0]), link("c2", end, reasons[1])])).toMatchObject({ withheld: 1 });
    expect(await save(source, [link("c1", start, reasons[0]), link("c2", end)])).toMatchObject({ withheld: 0 });
    expect(await save(source, [link("c1", start), link("c2", end, reasons[1])])).toMatchObject({ withheld: 0 });
  });

  it("7, 8, 10: refuses the file when its title, claims or reasons are the whole text, and says which", async () => {
    const title = await save(long, [titled(long)(link("c1", "Restored marshes store carbon"))]);
    expect(title).toMatchObject({ blocked: [{ title: long, fields: ["title"] }] });
    expect(title).toMatchObject({ refused: expect.stringMatching(/^This map cannot be saved to a file\. With the paper titles, the file would repeat the whole text of “Restored marshes .*…”\..*no map file can keep everything this map needs without repeating that paper\. Nothing was downloaded, and your map here is unchanged\.$/) });
    const claims = [{ id: "c1", text: long }];
    const start = (root: string) => save("A source.", [link("c1", "A")], { claims, claimIds: ["c1"], reviews: {}, removed: [], failures: [] }, { root });
    for (const root of [`Coastal soil survey\nAbstract\n${long}`, `Coastal soil survey\nABSTRACT: ${long}`, `Coastal soil survey\nA B S T R A C T\n${long}`, `Coastal soil survey\n1. Introduction\n${long}`]) {
      expect(await start(root)).toMatchObject({ blocked: [{ title: "Coastal soil survey", fields: ["title", "claim"] }], refused: expect.stringContaining("With the paper titles and the claims, the file would repeat the whole text of “Coastal soil survey”.") });
    }
    // 9: a line of the paper that the file does not have.
    expect(await start(`Coastal soil survey\nAda Moss and Bo Reed\nAbstract\n${long}`)).toMatchObject({ withheld: 0 });
    expect(await save(long, [link("c1", "Restored marshes store carbon", `It says: ${long}`)])).toMatchObject({ blocked: [{ fields: ["reason"] }] });
    // The map's own name is in every file too.
    expect(await save(long, [link("c1", "Restored marshes store carbon")], { title: long })).toMatchObject({ blocked: [{ fields: ["name"] }] });
  });

  it("counts a quote that could not be put back later as one that every file must have", async () => {
    // Its own paper is not here; the paper that is here has the same text.
    const elsewhere = { ...link("c1", long), key: "c1|gone", paperId: "gone", fromFile: true } as MapLink;
    const papers = papersWith({ src: long }).filter(({ id }) => id !== "gone");
    const map = paperMap({ links: [elsewhere, link("c2", "Restored marshes store carbon")], removed: [] });
    await expect(encodeMapFile(map, papers, NOW)).rejects.toMatchObject({ blocked: [{ title: "Carbon report", fields: ["quote"] }] });
  });

  it("does not take the rest of a word that was cut off for a missing part, but does take a missing word for one", async () => {
    const at = long.indexOf("years");
    expect(await save(long, [link("c1", long.slice(0, at + 2)), link("c2", long.slice(at + 4))])).toMatchObject({ withheld: 1 });
    expect(await save(long, [link("c1", long.slice(0, at)), link("c2", long.slice(at + 5))])).toMatchObject({ withheld: 0 });
    expect(await save(long, [link("c1", long.slice(0, at)), link("c2", long.slice(at + 5), "It took years.")])).toMatchObject({ withheld: 1 });
  });

  it("takes a heading for one only where it stands alone", async () => {
    expect(await save(`An abstract idea. ${long}`, [link("c1", long, "It is an idea.")])).toMatchObject({ withheld: 0 });
  });

  it("is quick for papers of ordinary length, also when a map quotes them a lot", async () => {
    let random = 7;
    const next = (n: number) => (random = (random * 48_271) % 2_147_483_647) % n;
    const words = Array.from({ length: 3_000 }, () => Array.from({ length: 1 + next(4) }, () => "bdfglmnprst"[next(11)] + "aeiou"[next(5)]).join(""));
    const paper = () => Array.from({ length: 9_000 }, (_, i) => words[next(words.length)] + (i % 14 === 13 ? "." : "")).join(" ");
    const claims = Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, text: `Claim number ${i} about marsh carbon.` }));
    const papers = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, title: `Paper ${i}`, fingerprint: null, text: paper() }));
    const links = claims.flatMap(({ id }, c) => papers.map((source, i) => ({ ...judged, key: `${id}|${source.id}`, claimId: id, paperId: source.id, title: source.title, quote: source.text.slice((c + i) * 900, (c + i) * 900 + 800) }) as MapLink));
    const started = performance.now();
    expect(await encodeMapFile(paperMap({ claims, claimIds: claims.map(({ id }) => id), links, reviews: {}, removed: [], failures: [] }), papers, NOW)).toMatchObject({ withheld: 0 });
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe("map file versions", () => {
  it("brings an older version up to date one step at a time", async () => {
    const file = await parsed();
    const { map, ...rest } = file;
    const oldest = { ...rest, formatVersion: 1, oldMap: map };
    const result = decodeMapFile(JSON.stringify(oldest), {
      1: ({ oldMap, ...others }) => ({ ...others, middle: oldMap }),
      2: ({ middle, ...others }) => ({ ...others, map: middle }),
    }, 3);
    expect(result).toMatchObject({ ok: true, fromVersion: 1 });
    expect(opened(result)).toEqual(opened(decodeMapFile(JSON.stringify(file))));
  });

  it("says so when an old version can no longer be opened, or cannot be brought up to date", async () => {
    const raw = JSON.stringify(await parsed());
    expect(decodeMapFile(raw, {}, 2)).toMatchObject({ ok: false, kind: "incompatible", reason: expect.stringContaining("old format 1") });
    const broken = { 1: () => { throw new Error("no"); } };
    expect(decodeMapFile(raw, broken, 2)).toMatchObject({ ok: false, kind: "damaged" });
  });

  it("refuses a file from a newer version, and names both versions", async () => {
    const result = decodeMapFile(JSON.stringify({ ...await parsed(), formatVersion: 9 }));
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
    ["a withheld quote without its place", (file) => { Object.assign((file.map.links as object[])[0], { quote: "", withheld: { quote: { start: -1, length: 5, hash: "x" } } }); }],
    ["a quote that is there and withheld", (file) => { Object.assign((file.map.links as object[])[0], { withheld: { quote: { start: 0, length: 5, hash: "0".repeat(64) } } }); }],
    ["a withheld reason without a quote", (file) => { Object.assign((file.map.links as object[])[0], { quote: "", withheld: { reason: true } }); }],
    ["an unknown review choice", (file) => { file.map.reviews = { "c1|src": "maybe" }; }],
    ["a review of an unknown paper", (file) => { file.map.reviews = { "c1|other": "agree" }; }],
    ["an unknown start", (file) => { file.map.start = "folder"; }],
    ["a listed link that was removed", (file) => { file.map.removed = ["c1|src"]; }],
    ["the same link twice", (file) => { (file.map.links as unknown[]).push((file.map.links as unknown[])[0]); }],
  ];
  it.each(changed)("refuses %s", async (_, change) => {
    const file = await parsed();
    change(file);
    expect(decodeMapFile(JSON.stringify(file))).toMatchObject({ ok: false, kind: "damaged", reason: expect.stringContaining("damaged or incomplete") });
  });

  it("refuses a claim map whose claim was edited in the file", async () => {
    const file = await parsed(claimMap());
    file.map.claimText = "Another claim.";
    expect(decodeMapFile(JSON.stringify(file))).toMatchObject({ ok: false, kind: "damaged" });
  });

  it("reads only the fields of a map, so nothing else in a file is stored", async () => {
    const file = await parsed();
    file.map.paperText = "the full text";
    (file.map.links as Record<string, unknown>[])[0].fullText = "the full text";
    Object.assign((file.map.links as object[])[0], { withheld: { text: "the full text" } });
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

  it("go with their paper", async () => {
    const map = withoutPaper(opened(decodeMapFile(JSON.stringify(await parsed()))) as PaperMap, "src")!;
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
