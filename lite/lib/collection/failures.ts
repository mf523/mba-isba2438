/**
 * Why a paper could not be read, in words the user can act on.
 * Every failed paper carries one of these codes; none is ever dropped silently.
 */

export type FailureCode =
  | "empty-file"
  | "too-large"
  | "not-pdf"
  | "damaged"
  | "password"
  | "no-pages"
  | "scanned"
  | "no-text"
  | "unreadable"
  | "timeout"
  | "crashed"
  | "not-saved";

export type Failure = { code: FailureCode; message: string };

export const FAILURE_MESSAGES: Record<FailureCode, string> = {
  "empty-file": "The file is empty (0 bytes).",
  "too-large": "The file is larger than 50 MB, which is more than this browser tab can safely read.",
  "not-pdf": "The file is not a PDF, although its name ends in .pdf.",
  damaged: "The PDF is damaged or incomplete and could not be opened.",
  password: "The PDF is password-protected. Save a copy without the password, then retry.",
  "no-pages": "The PDF has no pages.",
  scanned:
    "The PDF has no text layer; it looks like a scanned document. Run text recognition (OCR) on it, then retry.",
  "no-text": "No text was found in the PDF.",
  unreadable: "The file could not be read from your computer. It may have been moved, renamed or deleted.",
  timeout: "Reading the PDF took too long and was stopped.",
  crashed: "The PDF reader stopped unexpectedly while reading this file.",
  "not-saved": "The text was read but this browser did not let ClaimAtlas Lite save it (storage may be full or blocked).",
};

export type ExtractionSuccess = { ok: true; title: string; text: string; pageCount: number };
export type ExtractionFailure = { ok: false; failure: Failure };
export type ExtractionOutcome = ExtractionSuccess | ExtractionFailure;

export function failure(code: FailureCode, detail?: string): ExtractionFailure {
  const base = FAILURE_MESSAGES[code];
  const message = detail && detail.trim() ? `${base} (${detail.trim().slice(0, 200)})` : base;
  return { ok: false, failure: { code, message } };
}
