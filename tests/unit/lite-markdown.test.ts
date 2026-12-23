import { beforeEach, describe, expect, it, vi } from "vitest";
import { evidenceForDisplay } from "../../src/lib/evidence";
import type { ClaimMap } from "../../lite/lib/map/claim-map";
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
    const text = mapMarkdown(paperMap);
    expect(text).toBe(await fullEditionExport(fullEditionMap("My map", ["c1", "c2", "c3"], null)));
    expect(text).toContain("- **SUPPORTS** — [VERIFIED] Paper p1\n  > It holds in every sample.\n  Direct evidence.");
    expect(text).toContain("### A claim without evidence.\n\n_No evidence linked yet._");
  });

  it("is the full edition's text for a map built from the user's own claim", async () => {
    const map: ClaimMap = {
      schemaVersion: 1, id: "m", claimId: "c1", claimText: claims[0].text,
      links: links.filter((l) => l.claimId === "c1"), reviews, removed: [], failures: [], builtAt: "2026-12-23T00:00:00.000Z",
    };
    expect(mapMarkdown(map)).toBe(await fullEditionExport(fullEditionMap(claims[0].text, ["c1"], claims[0])));
  });

  it("keeps a quote with line breaks inside the quote, and headings on one line", () => {
    const text = mapMarkdown({
      ...paperMap,
      title: "Two\nlines",
      claimIds: ["c1"],
      links: [link("c1", "p1", { kind: "judged", relation: "Supports", quote: "First line\n# not a heading", reason: "Why." })],
    });
    expect(text).toContain("# Two lines\n");
    expect(text).toContain("  > First line\n  > # not a heading\n  Why.");
  });

  it("carries a short part of a keyword match, not the passage kept in the browser", () => {
    const passage = "word ".repeat(480);
    const text = mapMarkdown({ ...paperMap, links: [link("c1", "p1", { kind: "related", passage })] });
    expect(text.length).toBeLessThan(1_000);
    expect(text).toContain("**Related, not judged** — [VERIFIED]");
  });
});
