import { MLCEngine } from "@mlc-ai/web-llm";
import { MODEL_BASE, MODEL_ID, MODEL_WASM } from "./assets.mjs";
import { judgmentRequest, parseJudgment } from "./judgment";
import type { ModelReply, ModelRequest } from "./worker-protocol";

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

self.onmessage = async ({ data }: MessageEvent<ModelRequest>) => {
  const { id } = data;
  let reply: ModelReply;
  try {
    if (data.kind === "load") {
      await engine.reload(MODEL_ID);
      reply = { id, kind: "ready" };
    } else {
      const { choices } = await engine.chat.completions.create(judgmentRequest(data.claim, data.passage));
      const choice = choices[0];
      const judgment = parseJudgment(choice?.message.content, choice?.finish_reason ?? null, data.passage);
      reply = { id, kind: "judgment", judgment };
    }
  } catch {
    reply = { id, kind: "error" };
  }
  self.postMessage(reply);
};
