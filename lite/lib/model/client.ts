import type { Judgment } from "./judgment";
import type { ModelReply, ModelRequest } from "./worker-protocol";

type Command = { kind: "load" } | { kind: "judge"; claim: string; passage: string };

export async function hasCompatibleWebGpu(): Promise<boolean> {
  try {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
    return adapter?.features.has("shader-f16") ?? false;
  } catch {
    return false;
  }
}

export function createLocalJudge() {
  const worker = new Worker(new URL("./model-worker.ts", import.meta.url), { type: "module", name: "claimatlas-lite-model" });
  let nextId = 0;
  let closed = false;
  const pending = new Map<number, (reply: ModelReply) => void>();

  function close() {
    closed = true;
    worker.terminate();
    for (const [id, finish] of pending) finish({ id, kind: "error" });
  }

  worker.addEventListener("message", ({ data }: MessageEvent<ModelReply>) => pending.get(data.id)?.(data));
  worker.addEventListener("error", (event) => {
    event.preventDefault();
    close();
  });

  /**
   * Aborting the signal tells the worker to stop this job and leaves the loaded model in place.
   * The job stays pending until the worker answers, so its time limit still catches a stuck worker.
   */
  function send(command: Command, timeout: number, signal?: AbortSignal): Promise<ModelReply> {
    const id = ++nextId;
    if (closed) return Promise.resolve({ id, kind: "error" });

    return new Promise((resolve) => {
      const timer = setTimeout(close, timeout);
      const cancel = () => worker.postMessage({ id, kind: "cancel" } satisfies ModelRequest);
      pending.set(id, (reply) => {
        pending.delete(id);
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        resolve(reply);
      });
      const request: ModelRequest = { id, ...command };
      try {
        worker.postMessage(request);
        signal?.addEventListener("abort", cancel, { once: true });
      } catch {
        close();
      }
    });
  }

  return {
    close,
    async load() {
      if ((await send({ kind: "load" }, 180_000)).kind !== "ready") {
        close();
        throw new Error("Could not start the local model.");
      }
    },
    async judge(claim: string, passage: string, signal: AbortSignal): Promise<Judgment> {
      signal.throwIfAborted();
      const reply = await send({ kind: "judge", claim, passage }, 120_000, signal);
      if (reply.kind !== "judgment") throw new Error("The local model could not finish judging.");
      return reply.judgment;
    },
  };
}

export type LocalJudge = ReturnType<typeof createLocalJudge>;
