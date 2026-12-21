export const MODEL_NAME = "Phi-4-mini-instruct";
export const MODEL_ID = "Phi-4-mini-instruct-q4f16_1-MLC";
export const MODEL_SIZE = "about 2.2 GB";

export const MODEL_BASE =
  "https://huggingface.co/mlc-ai/Phi-4-mini-instruct-q4f16_1-MLC/resolve/c2ecf2bf3a81d201ccdbfb9019d67fb8f0dede52/";
export const MODEL_WASM =
  "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/146ed9cd4b4062e967b017fd2291f7106b50599f/web-llm-models/v0_2_87/base/Phi-4-mini-instruct-q4f16_1_cs1k-webgpu.wasm";

// WebLLM 0.2.89 reads these exact keys with its Cache Storage backend. Staging
// the pinned files explicitly keeps every network request in the consent path.
export const MODEL_ASSETS = [
  { scope: "webllm/config", url: MODEL_BASE + "mlc-chat-config.json" },
  { scope: "webllm/wasm", url: MODEL_WASM },
  { scope: "webllm/model", url: MODEL_BASE + "tokenizer.json" },
  { scope: "webllm/model", url: MODEL_BASE + "tensor-cache.json" },
  ...Array.from({ length: 66 }, (_, i) => ({
    scope: "webllm/model",
    url: MODEL_BASE + `params_shard_${i}.bin`,
  })),
];
