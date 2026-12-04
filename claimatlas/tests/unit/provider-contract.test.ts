import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ExtractionResultSchema } from "../../src/lib/extraction/schema";
import { MockProvider } from "../../src/lib/extraction/mock";
import { hostedOllamaConfigFromEnv, HostedOllamaProvider } from "../../src/lib/extraction/hosted";
import type { ExtractionPaperInput, ExtractionProvider } from "../../src/lib/extraction/types";

interface ManifestPaper {
  arxivId: string;
  title: string;
  abstract: string;
}

const manifest = JSON.parse(
  readFileSync(join(__dirname, "../../prisma/corpus/manifest.json"), "utf8"),
) as { papers: ManifestPaper[] };

const FIXTURE_IDS = ["1706.03762", "1810.04805", "2005.11401"];

const fixtures: ExtractionPaperInput[] = FIXTURE_IDS.map((id) => {
  const paper = manifest.papers.find((p) => p.arxivId === id);
  if (!paper) throw new Error(`fixture ${id} missing from corpus manifest`);
  return { arxivId: paper.arxivId, title: paper.title, fullText: paper.abstract };
});

const hostedConfig = hostedOllamaConfigFromEnv();

describe("provider contract (TDD s11 parity gate)", () => {
  it("corpus manifest yields the required fixture papers", () => {
    expect(manifest.papers.length).toBeGreaterThanOrEqual(20);
    expect(fixtures).toHaveLength(3);
    for (const fixture of fixtures) {
      expect(fixture.fullText.length).toBeGreaterThan(100);
    }
  });

  it("MockProvider produces Zod-valid deterministic output for every fixture", async () => {
    const provider = new MockProvider();
    for (const fixture of fixtures) {
      const first = await provider.extract(fixture);
      const second = await provider.extract(fixture);
      expect(ExtractionResultSchema.safeParse(first).success).toBe(true);
      expect(second).toEqual(first);
    }
  });

  it("MockProvider output satisfies the shared shape both providers must return", async () => {
    const result = await new MockProvider().extract(fixtures[0]);
    expect(Array.isArray(result.claims)).toBe(true);
    expect(Array.isArray(result.relations)).toBe(true);
    for (const claim of result.claims) {
      expect(claim.text.length).toBeGreaterThan(0);
      expect(claim.supportingQuotes.length).toBeGreaterThan(0);
    }
  });

  (hostedConfig ? it : it.skip)("HostedOllamaProvider produces Zod-valid output for the same fixtures", async () => {
    const provider = new HostedOllamaProvider(hostedConfig!);
    for (const fixture of fixtures) {
      const result = await provider.extract(fixture);
      expect(ExtractionResultSchema.safeParse(result).success).toBe(true);
    }
  });

  it("every provider implementation conforms to the ExtractionProvider interface", () => {
    const providers: ExtractionProvider[] = [new MockProvider()];
    if (hostedConfig) providers.push(new HostedOllamaProvider(hostedConfig));
    for (const provider of providers) {
      expect(typeof provider.name).toBe("string");
      expect(typeof provider.extract).toBe("function");
    }
  });
});
