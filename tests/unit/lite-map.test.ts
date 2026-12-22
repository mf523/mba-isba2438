import { describe, expect, it, vi } from "vitest";
import { extractClaims } from "../../lite/lib/collection/claims";
import type { SearchPaper } from "../../lite/lib/model/discovery";
import type { Relation } from "../../lite/lib/model/judgment";
import {
  buildClaimEvidence,
  isPaperMap,
  MAX_LINKS_PER_CLAIM,
  recheckMap,
  reviewKey,
  type MapKeywordLink,
  type MapLink,
  type PaperMap,
} from "../../lite/lib/map/map";

const quote = "Coastal wetlands retain carbon in their soils.";
const claimText = "Wetlands retain carbon for decades.";
const source: SearchPaper = { id: "src", title: "Carbon report", text: `Coastal soils hold nitrogen. ${quote}` };
const other: SearchPaper = { id: "other", title: "Field report", text: "The wetlands are managed by the county." };

function mapWith(overrides: Partial<PaperMap> = {}): PaperMap {
  return {
    schemaVersion: 1,
    id: "map-1",
    rootPaperId: "root",
    rootTitle: "Root paper",
    claims: [{ id: "claim-1", text: claimText }],
    claimIds: ["claim-1"],
    links: [],
    reviews: {},
    removed: [],
    failures: [],
    builtAt: "2026-12-22T10:00:00.000Z",
    ...overrides,
  };
}

function judged(quoteText: string, relation: Relation = "Supports") {
  // A judge always "finds" the quote in the passage it was given (as the model contract requires),
  // but only textOf sees the stored text, so mismatches are decided there.
  return {
    judge: vi.fn(async (claim: string, passage: string) => {
      expect(passage).toContain(quoteText);
      return { kind: "judged" as const, relation, quote: quoteText, reason: "The study reports retention." };
    }),
  };
}

const stored = (textById: Record<string, string | null>) => async (paperId: string) => textById[paperId] ?? null;
const signal = () => new AbortController().signal;

function keywordLinks(links: readonly MapLink[]): MapKeywordLink[] {
  return links.filter((link): link is MapKeywordLink => link.kind === "related");
}

describe("claim evidence", () => {
  it("never uses the root paper as evidence, even when it matches the claim best", async () => {
    const root: SearchPaper = { id: "root", title: "Root paper", text: `${claimText} ${quote} Wetlands.` };
    const map = mapWith();
    const rechecked = await recheckMap(map, {
      papers: [root, other],
      textOf: stored({ root: root.text, other: other.text }),
      judge: null,
      signal: signal(),
      now: () => new Date("2026-12-22T11:00:00.000Z"),
    });
    expect(rechecked.links.some((link) => link.paperId === "root")).toBe(false);
    expect(rechecked.links.map(({ paperId }) => paperId)).toEqual(["other"]);
  });

  it("shows a judged link only when the quote is word for word in the stored source text", async () => {
    const { judge } = judged(quote);
    const full = mapWith();
    const rechecked = await recheckMap(full, {
      papers: [source],
      // The stored text on disk holds the quote, so the link survives.
      textOf: stored({ src: source.text }),
      judge,
      signal: signal(),
      now: () => new Date(),
    });
    expect(rechecked.links).toEqual([
      {
        kind: "judged",
        key: reviewKey("claim-1", "src"),
        claimId: "claim-1",
        paperId: "src",
        title: "Carbon report",
        relation: "Supports",
        quote,
        reason: "The study reports retention.",
      },
    ]);

    // The model repeated the same quote, but the stored text for this paper differs: the link is
    // suppressed and a diagnosable failure is recorded without exposing the unsupported judgment.
    const { judge: badJudge } = judged(quote);
    const mismatched = await recheckMap(mapWith(), {
      papers: [source],
      textOf: stored({ src: "A different text that never mentions the quote." }),
      judge: badJudge,
      signal: signal(),
      now: () => new Date(),
    });
    expect(mismatched.links).toEqual([]);
    expect(mismatched.failures).toEqual([{ key: reviewKey("claim-1", "src"), claimId: "claim-1", paperId: "src", reason: "quote-not-found" }]);
    expect(JSON.stringify(mismatched)).not.toContain("Supports");

    // No stored text at all is another diagnosable failure.
    const { judge: missingJudge } = judged(quote);
    const missing = await recheckMap(mapWith(), {
      papers: [source],
      textOf: stored({}),
      judge: missingJudge,
      signal: signal(),
      now: () => new Date(),
    });
    expect(missing.links).toEqual([]);
    expect(missing.failures).toEqual([{ key: reviewKey("claim-1", "src"), claimId: "claim-1", paperId: "src", reason: "source-missing" }]);
  });

  it("keeps keyword results Related, not judged, when no model is available", async () => {
    const rechecked = await recheckMap(mapWith(), {
      papers: [source, other],
      textOf: stored({ src: source.text, other: other.text }),
      judge: null,
      signal: signal(),
      now: () => new Date(),
    });
    expect(rechecked.links.map(({ kind }) => kind)).toEqual(["related", "related"]);
    expect(keywordLinks(rechecked.links)[0].passage).toBeTruthy();
  });

  it("persists review choices and removals across a re-check", async () => {
    const first = await recheckMap(
      mapWith({ reviews: { [reviewKey("claim-1", "src")]: "agree" }, removed: [reviewKey("claim-1", "other")] }),
      { papers: [source, other], textOf: stored({ src: source.text, other: other.text }), judge: null, signal: signal(), now: () => new Date() },
    );
    // The removed link is not added back; the agree choice is untouched.
    expect(first.links.map(({ paperId }) => paperId)).toEqual(["src"]);
    expect(first.reviews[reviewKey("claim-1", "src")]).toBe("agree");
    expect(first.removed).toEqual([reviewKey("claim-1", "other")]);
    expect(JSON.stringify(first.links)).not.toContain('"paperId":"other"');
  });

  it("re-checks the current collection, so newly added papers can add evidence", async () => {
    const before = await recheckMap(mapWith(), {
      papers: [other],
      textOf: stored({ other: other.text }),
      judge: null,
      signal: signal(),
      now: () => new Date(),
    });
    expect(before.links.map(({ paperId }) => paperId)).toEqual(["other"]);

    const added: SearchPaper = { id: "new", title: "New soil survey", text: "Wetlands retain carbon in restored marshes." };
    const after = await recheckMap(before, {
      papers: [other, added],
      textOf: stored({ other: other.text, new: added.text }),
      judge: null,
      signal: signal(),
      now: () => new Date("2026-12-22T12:00:00.000Z"),
    });
    // The newly added paper now contributes evidence (ranked first by keyword score).
    expect(after.links.map(({ paperId }) => paperId)).toEqual(["new", "other"]);
    expect(after.builtAt).toBe("2026-12-22T12:00:00.000Z");
  });

  it("an earlier judged link survives a keyword-only re-check only while its quote still verifies", async () => {
    const oldJudged: MapLink = {
      kind: "judged",
      key: reviewKey("claim-1", "src"),
      claimId: "claim-1",
      paperId: "src",
      title: "Carbon report",
      relation: "Contradicts",
      quote,
      reason: "Earlier verified judgment.",
    };
    const kept = await buildClaimEvidence({ id: "claim-1", text: claimText }, [], null, stored({ src: source.text }), signal(), [oldJudged]);
    expect(kept.links).toEqual([oldJudged]);

    const suppressed = await buildClaimEvidence(
      { id: "claim-1", text: claimText },
      [/* this time the keyword baseline finds nothing */],
      null,
      stored({ src: "The stored text was replaced; the quote is absent." }),
      signal(),
      [oldJudged],
    );
    expect(suppressed.links).toEqual([]);
    expect(suppressed.failures).toEqual([
      { key: reviewKey("claim-1", "src"), claimId: "claim-1", paperId: "src", reason: "quote-not-found" },
    ]);
  });

  it("bounds the links kept per claim", async () => {
    const papers: SearchPaper[] = Array.from({ length: 30 }, (_, index) => ({
      id: `p${index}`,
      title: `Paper ${index}`,
      text: `Wetlands retain carbon across ${index} sites for decades.`,
    }));
    const rechecked = await recheckMap(mapWith({ claimIds: ["claim-1"] }), {
      papers,
      textOf: stored(Object.fromEntries(papers.map((paper) => [paper.id, paper.text]))),
      judge: null,
      signal: signal(),
      now: () => new Date(),
    });
    expect(rechecked.links.length).toBeLessThanOrEqual(MAX_LINKS_PER_CLAIM);
  });
});

describe("saved map validation", () => {
  it("accepts a well-formed saved map and drops damaged shapes", () => {
    const map = mapWith({
      links: [
        {
          kind: "judged",
          key: reviewKey("claim-1", "src"),
          claimId: "claim-1",
          paperId: "src",
          title: "Carbon report",
          relation: "Supports",
          quote,
          reason: "Reason.",
        },
      ],
      reviews: { [reviewKey("claim-1", "src")]: "disagree" },
    });
    expect(isPaperMap(structuredClone(map))).toBe(true);
    expect(isPaperMap({ ...map, schemaVersion: 2 })).toBe(false);
    expect(isPaperMap({ ...map, links: [{ kind: "judged", relation: "Probably" }] })).toBe(false);
    expect(isPaperMap({ ...map, reviews: { "claim-1|src": "maybe" } })).toBe(false);
    expect(isPaperMap(null)).toBe(false);
    expect(isPaperMap("map")).toBe(false);
  });
});

describe("claims for the map panel", () => {
  it("matches the extracted claims the panel offers", () => {
    const claims = extractClaims(source.text);
    expect(claims.length).toBeGreaterThan(0);
    expect(claims.every((claim) => typeof claim.text === "string" && claim.id.length > 0)).toBe(true);
  });
});
