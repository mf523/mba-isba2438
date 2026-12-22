import { MLCEngine } from "@mlc-ai/web-llm";
import { MODEL_BASE, MODEL_ID, MODEL_WASM } from "./assets.mjs";
import { judgmentRequest, parseJudgment } from "./judgment";
import { createRequestQueue } from "./request-queue";
import type { ModelRequest } from "./worker-protocol";

// WebLLM otherwise uses Cache.add() to fetch missing entries, bypassing fetch.
// This dedicated worker only reads saved artifacts, even if a cache entry is evicted.
Cache.prototype.add = async () => { throw new Error("A saved model file is missing."); };
const fetchLocalData = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url.startsWith("data:") || url.startsWith("blob:")) return fetchLocalData(input, init);
  throw new Error("The local model worker cannot make network requests.");
};

const engine = new MLCEngine({
  logLevel: "SILENT",
  appConfig: {
    cacheBackend: "cache",
    model_list: [{
      model_id: MODEL_ID,
      model: MODEL_BASE,
      model_lib: MODEL_WASM,
      required_features: ["shader-f16"],
      overrides: { context_window_size: 4096 },
    }],
  },
});

const handle = createRequestQueue({
  async run(job) {
    if (job.kind === "load") {
      await engine.reload(MODEL_ID);
      return { id: job.id, kind: "ready" };
    }
    const { choices } = await engine.chat.completions.create(judgmentRequest(job.claim, job.passage));
    const choice = choices[0];
    const judgment = parseJudgment(choice?.message.content, choice?.finish_reason ?? null, job.passage);
    return { id: job.id, kind: "judgment", judgment };
  },
  interrupt: () => void engine.interruptGenerate(),
  reply: (reply) => self.postMessage(reply),
});

self.onmessage = ({ data }: MessageEvent<ModelRequest>) => handle(data);
