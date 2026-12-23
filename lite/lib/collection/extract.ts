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
import { claimsFromTypesetLines, extractClaims } from "./claims";
import { typesetLines, type LineItem, type TypesetLine } from "./lines";
import type { Claim, ClaimsSource } from "./records";
import { failure, MAX_PDF_BYTES, type ExtractionOutcome, type FailureCode } from "./failures";

export { MAX_PDF_BYTES };

/** Fewer visible characters than this means the PDF has no usable text (same rule as the full edition). */
export const MIN_TEXT_CHARACTERS = 200;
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

/** Maps one pdf.js text-content item to the line reader's input, or null for items it cannot use. */
function toLineItem(item: unknown): LineItem | null {
  if (!item || typeof item !== "object") return null;
  const run = item as { str?: unknown; transform?: unknown; width?: unknown; fontName?: unknown };
  if (typeof run.str !== "string" || !Array.isArray(run.transform) || run.transform.length < 6) return null;
  const size = Math.hypot(Number(run.transform[2]) || 0, Number(run.transform[3]) || 0);
  // A run written at an angle (an arXiv stamp set up the page's side, a
  // vertical label) shares a baseline with the body lines it crosses but is
  // page furniture, not reading text: it would make those lines look larger
  // than the body and cut sections short. Only level text is read — a level
  // run's text matrix has no skew terms.
  if (Math.abs(Number(run.transform[1]) || 0) > size * 0.01) return null;
  return {
    str: run.str,
    size,
    font: typeof run.fontName === "string" ? run.fontName : "",
    x: Number(run.transform[4]) || 0,
    width: Number(run.width) || 0,
    y: Number(run.transform[5]) || 0,
  };
}

/**
 * The typeset lines of the whole document, page by page, in reading order.
 * Line grouping is per page: pages are not joined by baseline, and a page's
 * own lines are read top to bottom.
 */
async function typesetPages(pdf: PdfDocument): Promise<TypesetLine[]> {
  const lines: TypesetLine[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items: LineItem[] = [];
    for (const item of content.items) {
      const line = toLineItem(item);
      if (line) items.push(line);
    }
    lines.push(...typesetLines(items));
    page.cleanup();
  }
  return lines;
}

/** The claims of a paper, read while the PDF is read. */
function claimsOf(pdf: PdfDocument, text: string): Promise<{ claims: Claim[]; claimsSource: ClaimsSource }> {
  return (async () => {
    try {
      const typeset = claimsFromTypesetLines(await typesetPages(pdf));
      if (typeset !== null) return { claims: typeset, claimsSource: "typeset" as const };
    } catch {
      // A page whose typesetting cannot be read still has its text; the text rules then read the claims.
    }
    return { claims: extractClaims(text), claimsSource: "text" as const };
  })();
}

/**
 * Extracts title, text and claims from PDF bytes. Never throws: every problem
 * comes back as a failure with a specific reason.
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

    const { claims, claimsSource } = await claimsOf(pdf, text);

    return { ok: true, title, text, pageCount: pdf.numPages, claims, claimsSource };
  } catch (error) {
    return failure("damaged", errorMessage(error));
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}
