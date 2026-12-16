import { describe, expect, it } from "vitest";
import { assessEvidenceLinks, evidenceCandidates, KEYWORD_NOTICE } from "../../src/lib/evidence-assessment";
import type { EvidencePair } from "../../src/lib/extraction/ollama";

const paper = (id: string, title: string, text: string) => ({
  id,
  arxivId: null,
  title,
  textNormalized: text,
  fullText: text,
});

const unreachable = {
  judgeEvidence: async () => {
    throw new Error("ollama is down");
  },
};

describe("evidence assessment", () => {
  it("labels keyword matches RELATED (never SUPPORTS) when no model is reachable", async () => {
    const pairs: EvidencePair[] = [
      {
        id: "pair-1",
        claim: "Transformers process sequences with attention mechanisms instead of recurrence.",
        paper: paper("p1", "Some paper", "The model uses attention for sequence processing. Nothing else matches."),
      },
    ];
    const results = await assessEvidenceLinks(pairs, unreachable);
    expect(results).toHaveLength(1);
    expect(results[0].relation).toBe("RELATED");
    expect(results[0].judgedByModel).toBe(false);
    expect(results[0].explanation).toBe(KEYWORD_NOTICE);
  });

  it("keeps the pair id and a quoted sentence from the paper", async () => {
    const pairs: EvidencePair[] = [
      {
        id: "pair-42",
        claim: "Attention removes the need for recurrence.",
        paper: paper("p9", "Another paper", "Recurrence was removed entirely. Unrelated closing sentence."),
      },
    ];
    const [result] = await assessEvidenceLinks(pairs, unreachable);
    expect(result.id).toBe("pair-42");
    expect(result.quote.toLowerCase()).toContain("recurrence was removed");
  });

  it("ranks candidate papers by overlapping significant words and skips self-pairs", () => {
    const source = { id: "same", arxivId: "1706.03762", title: "Attention paper" };
    const papers = [
      paper("same", "Attention paper", "identical paper id"),
      paper("relevant", "Transformers and attention explained", "attention attention transformers"),
      paper("irrelevant", "Tide tables", "shallow water predictions"),
    ];
    const candidates = evidenceCandidates(
      { text: "Attention lets transformers process sequences without recurrence.", paper: source },
      papers,
    );
    expect(candidates.map((candidate) => candidate.id)).toContain("relevant");
    expect(candidates.map((candidate) => candidate.id)).not.toContain("same");
  });
});
