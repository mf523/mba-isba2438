import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HOSTED_TIMEOUT_MS,
  hostedOllamaConfigFromEnv,
  HostedOllamaProvider,
} from "../../src/lib/extraction/hosted";
import type { ExtractionPaperInput } from "../../src/lib/extraction/types";

const paper: ExtractionPaperInput = {
  arxivId: "2401.00001",
  title: "A study",
  fullText: "some paper text",
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HostedOllamaProvider", () => {
  it("names deepseek-v4.1-flash:1214-cloud by default and asks for maximum thinking", async () => {
    process.env.OLLAMA_API_KEY = "test-key";
    delete process.env.OLLAMA_MODEL;

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ message: { content: '{"claims":[],"relations":[]}' } }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const provider = new HostedOllamaProvider(hostedOllamaConfigFromEnv()!);
    await provider.extract(paper).catch(() => undefined);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://ollama.com/api/chat");
    const body = JSON.parse(String(init.body));
    expect(body.model).toBe("deepseek-v4.1-flash:1214-cloud");
    expect(body.think).toBe("high");
    expect(body.stream).toBe(false);
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer test-key");
  });

  it("honors OLLAMA_MODEL from the environment", () => {
    process.env.OLLAMA_API_KEY = "test-key";
    process.env.OLLAMA_MODEL = "deepseek-v4.1-flash:1214-cloud";
    expect(hostedOllamaConfigFromEnv()!.model).toBe("deepseek-v4.1-flash:1214-cloud");
  });

  it("gives thinking models a generous timeout instead of the old 120s", () => {
    expect(HOSTED_TIMEOUT_MS).toBeGreaterThanOrEqual(600_000);
  });
});
