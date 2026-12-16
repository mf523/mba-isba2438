import type { ExtractionPaperInput, ExtractionProvider } from "./types";
import type { ExtractionResult } from "./schema";

const MIN_CLAIM_LENGTH = 40;
const MAX_CLAIMS = 3;
const PROSE_LINE_LENGTH = 80;
const NOTICE_LINE_LENGTH = 140;
const NOTICE_LINE = /(©|Copyright|All rights reserved|arXiv:|Licen[cs]e|DOI\b|ISBN\b|Proceedings|Conference|Acknowledg|References\b)/i;

function splitSentences(text: string): string[] {
  return text
    .replace(/([.!?])(?=[A-Z][a-z])/g, "$1 ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function lines(text: string): string[] {
  return text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function abstractBody(text: string): { body: string; found: boolean } {
  const match = /(?:^|\n)\s*Abstract\b\s*[:.]?\s*/i.exec(text);
  if (!match) return { body: text, found: false };
  return { body: text.slice(match.index + match[0].length), found: true };
}

function skipFrontMatter(candidateLines: string[]): string[] {
  let first = 0;
  while (first < candidateLines.length) {
    const line = candidateLines[first];
    if (line.length >= PROSE_LINE_LENGTH && /[.!?]$/.test(line)) break;
    first += 1;
  }
  return candidateLines.slice(first);
}

export function candidateSentences(text: string): string[] {
  const { body, found } = abstractBody(text);
  let candidateLines = lines(body);
  if (!found) candidateLines = skipFrontMatter(candidateLines);
  candidateLines = candidateLines.filter(
    (line) => !(line.length < NOTICE_LINE_LENGTH && NOTICE_LINE.test(line)),
  );
  return splitSentences(candidateLines.join(" "));
}

export class MockProvider implements ExtractionProvider {
  readonly name = "mock";

  async extract(paper: ExtractionPaperInput): Promise<ExtractionResult> {
    const claims = candidateSentences(paper.fullText)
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
