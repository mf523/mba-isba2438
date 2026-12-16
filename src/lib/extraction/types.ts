import type { ExtractionResult } from "./schema";

export interface ExtractionPaperInput {
  arxivId: string | null;
  title: string;
  fullText: string;
}

export interface ExtractionProvider {
  readonly name: string;
  extract(paper: ExtractionPaperInput): Promise<ExtractionResult>;
}

export class ProviderError extends Error {
  constructor(
    public readonly provider: string,
    message: string,
  ) {
    super(`[${provider}] ${message}`);
    this.name = "ProviderError";
  }
}
