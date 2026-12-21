/**
 * Main-thread side of PDF reading: hands each file to a Web Worker and waits
 * for its text. A PDF that hangs the reader is stopped after a time limit and
 * reported as failed, and the worker is replaced, so one bad file cannot
 * stall the rest of the collection.
 */
import { failure, MAX_PDF_BYTES, type ExtractionOutcome } from "./failures";

export type WorkerRequest = { jobId: number; bytes: ArrayBuffer; fileName: string };
export type WorkerResponse = { jobId: number; outcome: ExtractionOutcome };

/** Reads one file and returns its text or a failure reason. Never rejects. */
export type Extract = (file: File) => Promise<ExtractionOutcome>;

export const EXTRACTION_TIME_LIMIT_MS = 120_000;

function createWorker(): Worker {
  return new Worker(new URL("./pdf-worker.ts", import.meta.url), { type: "module" });
}

/** One worker, one file at a time. */
export function createWorkerExtractor(timeLimitMs: number = EXTRACTION_TIME_LIMIT_MS): Extract {
  let worker: Worker | null = null;
  let nextJob = 1;

  return async (file: File) => {
    // Checked from the file's size, before any of it is read into memory.
    if (file.size > MAX_PDF_BYTES) return failure("too-large");
    let bytes: ArrayBuffer;
    try {
      bytes = await file.arrayBuffer();
    } catch {
      return failure("unreadable");
    }

    worker ??= createWorker();
    const current = worker;
    const jobId = nextJob++;

    return new Promise<ExtractionOutcome>((resolve) => {
      const finish = (outcome: ExtractionOutcome, replaceWorker: boolean) => {
        clearTimeout(timer);
        current.removeEventListener("message", onMessage);
        current.removeEventListener("error", onError);
        if (replaceWorker) {
          current.terminate();
          if (worker === current) worker = null;
        }
        resolve(outcome);
      };
      const onMessage = (event: MessageEvent<WorkerResponse>) => {
        if (event.data.jobId === jobId) finish(event.data.outcome, false);
      };
      const onError = (event: ErrorEvent) => {
        event.preventDefault();
        finish(failure("crashed", event.message), true);
      };
      const timer = setTimeout(() => finish(failure("timeout"), true), timeLimitMs);

      current.addEventListener("message", onMessage);
      current.addEventListener("error", onError);
      const request: WorkerRequest = { jobId, bytes, fileName: file.name };
      // Transfer, not copy: the page drops its reference to the bytes immediately.
      current.postMessage(request, [bytes]);
    });
  };
}
