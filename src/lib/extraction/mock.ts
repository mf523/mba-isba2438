import type { ExtractionPaperInput, ExtractionProvider } from "./types";
import type { ExtractionResult } from "./schema";

const MIN_CLAIM_LENGTH = 40;
const MAX_CLAIMS = 3;

function splitSentences(text: string): string[] {
  return text
    .replace(/([.!?])(?=[A-Z][a-z])/g, "$1 ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export class MockProvider implements ExtractionProvider {
  readonly name = "mock";

  async extract(paper: ExtractionPaperInput): Promise<ExtractionResult> {
    const claims = splitSentences(paper.fullText)
      .filter((s) => s.length >= MIN_CLAIM_LENGTH && s.endsWith("."))
      .slice(0, MAX_CLAIMS)
      .map((text) => ({
        text,
        supportingQuotes: [text],
        strengthScore: null,
      }));

    return { claims, relations: [], method: "SENTENCE" };
  }
}
