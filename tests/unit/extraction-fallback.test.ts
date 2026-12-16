import { describe, expect, it } from "vitest";
import { MockProvider, candidateSentences } from "../../src/lib/extraction/mock";

describe("no-model claim fallback", () => {
  const abstract =
    "We introduce an attention variant that reads text in both directions and improves long-document reasoning by 12 percent. " +
    "The gains hold across four benchmarks without any extra parameters. " +
    "Ablations show the improvement comes from wider context windows.";
  const frontMatter = [
    "Bidirectional Attention for Transformer Language Models",
    "Jane Doe, John Smith",
    "arXiv:2401.00001v1 [cs.CL] 2 Jan 2026",
    "© 2026 IEEE. All rights reserved.",
    "Abstract",
  ].join("\n");
  const paper = {
    id: "paper",
    arxivId: null,
    title: "Bidirectional Attention for Transformer Language Models",
    fullText: `${frontMatter}\n${abstract}`,
  };

  it("starts from the abstract, skipping title, authors and notices", async () => {
    const result = await new MockProvider().extract(paper);
    expect(result.method).toBe("SENTENCE");
    expect(result.claims.length).toBeGreaterThan(0);
    for (const claim of result.claims) {
      expect(claim.text).not.toContain("Jane Doe");
      expect(claim.text).not.toContain("arXiv");
      expect(claim.text).not.toContain("rights reserved");
      expect(claim.supportingQuotes).toEqual([claim.text]);
      expect(claim.strengthScore).toBeNull();
    }
  });

  it("still skips front matter and notices when no abstract heading exists", async () => {
    const prose = [
      "The model reads every document twice and answers 18 percent more questions correctly on the long-context benchmark. " +
        "Human raters preferred its answers in a blind side-by-side comparison.",
    ].join("\n");
    const text = [
      "A Short Study of Attention",
      "Jane Doe",
      "arXiv:2401.00001v1",
      "© 2026 ACM.",
      prose,
    ].join("\n");
    const result = await new MockProvider().extract({ ...paper, fullText: text });
    expect(result.claims.length).toBeGreaterThan(0);
    for (const claim of result.claims) {
      expect(claim.text).not.toContain("A Short Study");
      expect(claim.text).not.toContain("Jane Doe");
      expect(claim.text).not.toContain("arXiv");
      expect(claim.text).not.toContain("ACM");
    }
  });

  it("returns no candidates from notice-only text", async () => {
    const result = await new MockProvider().extract({
      ...paper,
      fullText: "© 2026 IEEE. All rights reserved.\narXiv:2401.00001v1",
    });
    expect(result.claims).toEqual([]);
  });

  it("keeps notice-like words inside long prose sentences", () => {
    const sentences = candidateSentences(
      "The survey organises the literature and points to the references section for the full bibliography. ".repeat(2),
    );
    expect(sentences.length).toBeGreaterThan(0);
    expect(sentences[0]).toContain("references");
  });
});
