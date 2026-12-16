import { ApiError } from "@/lib/http/errors";
import { MAX_UPLOAD_BYTES } from "@/lib/paper-upload";
import { EXAMPLE_PAPER_TITLE, EXAMPLE_PAPER_URL } from "@/lib/example-paper";

export const EXAMPLE_FETCH_ERROR = `Could not fetch “${EXAMPLE_PAPER_TITLE}” from arXiv. Please try again, or download the PDF and choose “Upload a paper”.`;

export async function fetchExamplePaper(): Promise<File> {
  try {
    const response = await fetch(EXAMPLE_PAPER_URL, {
      cache: "no-store",
      headers: { accept: "application/pdf" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok || !response.body) throw new Error("Download failed");
    if (Number(response.headers.get("content-length")) > MAX_UPLOAD_BYTES) {
      await response.body.cancel();
      throw new Error("Download exceeds upload limit");
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_UPLOAD_BYTES) {
          await reader.cancel();
          throw new Error("Download exceeds upload limit");
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new Error("Download is not a PDF");
    return new File([bytes.buffer], "attention-is-all-you-need.pdf", { type: "application/pdf" });
  } catch {
    throw new ApiError("BAD_GATEWAY", EXAMPLE_FETCH_ERROR);
  }
}
