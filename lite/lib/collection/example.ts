import { EXAMPLE_ARXIV_IDS } from "./example-ids";

const ARXIV_PDF_BASE = "https://arxiv.org/pdf/";
const DOWNLOAD_IDLE_MS = 30_000;

/** Call from the example button. Stage the whole batch before handing any file to the collection. */
export async function downloadExamplePapers(cancel: AbortSignal): Promise<File[]> {
  const batch = new AbortController();
  const signal = AbortSignal.any([cancel, batch.signal]);
  try {
    return await Promise.all(EXAMPLE_ARXIV_IDS.map(async (id) => {
      // Each request has its own timer, so a busy response cannot hide a stalled one.
      const onIdle = () => batch.abort(new DOMException(`The arXiv download for ${id} stalled.`, "TimeoutError"));
      let timeout = setTimeout(onIdle, DOWNLOAD_IDLE_MS);
      const resetTimeout = () => {
        clearTimeout(timeout);
        timeout = setTimeout(onIdle, DOWNLOAD_IDLE_MS);
      };
      try {
        const response = await fetch(new URL(id, ARXIV_PDF_BASE).href, {
          signal,
          cache: "no-store",
          credentials: "omit",
          redirect: "error",
          referrerPolicy: "no-referrer",
        });
        const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
        if (!response.ok || contentType !== "application/pdf" || !response.body) {
          throw new Error(`arXiv did not serve a PDF for ${id} (HTTP ${response.status}).`);
        }
        resetTimeout();
        const reader = response.body.getReader();
        const chunks: BlobPart[] = [];
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value.byteLength === 0) continue;
          chunks.push(value);
          resetTimeout();
        }
        return new File(chunks, `${id}.pdf`, { type: "application/pdf" });
      } finally {
        clearTimeout(timeout);
      }
    }));
  } finally {
    // Cancel any other requests still in flight if one paper fails.
    batch.abort();
  }
}
