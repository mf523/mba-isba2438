/**
 * Map files (lite PRD L-8): one map, written to a file on the user's computer
 * and opened again in this browser or another one.
 *
 * What a file holds: the map's name, its claims, its links with their quotes
 * and reasons, the review choices, the removals, and for every paper its title
 * and the hash of its PDF's contents. What it never holds: a paper's text. A
 * keyword match, which has no quote, carries a short excerpt instead of the
 * passage kept in the browser. All that a file quotes from one paper is at most
 * half of its text (`textAllowance`): a quote is written word for word or not
 * at all, and the caller tells the user how many links were left out.
 *
 * The file is versioned. An older version is brought up to date one step at a
 * time (`MAP_FILE_MIGRATIONS`); a newer one, or a file that is not a sound map,
 * is refused with a reason. Decoding never touches storage, so a refused file
 * changes nothing. Only the fields listed here are read from a file.
 */
import { MAX_CLAIM_CHARACTERS } from "../claim-text";
import { isContentFingerprint, type Claim } from "../collection/records";
import { CLAIM_MAP_SCHEMA_VERSION, claimOf, isClaimMap } from "./claim-map";
import { isFromPaper, mapTitle, MAX_TITLE_CHARACTERS, neededPapers, splitKey, type SavedMap } from "./content";
import { excerptOf } from "./excerpt";
import {
  isPaperMap,
  MAP_SCHEMA_VERSION,
  MAX_FAILURES,
  NEW_MAP_ID,
  reviewKey,
  type MapFailure,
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
  /** Its extracted text. It is never written; it limits how much of it the quotes may add up to. */
  text?: string;
};

/** `leftOut`: judged links that are not in the file, because it would hold too much of their paper with their quotes. */
export type EncodedMapFile = { contents: string; leftOut: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const withoutSpaces = (text: string) => text.replace(/\s+/g, "");

/**
 * How much of one paper's text a file may still hold. Everything a file quotes
 * from the paper counts together, each part of the text once, so that several
 * quotes cannot add up to a short paper either.
 */
function textAllowance(text: string) {
  const whole = withoutSpaces(text);
  const taken = new Uint8Array(text.length);
  let left = Math.floor(text.trim().length / 2);
  return {
    left: () => left,
    /** Counts a part that is to be written. False, and nothing is counted, when it is too much. */
    take(part: string): boolean {
      const start = text.indexOf(part);
      // Not a part of the paper; it may still have all of it inside.
      if (start < 0) return !withoutSpaces(part).includes(whole);
      const end = start + part.length;
      const fresh = part.length - taken.subarray(start, end).reduce((sum, one) => sum + one, 0);
      if (fresh > left) return false;
      taken.fill(1, start, end);
      left -= fresh;
      return true;
    },
  };
}

/** An excerpt shorter than this says nothing, so none is written. */
const MIN_EXCERPT_CHARACTERS = 20;

/** The links as a file holds them, in the map's order, and how many judged links it cannot hold. */
function linksForFile(links: readonly MapLink[], claimText: ReadonlyMap<string, string>, papers: readonly FilePaper[]) {
  const allowances = new Map(papers.flatMap((paper) => (paper.text?.trim() ? [[paper.id, textAllowance(paper.text)] as const] : [])));
  const written = new Map<MapLink, object>();
  const base = ({ kind, claimId, paperId, title }: MapLink) => ({ kind, claimId, paperId, title });
  let leftOut = 0;
  // The quotes come first: an excerpt can be shortened, a quote cannot.
  for (const link of links) {
    if (link.kind !== "judged") continue;
    const allowance = allowances.get(link.paperId);
    if (allowance && !(allowance.take(link.reason) && allowance.take(link.quote))) leftOut++;
    else written.set(link, { ...base(link), relation: link.relation, quote: link.quote, reason: link.reason });
  }
  for (const link of links) {
    if (link.kind === "judged") continue;
    const allowance = allowances.get(link.paperId);
    const excerpt = (limit: number) => excerptOf(link, claimText.get(link.claimId) ?? "", limit);
    const fits = (part: string) => !allowance || allowance.take(part.replace(/^…|…$/g, ""));
    let passage = excerpt(MAX_EXCERPT_CHARACTERS);
    if (!fits(passage)) {
      const limit = Math.min(MAX_EXCERPT_CHARACTERS, allowance!.left());
      passage = limit < MIN_EXCERPT_CHARACTERS ? "" : excerpt(limit);
      if (passage && !fits(passage)) passage = "";
    }
    written.set(link, { ...base(link), passage });
  }
  return { links: links.flatMap((link) => written.get(link) ?? []), leftOut };
}

/** The contents of a map file. The caller checks the map's quotes first (`verifyMapLinks`), and gives the papers with their texts. */
export function encodeMapFile(map: SavedMap, papers: readonly FilePaper[], now: Date = new Date()): EncodedMapFile {
  const claims: Claim[] = isFromPaper(map) ? map.claims.map(({ id, text }) => ({ id, text })) : [{ id: map.claimId, text: map.claimText }];
  const claimText = new Map(claims.map((claim) => [claim.id, claim.text]));
  // A reference to a claim that this map does not hold (left by a tab with an
  // older reading of the paper) means nothing in another browser.
  const known = (key: string) => {
    const ids = splitKey(key);
    return !!ids && claimText.has(ids.claimId);
  };
  const claimIds = isFromPaper(map) ? map.claimIds.filter((id) => claimText.has(id)) : [map.claimId];
  const { links, leftOut } = linksForFile(
    map.links.filter((link) => claimIds.includes(link.claimId) && !map.removed.includes(link.key)),
    claimText,
    papers,
  );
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
  return { contents, leftOut };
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
    if (link.kind === "judged" && (typeof link.quote !== "string" || !link.quote.trim())) return "a judged link has no quote";
    // The kind, the relation and the texts are checked with the whole map below.
    links.push((link.kind === "judged"
      ? { kind: "judged", ...base, relation: link.relation, quote: link.quote, reason: link.reason }
      : { kind: link.kind, ...base, passage: link.passage }) as MapLink);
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
