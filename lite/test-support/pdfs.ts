/**
 * Builds small, valid PDF files in memory for tests (unit and browser).
 * Nothing here ships in the Lite page; it is imported only by tests.
 *
 * - textPdf: pages of real text (Helvetica), extractable like a normal paper.
 * - scannedPdf: pages that hold only an image and no text, like a scan.
 * - blankPdf: pages with nothing on them.
 * - brokenPdf: bytes that are not a PDF at all.
 */

const encoder = new TextEncoder();

function escapePdfString(text: string): string {
  return text.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, "?");
}

type PdfObject = { body: string; stream?: Uint8Array };

function assemble(objects: PdfObject[], info?: { title?: string }): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = [];
  let length = 0;
  const push = (chunk: string | Uint8Array) => {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };

  const all = [...objects];
  let infoRef = "";
  if (info?.title) {
    all.push({ body: `<< /Title (${escapePdfString(info.title)}) >>` });
    infoRef = ` /Info ${all.length} 0 R`;
  }

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const offsets: number[] = [];
  all.forEach((object, index) => {
    offsets.push(length);
    if (object.stream) {
      push(`${index + 1} 0 obj\n${object.body.replace(/>>\s*$/, ` /Length ${object.stream.length} >>`)}\nstream\n`);
      push(object.stream);
      push("\nendstream\nendobj\n");
    } else {
      push(`${index + 1} 0 obj\n${object.body}\nendobj\n`);
    }
  });
  const xref = length;
  push(`xref\n0 ${all.length + 1}\n0000000000 65535 f \n`);
  for (const offset of offsets) push(`${String(offset).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${all.length + 1} /Root 1 0 R${infoRef} >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Objects 1 (catalog) and 2 (pages) come first; pages and their content follow. */
function document(
  pageContents: { content: string; resources: string; extra?: PdfObject[] }[],
  info?: { title?: string },
  paddingBytes = 0,
) {
  const objects: PdfObject[] = [{ body: "<< /Type /Catalog /Pages 2 0 R >>" }, { body: "" }];
  // Unreferenced binary data, so a test file can be as large as a real paper with figures.
  if (paddingBytes > 0) objects.push({ body: "<< >>", stream: new Uint8Array(paddingBytes).map((_, i) => (i * 131) % 251) });
  const pageRefs: number[] = [];
  for (const page of pageContents) {
    const extraStart = objects.length + 1;
    let resources = page.resources;
    for (const [i, extra] of (page.extra ?? []).entries()) {
      objects.push(extra);
      resources = resources.replace(`{extra${i}}`, `${extraStart + i} 0 R`);
    }
    objects.push({ body: "<< >>", stream: encoder.encode(page.content) });
    const contentRef = objects.length;
    objects.push({
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources ${resources} /Contents ${contentRef} 0 R >>`,
    });
    pageRefs.push(objects.length);
  }
  objects[1] = { body: `<< /Type /Pages /Kids [${pageRefs.map((r) => `${r} 0 R`).join(" ")}] /Count ${pageRefs.length} >>` };
  return assemble(objects, info);
}

const FONT_RESOURCES = "<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >>";

const FILLER =
  "We study how retrieval of supporting evidence changes the reliability of claims made in scientific writing. " +
  "Our experiments show that grounding each statement in a verbatim quotation reduces unsupported assertions. " +
  "The method is evaluated on a collection of thirty papers and compared with a keyword baseline.";

function wrap(text: string, width = 90): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** A readable paper: a title line then paragraphs of body text on each page. */
export function textPdf(
  title: string,
  opts: { pages?: number; body?: string; metadataTitle?: boolean; paddingBytes?: number } = {},
): Uint8Array<ArrayBuffer> {
  const pages = opts.pages ?? 1;
  const body = opts.body ?? FILLER;
  return document(
    Array.from({ length: pages }, (_, pageIndex) => {
      const lines = [...(pageIndex === 0 ? [title, ""] : []), ...wrap(`${body} ${body}`)];
      const ops = lines
        .map((line, i) => `BT /F1 ${i === 0 && pageIndex === 0 ? 18 : 10} Tf 60 ${740 - i * 16} Td (${escapePdfString(line)}) Tj ET`)
        .join("\n");
      return { content: ops, resources: FONT_RESOURCES };
    }),
    opts.metadataTitle === false ? undefined : { title },
    opts.paddingBytes,
  );
}

/**
 * A readable paper with explicit one-line sections (headings, sentences and
 * blank lines exactly as given, unwrapped), like a paper whose abstract and
 * introduction are recognisably headed. Keep `lines` short enough to fit one
 * page (a line every 16 points, first line at 740).
 */
export function sectionedPdf(title: string, lines: string[]): Uint8Array<ArrayBuffer> {
  const all = [title, "", ...lines];
  const ops = all
    .map((line, i) => `BT /F1 ${i === 0 ? 18 : 10} Tf 60 ${740 - i * 16} Td (${escapePdfString(line)}) Tj ET`)
    .join("\n");
  return document([{ content: ops, resources: FONT_RESOURCES }], { title });
}

/** Pages that contain only a picture, like a scanned paper without a text layer. */
export function scannedPdf(pages = 2): Uint8Array<ArrayBuffer> {
  const pixels = new Uint8Array(16 * 16).map((_, i) => (i * 37) % 256);
  return document(
    Array.from({ length: pages }, () => ({
      content: "q 400 0 0 500 100 150 cm /Im1 Do Q",
      resources: "<< /XObject << /Im1 {extra0} >> >>",
      extra: [
        {
          body: "<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceGray /BitsPerComponent 8 >>",
          stream: pixels,
        },
      ],
    })),
  );
}

/** Valid pages with nothing on them. */
export function blankPdf(pages = 1): Uint8Array<ArrayBuffer> {
  return document(Array.from({ length: pages }, () => ({ content: "", resources: "<< >>" })));
}

/** Bytes that only look like a PDF by name. */
export function brokenPdf(): Uint8Array<ArrayBuffer> {
  return encoder.encode("%PDF-1.7\nthis file was cut off while downloading");
}

// ---- a generator with typesetting (per-line fonts and sizes) ----------------

/** The four fonts the typeset generator offers, under distinct pdf.js font identities. */
export type TypesetFont = "regular" | "bold" | "times" | "timesBold";

const TYPESET_FONT_BY_NAME: Record<TypesetFont, string> = {
  regular: "F1",
  bold: "F2",
  times: "F3",
  timesBold: "F4",
};

const TYPESET_FONT_RESOURCES =
  "<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> " +
  "/F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> " +
  "/F3 << /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >> " +
  "/F4 << /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >> >> >>";

/** One run of text on a typeset line, in its own font and size. */
export type TypesetPiece = { text: string; font?: TypesetFont; size?: number };
/** One visual line: all its pieces sit on the same baseline, starting at `x` (default 60). */
export type TypesetLineSpec = { x?: number; y?: number; pieces: TypesetPiece[] };

/**
 * Builds a paper whose lines are typeset explicitly: each line is a list of
 * pieces, each drawn in a chosen font and size (fonts "regular", "bold",
 * "times", "timesBold"; default 10 points). Pieces on one line run left to
 * right, so a small-caps heading can be built as pieces of different sizes on
 * one baseline. Keep the number of lines to a page (a line every 16 points,
 * the first line at 740); a `y` places a line on that baseline itself, so two
 * lines can share it (columns). `stamp`, when given, is written as one
 * rotated run set up the page's left side, as repositories stamp arXiv PDFs.
 * `metadataTitle` sets the Info dictionary's Title apart from the page's
 * title line: `"arXiv:1508.07909v5 …"` when a repository's stamp is all the
 * metadata holds, or `false` for none.
 */
export function typesetPdf(
  lines: readonly TypesetLineSpec[],
  opts: { title?: string; metadataTitle?: string | false; stamp?: string } = {},
): Uint8Array<ArrayBuffer> {
  const step = 16;
  let y = 740;
  const ops: string[] = [];
  if (opts.title) {
    ops.push(`BT /F1 18 Tf 60 ${y} Td (${escapePdfString(opts.title)}) Tj ET`);
    y -= step;
  }
  for (const line of lines) {
    const fontAndSize = line.pieces.filter((piece) => piece.text);
    let x = line.x ?? 60;
    const baseline = line.y ?? y;
    for (const piece of fontAndSize) {
      const font = TYPESET_FONT_BY_NAME[piece.font ?? "regular"];
      const size = piece.size ?? 10;
      ops.push(`BT /${font} ${size} Tf ${+x.toFixed(2)} ${baseline} Td (${escapePdfString(piece.text)}) Tj ET`);
      // An approximate advance so the next piece lands just after this one;
      // the space rule in `lines.ts` reacts to a glyph gap, not to this sum.
      x += size * 0.6 * piece.text.length;
    }
    if (line.y === undefined) y -= step;
  }
  if (opts.stamp) ops.push(`BT /F1 20 Tf 0 20 -20 0 20 400 Tm (${escapePdfString(opts.stamp)}) Tj ET`);
  const info =
    opts.metadataTitle === false
      ? undefined
      : opts.metadataTitle === undefined && opts.title
        ? { title: opts.title }
        : typeof opts.metadataTitle === "string"
          ? { title: opts.metadataTitle }
          : undefined;
  return document([{ content: ops.join("\n"), resources: TYPESET_FONT_RESOURCES }], info);
}
