/**
 * Map files (lite PRD L-8): one map, written to a file on the user's computer
 * and opened again in this browser or another one.
 *
 * What a file holds: the map's name, its claims, its links with their quotes
 * and reasons, the review choices, the removals, and for every paper its title
 * and the hash of its PDF's contents. What it never holds: a paper's text. A
 * keyword match, which has no quote, carries a short excerpt instead of the
 * passage kept in the browser. Every link is in the file. When its texts would
 * add up to the whole text of a paper, as with a one-paragraph abstract that is
 * quoted in full, a quote is withheld: the link says so, and carries the place
 * and the hash of the quote, which put it back where the paper is present. When
 * the texts that no file can leave out add up to it on their own, there is no
 * file (`MapFileRefused`).
 *
 * The file is versioned. An older version is brought up to date one step at a
 * time (`MAP_FILE_MIGRATIONS`); a newer one, or a file that is not a sound map,
 * is refused with a reason. Decoding never touches storage, so a refused file
 * changes nothing. Only the fields listed here are read from a file.
 */
import { MAX_CLAIM_CHARACTERS } from "../claim-text";
import { isContentFingerprint, type Claim } from "../collection/records";
import { sha256 } from "../sha256";
import { CLAIM_MAP_SCHEMA_VERSION, claimOf, isClaimMap } from "./claim-map";
import { isFromPaper, mapTitle, MAX_TITLE_CHARACTERS, neededPapers, splitKey, type SavedMap } from "./content";
import { excerptOf } from "./excerpt";
import { fileTexts, mayHoldWhole, paperText, textsHoldingWhole } from "./whole-text";
import {
  isMapLink,
  isPaperMap,
  MAP_SCHEMA_VERSION,
  MAX_FAILURES,
  NEW_MAP_ID,
  reviewKey,
  type MapFailure,
  type MapJudgedLink,
  type MapLink,
  type MapSource,
} from "./map";

export const MAP_FILE_FORMAT = "claimatlas-lite-map";
export const MAP_FILE_VERSION = 1;
export const MAP_FILE_EXTENSION = ".claimatlas-map.json";
/** Browser storage holds about 5 MB in all, so a larger file cannot be a map that fits. */
export const MAX_MAP_FILE_BYTES = 5_000_000;
/** The longest excerpt of a keyword match that a file carries. */
export const MAX_EXCERPT_CHARACTERS = 280;

type RawFile = Record<string, unknown>;
/** Turns the contents of a version N file into those of version N + 1. */
export type MapFileMigrations = Record<number, (file: RawFile) => RawFile>;
/** Version 1 is the first version, so there is nothing to migrate yet. */
export const MAP_FILE_MIGRATIONS: MapFileMigrations = {};

export type DecodedMapFile =
  | { ok: true; map: SavedMap; fromVersion: number }
  | { ok: false; kind: "not-a-map" | "damaged" | "incompatible"; reason: string };

/** A paper of the collection, as far as a map file describes it. */
export type FilePaper = {
  id: string;
  title: string;
  fingerprint?: string | null;
  /** Its extracted text. It is never written; it shows whether the file would hold all of it. */
  text?: string;
};

/** `withheld`: how many links are in the file without their quote or excerpt, because with it the file would hold a paper's whole text. */
export type EncodedMapFile = { contents: string; withheld: number };

/** The texts that every file of a map holds. A quote is one when it could not be put back later. */
export type RequiredField = "name" | "title" | "claim" | "reason" | "quote";
const FIELD_NAMES: Record<RequiredField, string> = {
  name: "the map's name",
  title: "the paper titles",
  claim: "the claims",
  reason: "the model's reasons",
  quote: "quotes that could not be restored later",
};
const MAX_NAMED_TITLE_CHARACTERS = 100;

/**
 * A map has no file when the texts that every file holds would repeat a
 * paper's whole text (PM decision on LRR-7). The message says which paper and
 * which texts; nothing was written or changed.
 */
export class MapFileRefused extends Error {
  constructor(readonly blocked: readonly { title: string; fields: readonly RequiredField[] }[]) {
    const and = new Intl.ListFormat("en", { type: "conjunction" });
    const papers = blocked.map(({ title, fields }) => {
      const name = title.length > MAX_NAMED_TITLE_CHARACTERS ? `${title.slice(0, MAX_NAMED_TITLE_CHARACTERS).trim()}…` : title;
      return `With ${and.format(fields.map((field) => FIELD_NAMES[field]))}, the file would repeat the whole text of “${name}”.`;
    });
    super(
      `This map cannot be saved to a file. ${papers.join(" ")} Every map file has to hold them, so no map file can keep everything this map needs without repeating ${blocked.length === 1 ? "that paper" : "those papers"}. Nothing was downloaded, and your map here is unchanged.`,
    );
    this.name = "MapFileRefused";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

type FileLink = Pick<MapLink, "kind" | "claimId" | "paperId" | "title"> &
  ({ passage: string } | Pick<MapJudgedLink, "relation" | "quote" | "reason" | "withheld">);

type RequiredText = { field: RequiredField; text: string };

/**
 * The links as a file holds them. Every link is there. `papers` are the papers
 * of the map whose texts are here, and `given` is what the file says anyway:
 * names, titles and claims.
 *
 * Only when all of it would add up to the whole text of a paper is something
 * withheld, and then no more than it takes: what fits is put in one by one, the
 * quotes first, the short ones before the long ones, and then the excerpts of
 * keyword matches. A quote is put in word for word or not at all. A reason is
 * always there. When what is always there adds up to a paper by itself, this
 * throws `MapFileRefused`.
 */
function linksForFile(
  links: readonly MapLink[],
  claimText: ReadonlyMap<string, string>,
  papers: readonly { id: string; title: string; text: string }[],
  given: readonly RequiredText[],
): { links: FileLink[]; withheld: number } {
  const written = links.map((link): FileLink => {
    const { kind, claimId, paperId, title } = link;
    return {
      kind, claimId, paperId, title,
      ...(link.kind === "judged"
        ? { relation: link.relation, quote: link.quote, reason: link.reason, ...(link.withheld ? { withheld: link.withheld } : {}) }
        : { passage: excerptOf(link, claimText.get(claimId) ?? "", MAX_EXCERPT_CHARACTERS) }),
    };
  });
  const judged = written.flatMap((link) => ("passage" in link ? [] : [link]));
  const matches = written.flatMap((link) => ("passage" in link ? [link] : []));
  const textOf = new Map(papers.map((paper) => [paper.id, paper.text]));
  // A quote that is not in a text here cannot be put back later, so it is never withheld.
  const placeOf = (link: { paperId: string; quote: string }) => (link.quote ? (textOf.get(link.paperId)?.indexOf(link.quote) ?? -1) : -1);
  const quotes = judged.filter((link) => placeOf(link) >= 0).sort((a, b) => a.quote.length - b.quote.length);
  const required: RequiredText[] = [
    ...given,
    ...judged.map((link) => ({ field: "reason" as const, text: link.reason })),
    ...judged.filter((link) => !quotes.includes(link)).map((link) => ({ field: "quote" as const, text: link.quote })),
  ];

  const everything = fileTexts([...required.map(({ text }) => text), ...quotes.map(({ quote }) => quote), ...matches.map(({ passage }) => passage)]);
  const atRisk = papers.map(({ title, text }) => ({ title, text: paperText(text) })).filter(({ text }) => mayHoldWhole(text, everything));
  const holdsWhole = (texts: typeof everything.texts) => atRisk.some(({ text }) => textsHoldingWhole(text, texts));

  const kept = everything.texts.slice(0, required.length);
  const blocked = atRisk.flatMap(({ title, text }) => {
    const holding = textsHoldingWhole(text, kept);
    return holding ? [{ title, fields: [...new Set(holding.map((i) => required[i].field))] }] : [];
  });
  if (blocked.length) throw new MapFileRefused(blocked);
  if (!holdsWhole(everything.texts)) return { links: written, withheld: 0 };

  let withheld = 0;
  [...quotes, ...matches].forEach((link, i) => {
    const text = everything.texts[required.length + i];
    if (!holdsWhole([...kept, text])) {
      kept.push(text);
      return;
    }
    withheld++;
    if ("passage" in link) link.passage = "";
    else Object.assign(link, { quote: "", withheld: { quote: { start: placeOf(link), length: link.quote.length, hash: sha256(link.quote) } } });
  });
  return { links: written, withheld };
}

/**
 * The contents of a map file. The caller checks the map's quotes first
 * (`verifyMapLinks`), and gives the papers with their texts. Throws
 * `MapFileRefused` for a map that no file can hold.
 */
export async function encodeMapFile(map: SavedMap, papers: readonly FilePaper[], now: Date = new Date()): Promise<EncodedMapFile> {
  const claims: Claim[] = isFromPaper(map) ? map.claims.map(({ id, text }) => ({ id, text })) : [{ id: map.claimId, text: map.claimText }];
  const claimText = new Map(claims.map((claim) => [claim.id, claim.text]));
  // A reference to a claim that this map does not hold (left by a tab with an
  // older reading of the paper) means nothing in another browser.
  const known = (key: string) => {
    const ids = splitKey(key);
    return !!ids && claimText.has(ids.claimId);
  };
  const claimIds = isFromPaper(map) ? map.claimIds.filter((id) => claimText.has(id)) : [map.claimId];
  const reviews = Object.fromEntries(Object.entries(map.reviews).filter(([key]) => known(key)));
  const removed = map.removed.filter(known);
  const failures = map.failures.filter((failure) => claimText.has(failure.claimId))
    .map(({ claimId, paperId, reason }) => ({ claimId, paperId, reason }));

  // Every paper the map mentions, so that a removal still counts in another browser.
  const titles = new Map(neededPapers(map).map((paper) => [paper.id, paper.title]));
  const mentioned = [
    ...titles.keys(),
    ...[...Object.keys(reviews), ...removed].map((key) => splitKey(key)!.paperId),
    ...failures.map((failure) => failure.paperId),
  ];
  const sources: MapSource[] = [...new Set(mentioned)].map((id) => {
    const here = papers.find((paper) => paper.id === id);
    const earlier = map.sources?.find((source) => source.id === id);
    const fingerprint = here?.fingerprint ?? earlier?.fingerprint ?? null;
    return {
      id,
      title: titles.get(id) ?? here?.title ?? earlier?.title ?? "",
      fingerprint: fingerprint && isContentFingerprint(fingerprint) ? fingerprint : null,
    };
  });

  const written = map.links.filter((link) => claimIds.includes(link.claimId) && !map.removed.includes(link.key));
  // A title that is in the file more than once says it once.
  const allTitles = new Set([...(isFromPaper(map) ? [map.rootTitle] : []), ...sources.map(({ title }) => title), ...written.map(({ title }) => title)]);
  const { links, withheld } = linksForFile(
    written,
    claimText,
    // The paper the map starts from too: its title and claims can be all it says.
    sources.flatMap(({ id, title }) => {
      const text = papers.find((paper) => paper.id === id)?.text;
      return text ? [{ id, title, text }] : [];
    }),
    [
      ...[...allTitles].map((text) => ({ field: "title" as const, text })),
      ...[...claimText.values()].map((text) => ({ field: "claim" as const, text })),
      { field: "name", text: map.title ?? "" },
    ],
  );

  const contents = JSON.stringify(
    {
      format: MAP_FILE_FORMAT,
      formatVersion: MAP_FILE_VERSION,
      savedAt: now.toISOString(),
      map: {
        id: map.id,
        ...(map.title ? { title: map.title } : {}),
        ...(isFromPaper(map)
          ? { start: "paper", rootPaperId: map.rootPaperId, rootTitle: map.rootTitle, claims, claimIds }
          : { start: "claim", claimId: map.claimId, claimText: map.claimText }),
        links,
        reviews,
        removed,
        failures,
        builtAt: map.builtAt,
      },
      papers: sources,
    },
    null,
    2,
  );
  return { contents, withheld };
}

const damaged = (what: string): DecodedMapFile => ({
  ok: false,
  kind: "damaged",
  reason: `This map file is damaged or incomplete: ${what}.`,
});

/** Reads the contents of a map file. Pure: the result is not saved anywhere. */
export function decodeMapFile(
  raw: string,
  migrations: MapFileMigrations = MAP_FILE_MIGRATIONS,
  targetVersion: number = MAP_FILE_VERSION,
): DecodedMapFile {
  let file: unknown;
  try {
    file = JSON.parse(raw);
  } catch {
    return { ok: false, kind: "not-a-map", reason: "This file is not a ClaimAtlas Lite map file." };
  }
  if (!isRecord(file) || file.format !== MAP_FILE_FORMAT) {
    return { ok: false, kind: "not-a-map", reason: "This file is not a ClaimAtlas Lite map file." };
  }
  const version = file.formatVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) return damaged("it has no valid version");
  if (version > targetVersion) {
    return {
      ok: false,
      kind: "incompatible",
      reason: `This map file was saved by a newer version of ClaimAtlas Lite (format ${version}; this page reads up to ${targetVersion}). Reload the page to get the latest version, then open the file again.`,
    };
  }
  let current: RawFile = file;
  for (let v = version; v < targetVersion; v++) {
    const migrate = migrations[v];
    if (!migrate) {
      return {
        ok: false,
        kind: "incompatible",
        reason: `This map file uses the old format ${version}, which this version of ClaimAtlas Lite can no longer open.`,
      };
    }
    try {
      current = migrate(current);
    } catch {
      return damaged(`it could not be brought up to date from format ${v}`);
    }
  }

  const map = readMap(current);
  return typeof map === "string" ? damaged(map) : { ok: true, map, fromVersion: version };
}

/** The map in a file of the current version, or what is wrong with it. */
function readMap(file: RawFile): SavedMap | string {
  const { map, papers } = file;
  if (!isRecord(map)) return "it holds no map";
  if (map.title !== undefined && (typeof map.title !== "string" || map.title.length > MAX_TITLE_CHARACTERS)) {
    return "the name of the map is not valid";
  }
  if (typeof map.builtAt !== "string" || Number.isNaN(Date.parse(map.builtAt))) return "the date of the map is not valid";

  const sources: MapSource[] = [];
  if (!Array.isArray(papers)) return "the list of papers is missing";
  for (const paper of papers) {
    if (!isRecord(paper) || typeof paper.id !== "string" || !paper.id || typeof paper.title !== "string") return "a paper is not valid";
    if (paper.fingerprint !== null && !(typeof paper.fingerprint === "string" && isContentFingerprint(paper.fingerprint))) {
      return "a paper is not valid";
    }
    if (sources.some((source) => source.id === paper.id)) return "a paper is listed twice";
    sources.push({ id: paper.id, title: paper.title, fingerprint: paper.fingerprint });
  }
  const paperIds = new Set(sources.map((source) => source.id));

  let claims: Claim[];
  let claimIds: string[];
  if (map.start === "paper") {
    if (typeof map.rootPaperId !== "string" || typeof map.rootTitle !== "string" || !paperIds.has(map.rootPaperId)) {
      return "the paper the map starts from is missing";
    }
    if (!Array.isArray(map.claims) || !Array.isArray(map.claimIds)) return "the claims are missing";
    claims = [];
    for (const claim of map.claims) {
      if (!isRecord(claim) || typeof claim.id !== "string" || !claim.id || claim.id.includes("|") || typeof claim.text !== "string") return "a claim is not valid";
      if (claims.some(({ id }) => id === claim.id)) return "a claim is listed twice";
      claims.push({ id: claim.id, text: claim.text });
    }
    claimIds = [];
    for (const id of map.claimIds) {
      if (typeof id !== "string" || !claims.some((claim) => claim.id === id) || claimIds.includes(id)) return "a selected claim is not valid";
      claimIds.push(id);
    }
  } else if (map.start === "claim") {
    if (typeof map.claimText !== "string" || !map.claimText.trim() || map.claimText.trim().length > MAX_CLAIM_CHARACTERS) {
      return "the claim the map starts from is not valid";
    }
    const claim = claimOf(map.claimText);
    // The claim's id comes from its text, and the page finds the map by it.
    if (map.claimId !== claim.id) return "the claim the map starts from does not match its text";
    claims = [claim];
    claimIds = [claim.id];
  } else {
    return "it does not say what the map starts from";
  }
  const isKnown = (claimId: unknown, paperId: unknown): boolean =>
    claims.some((claim) => claim.id === claimId) && typeof paperId === "string" && paperIds.has(paperId) && paperId !== map.rootPaperId;
  const isKnownKey = (key: unknown): key is string => {
    const ids = typeof key === "string" ? splitKey(key) : null;
    return !!ids && isKnown(ids.claimId, ids.paperId);
  };

  if (!Array.isArray(map.links)) return "the links are missing";
  const links: MapLink[] = [];
  for (const link of map.links) {
    if (!isRecord(link) || !isKnown(link.claimId, link.paperId) || !claimIds.includes(link.claimId as string)) {
      return "a link names a claim or a paper that is not in the file";
    }
    const base = {
      key: reviewKey(link.claimId as string, link.paperId as string),
      claimId: link.claimId,
      paperId: link.paperId,
      title: link.title,
      fromFile: true,
    };
    if (links.some(({ key }) => key === base.key)) return "a link is listed twice";
    if (link.kind !== "judged") {
      // The kind and the texts are checked with the whole map below.
      links.push({ kind: link.kind, ...base, passage: link.passage } as MapLink);
      continue;
    }
    // Only the place of a withheld quote is read; anything else there means nothing.
    const place = isRecord(link.withheld) && isRecord(link.withheld.quote) ? link.withheld.quote : null;
    const judged = {
      kind: "judged", ...base, relation: link.relation, quote: link.quote, reason: link.reason,
      ...(place ? { withheld: { quote: { start: place.start, length: place.length, hash: place.hash } } } : {}),
    };
    if (!isMapLink(judged) || judged.kind !== "judged") return "a link, a quote or a review choice is not valid";
    if (judged.withheld ? judged.quote : !judged.quote.trim()) return "a judged link has no quote";
    links.push(judged);
  }
  if (!isRecord(map.reviews) || !Object.keys(map.reviews).every(isKnownKey)) return "the review choices are not valid";
  if (!Array.isArray(map.removed) || !map.removed.every(isKnownKey)) return "the removed links are not valid";
  if (!Array.isArray(map.failures) || !map.failures.every((failure) => isRecord(failure) && isKnown(failure.claimId, failure.paperId))) {
    return "the notes on hidden links are not valid";
  }
  const removed = map.removed;
  if (links.some((link) => removed.includes(link.key))) return "a removed link is still listed";

  const common = {
    id: typeof map.id === "string" && map.id ? map.id : NEW_MAP_ID(),
    ...(typeof map.title === "string" && map.title.trim() ? { title: map.title.trim() } : {}),
    sources,
    links,
    reviews: Object.fromEntries(Object.entries(map.reviews)),
    removed: [...new Set(removed)],
    failures: (map.failures as MapFailure[]).slice(-MAX_FAILURES)
      .map(({ claimId, paperId, reason }) => ({ key: reviewKey(claimId, paperId), claimId, paperId, reason })),
    builtAt: map.builtAt,
  };
  const opened: unknown = map.start === "paper"
    ? { ...common, schemaVersion: MAP_SCHEMA_VERSION, rootPaperId: map.rootPaperId, rootTitle: map.rootTitle, claims, claimIds }
    : { ...common, schemaVersion: CLAIM_MAP_SCHEMA_VERSION, claimId: claimIds[0], claimText: map.claimText };
  if (isPaperMap(opened) || isClaimMap(opened)) return opened;
  return "a link, a quote or a review choice is not valid";
}

/** A file name made from the map's name, safe on every system. */
export function fileNameFor(map: SavedMap, extension: string): string {
  const name = mapTitle(map).normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return `${name || "map"}${extension}`;
}
