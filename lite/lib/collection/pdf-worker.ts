/// <reference lib="webworker" />
/**
 * Web Worker that reads PDFs off the page's main thread, so the interface
 * stays responsive while a collection is processed. It receives the bytes of
 * one file at a time, returns only the extracted title and text, and keeps
 * nothing afterwards.
 */
import { extractPdf } from "./extract";
import type { WorkerRequest, WorkerResponse } from "./extractor";

const scope = self as unknown as DedicatedWorkerGlobalScope;

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { jobId, bytes, fileName } = event.data;
  const outcome = await extractPdf(new Uint8Array(bytes), fileName);
  const response: WorkerResponse = { jobId, outcome };
  scope.postMessage(response);
};
