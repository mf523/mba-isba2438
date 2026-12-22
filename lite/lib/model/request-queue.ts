import type { ModelJob, ModelReply, ModelRequest } from "./worker-protocol";

type Model = {
  /** Must start generating before the next message to the worker can be handled. */
  run: (job: ModelJob) => Promise<ModelReply>;
  /** Stops the generation that is running now. The run above then settles early. */
  interrupt: () => void;
  reply: (reply: ModelReply) => void;
};

/**
 * Runs one job at a time and answers every job exactly once.
 *
 * WebLLM has a single interrupt flag and clears it whenever a generation starts. Interrupting while
 * a cancelled job is still waiting would stop another job and then run the cancelled one in full,
 * so waiting jobs are kept here and only the running one is interrupted.
 */
export function createRequestQueue({ run, interrupt, reply }: Model) {
  const waiting: ModelJob[] = [];
  let running: number | null = null;

  async function drain() {
    if (running !== null) return;
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      running = job.id;
      let result: ModelReply;
      try {
        result = await run(job);
      } catch {
        result = { id: job.id, kind: "error" };
      }
      running = null;
      reply(result);
    }
  }

  return (request: ModelRequest) => {
    if (request.kind !== "cancel") {
      waiting.push(request);
      void drain();
    } else if (request.id === running) {
      interrupt();
    } else {
      const index = waiting.findIndex(({ id }) => id === request.id);
      if (index < 0) return; // Already answered.
      waiting.splice(index, 1);
      reply({ id: request.id, kind: "error" });
    }
  };
}
