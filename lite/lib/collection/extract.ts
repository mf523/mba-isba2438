/**
 * Reads the text out of one PDF, entirely on this computer (pdf.js via unpdf).
 *
 * In the page this runs inside a Web Worker (pdf-worker.ts) so a large paper
 * never freezes the interface. It is plain code with no browser globals, so
 * the unit tests run it in Node against generated PDFs.
 *
 * The PDF bytes are only read here; nothing in this module stores them.
 */
import { extractText, getDocumentProxy, getResolvedPDFJS } from "unpdf";
import { failure, type ExtractionOutcome, type FailureCode } from "./failures";

/** Fewer visible characters than this means the PDF has no usable text (same rule as the full edition). */
export const MIN_TEXT_CHARACTERS = 200;
/** Larger files are refused rather than risking the browser tab's memory. */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;
/** Pages inspected for pictures when a PDF has no text, to tell a scan from an empty document. */
const PAGES_TO_INSPECT = 3;

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

function visibleCharacters(text: string): number {
  return text.replace(/\s+/g, "").length;
}

function errorName(error: unknown): string {
  if (error && typeof error === "object" && "name" in error && typeof error.name === "string") return error.name;
  return "";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Maps an error thrown while opening a PDF to a reason the user can act on. */
export function classifyOpenError(error: unknown): { code: FailureCode; detail?: string } {
  const name = errorName(error);
  if (name === "PasswordException") return { code: "password" };
  // InvalidPDFException, FormatError and anything else pdf.js raises while opening.
  return { code: "damaged", detail: errorMessage(error) };
}

function looksLikePdf(bytes: Uint8Array): boolean {
  // The PDF header may follow a little junk; pdf.js accepts it within the first kilobyte.
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  return head.includes("%PDF-");
}

function usableTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = value.replace(/\s+/g, " ").trim();
  if (title.length < 3 || title.length > 300 || !/\p{L}/u.test(title)) return null;
  if (/^(untitled|document|paper|manuscript|main|microsoft word\b.*)$/i.test(title) || /\.(pdf|tex|docx?)$/i.test(title)) {
    return null;
  }
  return title;
}

function titleFromText(text: string): string | null {
  for (const line of text.split("\n").slice(0, 15)) {
    const title = usableTitle(line);
    if (title && !/^(arxiv|preprint|abstract)\b/i.test(title) && !/^\d/.test(title)) return title;
  }
  return null;
}

async function pagesWithPictures(pdf: PdfDocument): Promise<number> {
  const { OPS } = await getResolvedPDFJS();
  const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  let count = 0;
  for (let n = 1; n <= Math.min(pdf.numPages, PAGES_TO_INSPECT); n++) {
    try {
      const page = await pdf.getPage(n);
      const ops = await page.getOperatorList();
      if (ops.fnArray.some((fn: number) => imageOps.has(fn))) count++;
      page.cleanup();
    } catch {
      // An unreadable picture still leaves the page without text; the reason stays "no text".
    }
  }
  return count;
}

/**
 * Extracts title and text from PDF bytes. Never throws: every problem comes
 * back as a failure with a specific reason.
 */
export async function extractPdf(bytes: Uint8Array, fileName: string): Promise<ExtractionOutcome> {
  if (bytes.byteLength === 0) return failure("empty-file");
  if (bytes.byteLength > MAX_PDF_BYTES) return failure("too-large");
  if (!looksLikePdf(bytes)) return failure("not-pdf");

  let pdf: PdfDocument;
  try {
    // No WebAssembly decoders and no font or CMap downloads: text extraction needs neither,
    // and Lite makes no network calls for a user's paper.
    pdf = await getDocumentProxy(bytes, { useWasm: false, stopAtErrors: false });
  } catch (error) {
    const { code, detail } = classifyOpenError(error);
    return failure(code, detail);
  }

  try {
    if (pdf.numPages === 0) return failure("no-pages");
    const { text } = await extractText(pdf, { mergePages: true });
    if (visibleCharacters(text) < MIN_TEXT_CHARACTERS) {
      const pictures = await pagesWithPictures(pdf);
      return pictures > 0 ? failure("scanned") : failure("no-text");
    }

    let title: string | null = null;
    try {
      const { info } = await pdf.getMetadata();
      title = usableTitle((info as { Title?: unknown } | undefined)?.Title);
    } catch {
      // Many PDFs have no metadata; the text still gives a title.
    }
    title ??= titleFromText(text) ?? (fileName.replace(/\.pdf$/i, "").trim() || "Untitled paper");

    return { ok: true, title, text, pageCount: pdf.numPages };
  } catch (error) {
    return failure("damaged", errorMessage(error));
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}
