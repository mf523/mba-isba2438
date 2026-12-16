import type { getDocumentProxy } from "unpdf";
import { normalizeText } from "./normalize";

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;
const FRONT_MATTER = /^(?:arxiv\b|\d{4}\.\d{4,5}(?:v\d+)?\b|preprint\b|submitted\b|published\b|under review\b|copyright\b|©|https?:\/\/|\[\w+\.[\w.]+\]|\d{1,2}\s+\w+\s+\d{4}$)/i;

function usableTitle(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const title = normalizeText(value).replace(/[∗*†‡]+$/, "").trim();
  if (title.length < 3 || title.length > 500 || !/\p{L}/u.test(title)) return null;
  if (/^(?:untitled(?: document)?|title(?: of (?:the )?paper)?|document|paper|main|manuscript|template|abstract)$/i.test(title)) return null;
  if (FRONT_MATTER.test(title) || /\.(?:pdf|tex|docx?)$/i.test(title) || /^Microsoft Word\b/i.test(title)) return null;
  return title;
}

export function titleFromText(text: string): string | null {
  const parts: string[] = [];
  for (const raw of text.slice(0, 4000).split(/\r?\n/).slice(0, 30)) {
    const line = raw.trim();
    if (!line) {
      if (parts.length) break;
      continue;
    }
    if (/^(?:abstract\b|\d*\s*introduction\b)/i.test(line)) break;
    if (FRONT_MATTER.test(line)) continue;
    if (parts.length && /@|\b(?:university|institute|department)\b|[,†‡∗*]/i.test(line)) break;
    if (line.length > 200 || /[.!?]$/.test(line)) break;
    if (!usableTitle(line)) continue;
    parts.push(line);
    if (parts.length === 3) break;
  }
  return usableTitle(parts.join(" "));
}

export function paperTitleForDisplay(title: string | null, fullText: string): string {
  const stored = usableTitle(title);
  if (stored && /\s/.test(stored)) return stored;
  return titleFromText(fullText) ?? stored ?? (title?.trim() || "Untitled paper");
}

export async function titleFromPdf(pdf: PdfDocument, text: string): Promise<string | null> {
  try {
    const { info, metadata } = await pdf.getMetadata();
    const title = usableTitle((info as { Title?: unknown })?.Title) ?? usableTitle(metadata?.get("dc:title"));
    if (title) return title;
  } catch {
    // PDFs may omit their metadata dictionary.
  }
  try {
    const page = await pdf.getPage(1);
    const content = await page.getTextContent();
    const lines: { y: number; size: number; parts: { x: number; text: string }[] }[] = [];
    for (const item of content.items) {
      if (!("str" in item) || !item.str.trim() || Math.abs(item.transform[1]) > 0.1) continue;
      const size = Math.abs(item.transform[3]);
      const y = item.transform[5];
      let line = lines.find((candidate) => Math.abs(candidate.y - y) < Math.max(2, size * 0.25));
      if (!line) {
        line = { y, size, parts: [] };
        lines.push(line);
      }
      line.size = Math.max(line.size, size);
      line.parts.push({ x: item.transform[4], text: item.str });
    }
    const ordered = lines.sort((a, b) => b.y - a.y).map((line) => ({
      ...line, text: line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" "),
    }));
    const abstract = ordered.findIndex((line) => /^abstract\b/i.test(line.text));
    const candidates = ordered.slice(0, abstract < 0 ? 15 : abstract).filter((line) => usableTitle(line.text));
    const largest = Math.max(...candidates.map((line) => line.size));
    const heading = candidates.filter((line) => line.size >= largest * 0.9);
    if (largest >= 12 && heading.length > 0) {
      const contiguous = [heading[0]];
      for (const line of heading.slice(1, 4)) {
        if (contiguous[contiguous.length - 1].y - line.y > largest * 2) break;
        contiguous.push(line);
      }
      const title = usableTitle(contiguous.map((line) => line.text).join(" "));
      if (title) return title;
    }
  } catch {
    // Plain extracted text still provides a title when layout is unavailable.
  }
  return titleFromText(text);
}
