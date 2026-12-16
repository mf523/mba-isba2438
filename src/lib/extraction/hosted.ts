import {
  ExtractionResultSchema,
  type ExtractionResult,
} from "./schema";
import { ProviderError, type ExtractionPaperInput, type ExtractionProvider } from "./types";

const DEFAULT_BASE_URL = "https://ollama.com";
const REPAIR_PROMPT =
  "The previous response was not valid JSON matching the schema. Respond with ONLY the corrected JSON object, no prose.";

export interface HostedOllamaConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export function hostedOllamaConfigFromEnv(): HostedOllamaConfig | null {
  const apiKey = process.env.OLLAMA_API_KEY;
  if (!apiKey) return null;
  return {
    baseUrl: process.env.OLLAMA_BASE_URL ?? DEFAULT_BASE_URL,
    apiKey,
    model: process.env.OLLAMA_MODEL ?? "gpt-oss:20b",
  };
}

export class HostedOllamaProvider implements ExtractionProvider {
  readonly name = "hosted-ollama";

  constructor(private readonly config: HostedOllamaConfig) {}

  private buildPrompt(paper: ExtractionPaperInput): string {
    return [
      "Extract declarative claims with supporting quotes from this paper, then proposed relations to other works.",
      'Respond with ONLY JSON matching: {"claims":[{"text":string,"supportingQuotes":string[],"strengthScore":number|null}],"relations":[{"claimText":string,"evidenceArxivId":string,"relation":"SUPPORTS"|"CONTRADICTS"|"EXTENDS"|"BACKGROUND","quote":string,"pageRef":string|null,"explanation":string}]}',
      `Title: ${paper.title}`,
      `Text: ${paper.fullText.slice(0, 8000)}`,
    ].join("\n\n");
  }

  private async completion(paper: ExtractionPaperInput, prompt: string): Promise<string> {
    const response = await fetch(`${this.config.baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        messages: [{ role: "user", content: prompt }],
        stream: false,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok) {
      throw new ProviderError(this.name, `HTTP ${response.status} from Ollama`);
    }
    const body = (await response.json()) as { message?: { content?: string } };
    const content = body.message?.content;
    if (typeof content !== "string") {
      throw new ProviderError(this.name, "no message content in response");
    }
    return content;
  }

  private parseResult(raw: string): ExtractionResult {
    const start = raw.indexOf("{");
    const end = raw.lastIndexOf("}");
    if (start === -1 || end < start) {
      throw new ProviderError(this.name, "no JSON object in response");
    }
    return ExtractionResultSchema.parse(JSON.parse(raw.slice(start, end + 1)));
  }

  async extract(paper: ExtractionPaperInput): Promise<ExtractionResult> {
    let raw = await this.completion(paper, this.buildPrompt(paper));
    try {
      return this.parseResult(raw);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      raw = await this.completion(paper, `${REPAIR_PROMPT}\n\nPrevious response:\n${raw}`);
      return this.parseResult(raw);
    }
  }
}
