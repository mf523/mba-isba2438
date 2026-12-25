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
 * Front matter that opens a PDF's text. A first word is never enough — a
 * line is a notice only with evidence that it does not belong to the paper:
 *
 * * publication and review notices: "Published as a conference paper at
 *   ICLR 2015", "Accepted as a conference paper at ICML 2026", "Accepted
 *   for publication", a dated line that also names the publication itself
 *   in its own clause (a conference, proceedings, journal or the like
 *   before a colon ends the clause) — a dated line that does not name it,
 *   or names it only in the subject after the colon ("Published Research
 *   in 2024: A Study of Journal Retractions"), states the paper's own
 *   subject and stays, a "Proceedings of
 *   … 2015" header, a line starting
 *   "Preprint" or "Under review" on its own or followed by "submitted to",
 *   "typeset using" or "as a" (an ordinary title that merely begins with
 *   "Published", "Accepted", "Submitted", "Proceedings", "Preprint" or
 *   "Under review" has none of this and is kept);
 * * repository stamps and journal headers: an arXiv stamp, "Draft version
 *   October 15, 2018", "Typeset using …", "Noname manuscript No. 6", a
 *   journal line with a volume number, a link line, "©" or a copyright line
 *   with a symbol or year after the word (a paper's title may itself start
 *   with "Copyright").
 */
const PUBLICATION_NOTICE = new RegExp(
  [
    "\\b(?:published|accepted|submitted)\\s+as\\s+a\\s+(?:\\S+\\s+){0,2}paper\\b",
    "\\b(?:published|accepted|submitted)\\s+for\\s+publication\\b",
    "\\b(?:published|accepted|submitted)\\s+(?:as|to|in|for|at|by|under|with)\\s*$",
    // The dated form: a verb, a preposition and a year name the publication
    // only when the line also names what is published into — a conference,
    // proceedings, journal or the like. That venue wording must belong to
    // the publication clause itself, before a colon gives way to the
    // paper's own subject: "Published Research in 2024: A Study of Journal
    // Retractions" names no publication before its colon, so it stays.
    "\\b(?:published|accepted|submitted)\\b[^\\n]{0,60}?\\b(?:to|at|in|for|by|under|with)\\b(?=[^\\n]{0,90}?\\b(?:19|20)\\d{2}\\b)(?=[^\\n:]{0,110}?\\b(?:conference|proceedings|journal|workshop|symposium|meeting|paper|volume|issue|press|transactions|magazine)\\b)",
    "\\bproceedings\\s+of\\b[^\\n]{0,120}?\\b(?:19|20)\\d{2}\\b",
    "\\b(?:preprint|under\\s+review)\\b[^\\n]{0,40}?\\b(?:submitted\\s+to|typeset\\s+using|as\\s+a)\\b",
  ].join("|"),
  "i",
);

/**
 * A recognisable permission block: the reuse notice arXiv papers carry above
 * the title ("Provided proper attribution is provided, Google hereby grants
 * permission to reproduce this paper") and the publishers' reuse notices
 * ("Personal use of this material is permitted … All rights reserved").
 * Words that only name the word "permission" are not evidence.
 */
const PERMISSION_NOTICE = new RegExp(
  [
    "hereby grants? permission",
    "permission is granted",
    "all rights reserved",
    "proper attribution is provided",
    "personal use of this material",
  ].join("|"),
  "i",
);

/** Other recognisable notices: repository stamps and journal headers. */
const REPOSITORY_NOTICE = new RegExp(
  [
    "arxiv\\s*:",
    "^\\s*arxiv\\b",
    "^\\s*\\d{4}\\.\\d{4,5}(?:v\\d+)?\\b",
    "^\\s*preprint\\.?\\s*$",
    "^\\s*under\\s+review\\.?\\s*$",
    "\\bdraft\\s+version\\b",
    "\\btypeset\\s+using\\b",
    "\\bnoname\\s+manuscript\\s+no\\.?\\s*\\d",
    "\\bvol(?:ume)?\\.?\\s*\\d",
    "https?://",
    "©",
    "copyright\\b(?=\\s*(?:©|\\(c\\)|\\d{2,4}\\b))",
  ].join("|"),
  "i",
);

function isNoticeLine(text: string): boolean {
  return PUBLICATION_NOTICE.test(text) || PERMISSION_NOTICE.test(text) || REPOSITORY_NOTICE.test(text);
}

/** A publication notice breaks off at these words and so continues on the next line. */
function breaksOff(text: string): boolean {
  return /(?:,\s*$|\b(?:at|of|the|a|an|on|in|to|for|and|or|with)\.\s*$|\b(?:at|of|the|a|an|on|in|to|for|and|or|with)$)/i.test(
    text.trim(),
  );
}

/**
 * The top lines of a paper's first page that are considered for the title.
 * Titles stand above this window's end; authors, abstract and body follow.
 */
const TITLE_LINES_LIMIT = 20;

/**
 * The last index (inclusive) of the notice block that starts at `at`, or -1
 * when the line there is not a notice. A permission notice claims the lines
 * set exactly like it below until the spacing grows; a publication notice
 * claims a wrapped line only when it breaks off. All other notices are one
 * line.
 */
function noticeEnd(lines: readonly TypesetLine[], at: number): number {
  const first = lines[at];
  if (PERMISSION_NOTICE.test(first.text)) {
    const next = lines[at + 1];
    if (!next || !sameSize(next.size, first.size) || next.font !== first.font) return at;
    const blockGap = first.y - next.y;
    if (!(blockGap > 0)) return at;
    let end = at + 1;
    for (let j = at + 2; j < lines.length; j++) {
      const line = lines[j];
      if (!sameSize(line.size, first.size) || line.font !== first.font) break;
      const gap = lines[j - 1].y - line.y;
      if (!(gap > 0) || gap > blockGap * PERMISSION_BLOCK_RATIO) break;
      end = j;
    }
    return end;
  }
  if (PUBLICATION_NOTICE.test(first.text)) {
    let end = at;
    while (end + 1 < lines.length && end - at < PUBLICATION_WRAP_LINES && breaksOff(lines[end].text)) end += 1;
    return end;
  }
  if (REPOSITORY_NOTICE.test(first.text)) return at;
  return -1;
}

/** The lines left once the notice blocks are removed, in the same order. */
function readableTitleLines(lines: readonly TypesetLine[]): TypesetLine[] {
  const kept: TypesetLine[] = [];
  for (let i = 0; i < lines.length; ) {
    const end = noticeEnd(lines, i);
    if (end < 0) {
      kept.push(lines[i]);
      i++;
    } else {
      i = end + 1;
    }
  }
  return kept;
}

/** How far a permission block continues: within a quarter more of its own leading. */
const PERMISSION_BLOCK_RATIO = 1.25;
/** Lines a wrapped publication notice may claim, break-off markers permitting. */
const PUBLICATION_WRAP_LINES = 3;
/** The first line of a title block joins another while it sits within this multiple of the title's size. */
const TITLE_GROUP_RATIO = 1.7;
/**
 * A line at the title's size in another font joins the block only when it is
 * set on wider spacing (a subtitle's own leading). A line at the single tight
 * leading is a byline, however its size and font compare, and ends the block.
 */
const SUBTITLE_GROUP_RATIO = 1.05;
/** A smaller line (a subtitle) joins the title past three quarters of its size, no further. */
const SUBTITLE_SIZE_RATIO = 0.75;
/** A smaller line joins while it sits no lower than 1.35 of the line above its size. */
const SUBTITLE_GAP_RATIO = 1.35;
/** Once the block holds two lines, the next must sit within a quarter more of the spacing that joined them. */
const TITLE_WRAP_RATIO = 1.25;
/** A line set exactly like the body joins the block only this far right of the body's left edge. */
const BODY_EDGE_CLEARANCE = 10;
/** Reading-order tolerance for the spacing comparisons. */
const GAP_TOLERANCE = 0.5;

/**
 * The title of a paper from the first page's typeset lines: the title is
 * seen by the typesetting, set larger than the body or — when nothing on the
 * page is set larger — in another font at the body's own size, the way a
 * bold lead stands in otherwise regular text. The notice blocks — permission
 * notices, publication notices, stamps — are removed once, before anything
 * is ranked, along with the lines they claim, so a notice set in larger type
 * still loses and its wrapped lines do not win.
 *
 * The block is then read as the title lines visibly hold together from
 * their first line: lines join while they are set at the title's size, do
 * not carry the body's typing (a centred lead set exactly like the body
 * joins while both it and the line above start right of the body's left
 * edge), a smaller line joins only in the title's font, above the body's
 * size and past three quarters of it, and — once two lines are in — a line
 * joins only within a quarter more of the spacing that joined them. So a
 * title set over more lines comes out whole; a footnote mark on its own
 * baseline is stepped over; a byline below the block's larger gap is left
 * out.
 *
 * When nothing on the first page is set larger than the body, in another
 * font at its size, or set like it right of the body's left edge, no line
 * stands out from the body and the title is the page's own first line above
 * the prose: the first usable line left once the notice blocks are out —
 * the text rules' reading, over the lines the notices have already been
 * taken out of. Returns `null` only when the typesetting cannot be read at
 * all (no lines, no body typing) or nothing usable is left, and the title
 * is then read from the text.
 */
export function titleFromTypesetLines(lines: readonly TypesetLine[]): string | null {
  if (lines.length === 0) return null;
  const body = bodyTyping(lines);
  if (!body) return null;
  const window = lines.slice(0, TITLE_LINES_LIMIT);
  const abstract = window.findIndex((line) => /^abstract\b/i.test(line.text));
  const readable = readableTitleLines(abstract < 0 ? window : window.slice(0, abstract));
  const read = (line: TypesetLine) => line.text.replace(/[∗*†‡]+$/, "").trim();
  const bodyTyped = (line: TypesetLine) =>
    line.runs.every((run) => sameSize(run.size, body.size) && run.font === body.font);
  const rightOfBodyEdge = (line: TypesetLine) =>
    line.x !== undefined &&
    Number.isFinite(bodyLeft) &&
    line.x >= bodyLeft + BODY_EDGE_CLEARANCE - SIZE_EPSILON;
  const bodyLeft = Math.min(
    ...lines.filter((line) => bodyTyped(line) && line.x !== undefined).map((line) => line.x as number),
  );

  const largest = Math.max(...readable.map((line) => line.size), 0);
  let start =
    largest > body.size + SIZE_EPSILON
      ? readable.findIndex((line) => sameSize(line.size, largest))
      : readable.findIndex((line) => line.font !== body.font && sameSize(line.size, body.size));
  // Nothing is set larger or in another font: a title set exactly like the
  // body is told by its place on the page, where the centred lead starts
  // right of the body's left edge.
  if (start < 0) start = readable.findIndex((line) => bodyTyped(line) && rightOfBodyEdge(line));
  // Nothing stands out from the body: the title is the first line left
  // above the prose, read the way the text rules read it — from the lines
  // the notice blocks have already been taken out of, so a notice set like
  // the body above it still loses here. The lines are already the page's
  // top window, cut at the abstract, so the plain text needs no re-read.
  if (start < 0) {
    for (const line of readable) {
      const text = read(line);
      if (/^abstract\b/i.test(text) || /^\d/.test(text)) continue;
      const title = usableTitle(text);
      if (title) return title;
    }
    return null;
  }
  const titleStart = readable[start];
  const titleLines: string[] = [read(titleStart)];
  let last = titleStart;
  let lastGap = 0;
  for (const line of readable.slice(start + 1)) {
    // A footnote mark on its own baseline holds no words: step over it.
    if (line.size + SIZE_EPSILON < titleStart.size && line.text.trim().length <= 3) continue;
    const gap = last.y - line.y;
    if (!(gap > 0)) break;
    if (titleLines.length > 1) {
      // Once the block holds two lines, a line joins only within a quarter
      // more of the spacing that joined the two before it.
      if (gap > lastGap * TITLE_WRAP_RATIO + GAP_TOLERANCE) break;
    }
    if (bodyTyped(line)) {
      // A line set exactly like the body is the prose below it, unless the
      // block and the line both start right of the body's left edge (a
      // centred lead set at the body's own size).
      if (!rightOfBodyEdge(line) || !rightOfBodyEdge(last)) break;
    }
    if (!sameSize(line.size, titleStart.size)) {
      // A smaller line (a subtitle) joins only in the title's own font,
      // above the body's size, past three quarters of the title, on its
      // line above's own spacing.
      if (line.font !== titleStart.font) break;
      if (!(line.size > body.size + SIZE_EPSILON)) break;
      if (!(line.size > titleStart.size * SUBTITLE_SIZE_RATIO)) break;
      if (gap > last.size * SUBTITLE_GAP_RATIO + GAP_TOLERANCE) break;
    } else {
      // A line at the title's size in another font joins the block only when
      // it is set on wider spacing (a subtitle's own leading).
      if (line.font !== titleStart.font && gap < SUBTITLE_GROUP_RATIO * titleStart.size) break;
      // The block's own leading: the first wrapped line may sit further, a
      // later one may not widen.
      if (titleLines.length === 1 && gap > TITLE_GROUP_RATIO * titleStart.size + GAP_TOLERANCE) break;
    }
    titleLines.push(read(line));
    last = line;
    lastGap = gap;
  }
  return usableTitle(titleLines.join(" "));
}

function titleFromText(text: string): string | null {
  const lines = text.split("\n").slice(0, 15);
  for (let i = 0; i < lines.length; i++) {
    const title = usableTitle(lines[i]);
    if (!title) continue;
    if (/^abstract\b/i.test(title) || /^\d/.test(title)) continue;
    // The same notices as the typeset lines, removed once: a conference
    // notice or permission block above a title set like the body never wins
    // here either, and a publication notice that breaks off claims the
    // line it wraps onto.
    if (isNoticeLine(title)) {
      if (PUBLICATION_NOTICE.test(title)) {
        let j = i;
        while (j < i + PUBLICATION_WRAP_LINES && breaksOff(lines[j] ?? "")) j += 1;
        i = j;
      }
      continue;
    }
    return title;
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
    // A notice in the title field is not a title: some PDFs carry only an
    // arXiv stamp or a licence line there, and the typesetting and the text
    // still name the paper.
    if (title && isNoticeLine(title)) title = null;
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
