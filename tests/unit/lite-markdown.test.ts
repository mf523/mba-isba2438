import { beforeEach, describe, expect, it, vi } from "vitest";
import { evidenceForDisplay } from "../../src/lib/evidence";
import { assessEvidenceLinks } from "../../src/lib/evidence-assessment";
import type { ClaimMap } from "../../lite/lib/map/claim-map";
import { findRelated } from "../../lite/lib/model/discovery";
import { matchingSentence } from "../../lite/lib/map/excerpt";
import type { MapLink, PaperMap } from "../../lite/lib/map/map";
import { mapMarkdown } from "../../lite/lib/map/markdown";

/**
 * Markdown parity (lite PRD L-8): Lite's export is compared with the text the
 * full edition's own export route returns for the same map.
 */
const mocks = vi.hoisted(() => ({ mapWithEvidence: vi.fn() }));
vi.mock("@/lib/maps", () => ({ mapWithEvidence: mocks.mapWithEvidence }));
vi.mock("@/lib/identity", () => ({ requireUser: async () => ({ id: "user" }) }));

const { GET } = await import("../../src/app/api/v1/maps/[id]/export/route");

const link = (claimId: string, paperId: string, rest: object) =>
  ({ key: `${claimId}|${paperId}`, claimId, paperId, title: `Paper ${paperId}`, ...rest }) as MapLink;

const links: MapLink[] = [
  link("c1", "p1", { kind: "judged", relation: "Supports", quote: "It holds in every sample.", reason: "Direct evidence." }),
  link("c1", "p2", { kind: "judged", relation: "Contradicts", quote: "It failed twice.", reason: "Opposite result." }),
  link("c1", "p3", { kind: "judged", relation: "Extends", quote: "We build on it.", reason: "Later work." }),
  link("c2", "p1", { kind: "judged", relation: "Background", quote: "The field began in 1970.", reason: "Context." }),
  // From a map file, so the passage is short already and is exported as it is.
  link("c2", "p2", { kind: "related", passage: "A matching passage.", fromFile: true }),
];
const reviews = { "c1|p1": "agree", "c1|p2": "disagree" } as const;
const claims = [{ id: "c1", text: "The first claim." }, { id: "c2", text: "The second claim." }, { id: "c3", text: "A claim without evidence." }];

/** The same map as the full edition reads it from its database. */
function fullEditionMap(title: string, claimIds: string[], rootClaim: { id: string; text: string } | null) {
  return {
    title,
    rootClaim,
    mapClaims: claimIds.map((id) => ({
      claim: {
        text: claims.find((claim) => claim.id === id)!.text,
        strengthScore: null,
        edges: links.filter((l) => l.claimId === id).map((l) => evidenceForDisplay({
          relation: l.kind === "judged" ? l.relation.toUpperCase() : "RELATED",
          judgedByModel: l.kind === "judged",
          verifyState: { agree: "VERIFIED", disagree: "REJECTED", none: "UNREVIEWED" }[(reviews as Record<string, "agree" | "disagree">)[l.key] ?? "none"],
          quote: l.kind === "judged" ? l.quote : l.passage,
          gateExplanation: l.kind === "judged" ? l.reason : null,
          evidencePaper: { title: l.title, arxivId: null },
        })),
      },
    })),
  };
}

async function fullEditionExport(map: unknown) {
  mocks.mapWithEvidence.mockResolvedValue(map);
  const response = await GET(new Request("http://localhost/api/v1/maps/m/export"), { params: Promise.resolve({ id: "m" }) });
  expect(response.status).toBe(200);
  // Lite's label for a keyword match (lite PRD L-2) is the one difference.
  return (await response.text()).replaceAll("**RELATED**", "**Related, not judged**");
}

const paperMap: PaperMap = {
  schemaVersion: 1, id: "m", title: "My map", rootPaperId: "root", rootTitle: "Root paper",
  claims, claimIds: ["c1", "c2", "c3"], links, reviews, removed: [], failures: [], builtAt: "2026-12-23T00:00:00.000Z",
};

describe("Markdown export", () => {
  beforeEach(() => mocks.mapWithEvidence.mockReset());

  it("is the full edition's text for a map built from a paper", async () => {
    const text = mapMarkdown(paperMap, []);
    expect(text).toBe(await fullEditionExport(fullEditionMap("My map", ["c1", "c2", "c3"], null)));
    expect(text).toContain("- **SUPPORTS** — [VERIFIED] Paper p1\n  > It holds in every sample.\n  Direct evidence.");
    expect(text).toContain("### A claim without evidence.\n\n_No evidence linked yet._");
  });

  it("is the full edition's text for a map built from the user's own claim", async () => {
    const map: ClaimMap = {
      schemaVersion: 1, id: "m", claimId: "c1", claimText: claims[0].text,
      links: links.filter((l) => l.claimId === "c1"), reviews, removed: [], failures: [], builtAt: "2026-12-23T00:00:00.000Z",
    };
    expect(mapMarkdown(map, [])).toBe(await fullEditionExport(fullEditionMap(claims[0].text, ["c1"], claims[0])));
  });

  it("keeps a quote with line breaks inside the quote, and headings on one line", () => {
    const text = mapMarkdown({
      ...paperMap,
      title: "Two\nlines",
      claimIds: ["c1"],
      links: [link("c1", "p1", { kind: "judged", relation: "Supports", quote: "First line\n# not a heading", reason: "Why." })],
    }, []);
    expect(text).toContain("# Two lines\n");
    expect(text).toContain("  > First line\n  > # not a heading\n  Why.");
  });

  it("carries a short part of a keyword match when no sentence of the paper matches, not the passage kept in the browser", () => {
    const passage = "word ".repeat(480);
    const text = mapMarkdown({ ...paperMap, links: [link("c1", "p1", { kind: "related", passage })] }, []);
    expect(text.length).toBeLessThan(1_000);
    expect(text).toContain("**Related, not judged** — [VERIFIED]");
  });
});

/** What the full edition's own code quotes when its model is not available. */
async function fullEditionQuote(claim: string, fullText: string) {
  const unavailable = { judgeEvidence: async () => { throw new Error("No model."); } };
  const [assessment] = await assessEvidenceLinks([{ id: "x", claim, paper: { id: "p", title: "A paper", fullText } }] as never, unavailable);
  return assessment.quote;
}

describe("keyword matches in the Markdown export", () => {
  const claim = { id: "c1", text: "Restored marshes keep their carbon." };
  const texts = {
    p1: "Methods are described first. Restored marshes store carbon over many years after rewetting. Carbon is measured by combustion.",
    p2: `Nothing here. ${"A very long sentence about carbon ".repeat(40)}ends at last. More follows.`,
    // Longer than a passage, and the best passage is not where the first match is.
    p3: `An early mention of marshes. ${"Unrelated words fill the page. ".repeat(120)}Restored marshes keep their carbon here.`,
  };
  const papers = Object.entries(texts).map(([id, text]) => ({ id, title: `Paper ${id}`, text }));
  const linksFor = (from: typeof papers, text = claim.text) => findRelated(text, from).map((found) => link("c1", found.paperId, { kind: "related", title: found.title, passage: found.passage }));
  const native = linksFor(papers);
  const map: PaperMap = { ...paperMap, claims: [claim], claimIds: ["c1"], links: native, reviews: {} };

  async function fullEditionText(claimText: string, found: MapLink[], from: typeof papers) {
    const edges = await Promise.all(found.map(async (l) => evidenceForDisplay({
      relation: "RELATED", judgedByModel: false, verifyState: "UNREVIEWED", gateExplanation: null,
      quote: await fullEditionQuote(claimText, from.find(({ id }) => id === l.paperId)!.text),
      evidencePaper: { title: l.title, arxivId: null },
    })));
    return fullEditionExport({ title: "My map", rootClaim: null, mapClaims: [{ claim: { text: claimText, strengthScore: null, edges } }] });
  }

  it("are the full edition's text for a map found by keyword in this browser", async () => {
    expect(native).toHaveLength(3);
    const text = mapMarkdown(map, papers);
    expect(text).toBe(await fullEditionText(claim.text, native, papers));
    expect(text).toContain("  > Restored marshes store carbon over many years after rewetting.\n");
    expect(text).toContain("  > An early mention of marshes.\n");
  });

  it("have an empty quote, as in the full edition, when no sentence of the paper matches", async () => {
    // Lite finds the paper by its title or by a short word, which the full edition does not quote for.
    const soil = { id: "c1", text: "Carbon storage depends on soil flux." };
    const from = [
      { id: "p1", title: "Carbon storage", text: "Soil flux rises after rain." },
      { id: "p2", title: "Carbon storage in peat", text: "Nothing that matches." },
    ];
    const found = linksFor(from, soil.text);
    expect(found).toHaveLength(2);
    const text = mapMarkdown({ ...map, claims: [soil], links: found }, from);
    expect(text).toBe(await fullEditionText(soil.text, found, from));
    expect(text).toContain("Carbon storage\n  > \n  Related paper only.");
    expect(text).not.toContain("Soil flux rises");
    // The same goes for a link from a map file, once its paper is here.
    const opened = found.map((l) => ({ ...l, passage: "…flux rises…", fromFile: true }) as MapLink);
    expect(mapMarkdown({ ...map, claims: [soil], links: opened }, from)).toBe(text);
  });

  it("follow the full edition's rule for every kind of claim", async () => {
    const text = "It is what it is. They could cannot. Between BOTH cores, pH-dependent uptake doubled! Is N2O2-binding seen? Trailing words without a stop";
    for (const claimText of ["Between both which would", "Uptake of N2O2", "BINDING", "trailing", "pH", "Études über Moore", "dependent, doubled", ""]) {
      expect(matchingSentence(claimText, text), claimText).toBe(await fullEditionQuote(claimText, text));
    }
  });

  it("are the file's excerpt while the paper is absent, and the paper's sentence once it is here", () => {
    const opened: PaperMap = { ...map, links: [link("c1", "p1", { kind: "related", passage: "…marshes store carbon over…", fromFile: true })] };
    expect(mapMarkdown(opened, [])).toContain("  > …marshes store carbon over…\n");
    expect(mapMarkdown(opened, papers)).toContain("  > Restored marshes store carbon over many years after rewetting.\n");
  });

  it("say that a text was withheld from the map file, instead of an empty quote", () => {
    const withheld = { quote: { start: 0, length: 5, hash: "0".repeat(64) } };
    const text = mapMarkdown({ ...map, links: [
      link("c1", "p1", { kind: "judged", relation: "Supports", quote: "", reason: "Why.", withheld, fromFile: true }),
      link("c1", "p2", { kind: "judged", relation: "Supports", quote: "A quote.", reason: "", withheld: { reason: true }, fromFile: true }),
      link("c1", "p3", { kind: "related", passage: "", fromFile: true }),
    ] }, []);
    expect(text).toMatch(/Paper p1\n {2}_Exact quote withheld from the map file: .*original PDF\._\n {2}Why\.\n/);
    expect(text).toMatch(/Paper p2\n {2}> A quote\.\n {2}_The model's reason was withheld from the map file/);
    expect(text).toMatch(/Paper p3\n {2}_Matching text withheld from the map file: .*_\n {2}Related paper only/);
  });
});
