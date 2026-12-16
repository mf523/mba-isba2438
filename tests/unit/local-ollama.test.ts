import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalOllamaProvider, ollamaConfigFromEnv } from "../../src/lib/extraction/ollama";
import { assessEvidenceLinks } from "../../src/lib/evidence-assessment";

const quote = "Bidirectional attention uses both left and right context.";
const paper = { id: "paper", arxivId: null, title: "Bidirectional attention", fullText: quote };
const pair = { id: "pair", claim: "Attention uses context in both directions.", paper };
const extraction = { claims: [{ text: pair.claim, supportingQuotes: [quote], strengthScore: null }] };
const judgement = { id: pair.id, relation: "SUPPORTS", quote, explanation: "The paper explicitly states that both directions are used." };

function reply(value: unknown) {
  return new Response(JSON.stringify({ message: { content: JSON.stringify(value), thinking: "not part of the answer" } }));
}

beforeEach(() => {
  vi.stubEnv("OLLAMA_BASE_URL", "http://127.0.0.1:11434");
  vi.stubEnv("OLLAMA_API_KEY", "unused-old-key");
  vi.stubEnv("OLLAMA_MODEL", "unused-old-model");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("local Ollama", () => {
  it("uses the requested cloud model at maximum thinking without an API key", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(reply(extraction));
    vi.stubGlobal("fetch", fetchMock);
    const result = await new LocalOllamaProvider().extract(paper);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(new Headers(init?.headers).has("authorization")).toBe(false);
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: "deepseek-v4.1-flash:cloud", think: "max", stream: false });
    expect(result).toMatchObject({ method: "MODEL", claims: extraction.claims, relations: [] });
    expect(JSON.stringify(result)).not.toContain("not part of the answer");
  });

  it("accepts the Docker host endpoint and rejects a direct cloud endpoint", () => {
    vi.stubEnv("OLLAMA_BASE_URL", "http://host.docker.internal:11434/");
    expect(ollamaConfigFromEnv().baseUrl).toBe("http://host.docker.internal:11434");
    vi.stubEnv("OLLAMA_BASE_URL", "https://ollama.com");
    expect(() => ollamaConfigFromEnv()).toThrow("on this machine");
  });

  it("repairs malformed JSON once while preserving the original paper context", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: { content: "invalid" } })))
      .mockResolvedValueOnce(reply(extraction));
    vi.stubGlobal("fetch", fetchMock);
    expect((await new LocalOllamaProvider().extract(paper)).claims).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retry = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(retry.messages[1].content).toContain(quote);
  });

  it("refuses extracted claims without a verbatim quote in the paper", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(reply({
      claims: [{ text: "An invented result", supportingQuotes: ["Not in the paper"] }],
    })));
    await expect(new LocalOllamaProvider().extract(paper)).rejects.toThrow("no quote in the paper");
  });

  it("returns semantic judgments only when their supporting quotes are grounded", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(reply({ judgements: [judgement] })));
    expect(await new LocalOllamaProvider().judgeEvidence([pair])).toEqual([judgement]);
  });

  it.each([
    { name: "missing", judgements: [] },
    { name: "duplicate", judgements: [judgement, judgement] },
    { name: "unknown ID", judgements: [{ ...judgement, id: "unknown" }] },
    { name: "ungrounded quote", judgements: [{ ...judgement, quote: "An invented quote" }] },
  ])("falls back to RELATED for $name judgments", async ({ judgements }) => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(reply({ judgements })));
    const result = await assessEvidenceLinks([pair]);
    expect(result).toEqual([expect.objectContaining({ relation: "RELATED", judgedByModel: false })]);
  });

  it("labels keyword suggestions honestly when Ollama is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockRejectedValue(new TypeError("connection refused")));
    const result = await assessEvidenceLinks([pair]);
    expect(result[0]).toMatchObject({ relation: "RELATED", judgedByModel: false, quote });
    expect(result[0].explanation).toContain("support or contradiction has not been established");
  });

  it("preserves UNRELATED judgments for the persistence layer to discard", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>().mockResolvedValue(reply({
      judgements: [{ ...judgement, relation: "UNRELATED", quote: "", explanation: "The paper does not address the claim." }],
    })));
    expect(await assessEvidenceLinks([pair])).toEqual([expect.objectContaining({ relation: "UNRELATED", judgedByModel: true })]);
  });
});
