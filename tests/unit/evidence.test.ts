import { describe, expect, it } from "vitest";
import { evidenceForDisplay, independentEvidence, isSamePaper } from "../../src/lib/evidence";

const source = { id: "upload", title: "Attention Is All You Need", arxivId: "1706.03762v2" };
const independent = { id: "bert", title: "BERT: Pre-training of Deep Bidirectional Transformers", arxivId: "1810.04805" };

describe("independent evidence", () => {
  it.each([
    { ...source, title: "Renamed paper" },
    { ...source, id: "corpus", arxivId: "1706.03762v1", title: "Other metadata" },
    { id: "corpus", title: "  ATTENTION-is all you need.pdf ", arxivId: null },
    { id: "download", title: "1706.03762v3.pdf", arxivId: null },
  ])("recognizes another copy of the source paper: $id / $title", (paper) => {
    expect(isSamePaper(source, paper)).toBe(true);
  });

  it("keeps different papers and evidence for claims without a source paper", () => {
    expect(isSamePaper(source, independent)).toBe(false);
    expect(isSamePaper(null, source)).toBe(false);
    expect(isSamePaper(
      { id: "a", title: "", arxivId: null },
      { id: "b", title: "", arxivId: null },
    )).toBe(false);
  });

  it("filters previously stored self-citations without changing valid edges", () => {
    const valid = { id: "valid", evidencePaper: independent, quote: "Evidence from another paper." };
    expect(independentEvidence(source, [
      { id: "self", evidencePaper: source, quote: "Source quote." },
      valid,
    ])).toEqual([valid]);
  });
});

it("does not display legacy keyword matches as supporting evidence", () => {
  const legacy = { id: "legacy", relation: "SUPPORTS", confidence: 0.9, judgedByModel: false, gateExplanation: null };
  expect(evidenceForDisplay(legacy)).toMatchObject({ relation: "RELATED", confidence: null });
  const assessed = { ...legacy, judgedByModel: true };
  expect(evidenceForDisplay(assessed)).toEqual(assessed);
});

it("hides seed implementation notes while keeping a useful related-paper explanation", () => {
  const seed = { judgedByModel: false, gateExplanation: "Seeded sample edge; hand-authored, not LLM-produced." };
  expect(evidenceForDisplay(seed)).toMatchObject({ relation: "RELATED", gateExplanation: "Related paper only. Support or contradiction has not been established." });
  expect(evidenceForDisplay({ ...seed, judgedByModel: true }).gateExplanation).toBeNull();
});
