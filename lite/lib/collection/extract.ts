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
import { bodyTyping, claimsFromTypesetLines, extractClaims } from "./claims";
import { typesetLines, sameSize, SIZE_EPSILON, type LineItem, type TypesetLine } from "./lines";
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

/**
 * Front matter that opens a PDF's text: repository stamps, review headers,
 * licence text (often set in larger type than the paper behind it, so size
 * alone does not give it away as a notice), and conference notices ("Published
 * as a conference paper at ICLR 2015", "Accepted as a conference paper at
 * ICML 2026"). A copyright match takes only a symbol or a year after the
 * word: a paper's title may itself start with "Copyright".
 */
const FRONT_MATTER = /^(?:arxiv\b|\d{4}\.\d{4,5}(?:v\d+)?\b|preprint\b|submitted\b|published\b|accepted\b|under review\b|copyright\b(?=\s*(?:©|\(c\)|\d{2,4}\b))|©|proceedings\b|https?:\/\/)/i;

/**
 * The top lines of a paper's first page that are considered for the title.
 * Titles stand above this window's end; authors, abstract and body follow.
 */
const TITLE_LINES_LIMIT = 20;

/**
 * The title of a paper from the first page's typeset lines: papers set their
 * title in type larger than the body, and a notice or conference line above
 * it (an arXiv licence note, the ICLR header) is set like the body or
 * smaller. So the first lines set like the largest type over the body are the
 * title. The title block runs to its own boundary — the first line set
 * differently from the title, which is the body below it or a byline at the
 * same size in another font — and not to a count of lines, so a title set
 * over more than one line comes out whole.
 *
 * Returns `null` when the typesetting cannot tell a title from the body —
 * nothing on the first page is set larger than the body — and the title is
 * then read from the text instead.
 */
export function titleFromTypesetLines(lines: readonly TypesetLine[]): string | null {
  if (lines.length === 0) return null;
  const body = bodyTyping(lines);
  if (!body) return null;
  const window = lines.slice(0, TITLE_LINES_LIMIT);
  const abstract = window.findIndex((line) => /^abstract\b/i.test(line.text));
  const before = (abstract < 0 ? window : window.slice(0, abstract)).filter(
    (line) => line.text && !FRONT_MATTER.test(line.text),
  );
  const largest = Math.max(...before.map((line) => line.size), 0);
  if (largest <= body.size + SIZE_EPSILON) return null;
  // The title's own typesetting, from its first line: the block ends at the
  // first line set differently, so a same-size byline in another font (the
  // sizes match, the type does not) is not appended to the title.
  const titleFont = before.find((line) => sameSize(line.size, largest))?.font;
  const titleLines: string[] = [];
  for (const line of before) {
    if (sameSize(line.size, largest)) {
      if (titleFont !== undefined && line.font !== titleFont) break;
      titleLines.push(line.text.replace(/[∗*†‡]+$/, "").trim());
    } else if (titleLines.length) break;
  }
  return usableTitle(titleLines.join(" "));
}

function titleFromText(text: string): string | null {
  for (const line of text.split("\n").slice(0, 15)) {
    const title = usableTitle(line);
    // The same front matter as the typeset lines: when the title is set like
    // the body, a conference notice above it is the first usable text line
    // and must not win here either.
    if (title && !FRONT_MATTER.test(title) && !/^abstract\b/i.test(title) && !/^\d/.test(title)) return title;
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
async function typesetPages(pdf: PdfDocument): Promise<TypesetLine[][]> {
  const pages: TypesetLine[][] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    const items: LineItem[] = [];
    for (const item of content.items) {
      const line = toLineItem(item);
      if (line) items.push(line);
    }
    pages.push(typesetLines(items));
    page.cleanup();
  }
  return pages;
}

/**
 * The claims of a paper. The typesetting finds a paper's abstract and
 * introduction — and the paper's title with it; a page whose typesetting
 * cannot be read, or whose abstract cannot be placed, leaves the claims to
 * the text rules.
 */
function claimsOf(
  typeset: TypesetLine[][] | null,
  text: string,
): { claims: Claim[]; claimsSource: ClaimsSource } {
  if (typeset) {
    try {
      const claims = claimsFromTypesetLines(typeset.flat());
      if (claims !== null) return { claims, claimsSource: "typeset" as const };
    } catch {
      // The text rules still read the claims.
    }
  }
  return { claims: extractClaims(text), claimsSource: "text" as const };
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
      // Many PDFs have no metadata; the typesetting and the text still give a title.
    }
    // The typeset lines are read once: they find the abstract for the claims
    // and the title, so a notice above the title or a title set over more
    // than one line does not lose to the plain text's first usable line.
    let typeset: TypesetLine[][] | null = null;
    try {
      typeset = await typesetPages(pdf);
    } catch {
      // A page whose typesetting cannot be read still has its text.
    }
    if (!title) {
      title =
        titleFromTypesetLines(typeset?.[0] ?? []) ??
        titleFromText(text) ??
        (fileName.replace(/\.pdf$/i, "").trim() || "Untitled paper");
    }

    const { claims, claimsSource } = claimsOf(typeset, text);

    return { ok: true, title, text, pageCount: pdf.numPages, claims, claimsSource };
  } catch (error) {
    return failure("damaged", errorMessage(error));
  } finally {
    await pdf.loadingTask.destroy().catch(() => undefined);
  }
}
