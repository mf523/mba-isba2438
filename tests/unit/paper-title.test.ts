import { describe, expect, it, vi } from "vitest";
import { paperTitleForDisplay, titleFromPdf, titleFromText } from "../../src/lib/parse/paper-title";

type Pdf = Parameters<typeof titleFromPdf>[0];
const text = "arXiv:1706.03762v7 [cs.CL] 2 Aug 2023\nAttention Is All You Need\n\nAshish Vaswani, Noam Shazeer\nAbstract\nResearch findings follow.";
function pdf(metadata: unknown, items: unknown[] = []): Pdf {
  return {
    getMetadata: vi.fn().mockResolvedValue(metadata),
    getPage: vi.fn().mockResolvedValue({ getTextContent: async () => ({ items }) }),
  } as unknown as Pdf;
}
const item = (str: string, size: number, y: number, x = 50) => ({ str, transform: [size, 0, 0, size, x, y] });

describe("paper titles", () => {
  it("uses the real PDF metadata title instead of a download filename", async () => {
    expect(await titleFromPdf(pdf({ info: { Title: "  Attention Is All You Need  " } }), text)).toBe("Attention Is All You Need");
  });

  it("reads XMP title metadata when the Info title is missing", async () => {
    expect(await titleFromPdf(pdf({ info: {}, metadata: { get: () => "A Study of Long Context" } }), text)).toBe("A Study of Long Context");
  });

  it("uses the largest heading across multiple lines when PDF metadata is generic", async () => {
    const document = pdf({ info: { Title: "main.tex" } }, [
      item("arXiv:1234.56789", 28, 790),
      item("Attention Is", 18, 740), item("All You Need", 18, 718),
      item("Jane Doe, John Smith", 11, 680), item("Abstract", 12, 640),
      item("Findings from the paper.", 10, 620),
    ]);
    expect(await titleFromPdf(document, text)).toBe("Attention Is All You Need");
  });

  it("falls back to the text heading if metadata and layout cannot be read", async () => {
    const document = {
      getMetadata: vi.fn().mockRejectedValue(new Error("no metadata")),
      getPage: vi.fn().mockRejectedValue(new Error("no layout")),
    } as unknown as Pdf;
    expect(await titleFromPdf(document, text)).toBe("Attention Is All You Need");
  });

  it("recovers the heading of an existing upload named with an arXiv identifier", () => {
    expect(paperTitleForDisplay("1706.03762v7", text)).toBe("Attention Is All You Need");
    expect(titleFromText("Deep Learning for\nLong Documents\n\nJane Doe\nAbstract")).toBe("Deep Learning for Long Documents");
  });

  it("keeps a known title and does not invent a title from abstract prose", () => {
    expect(paperTitleForDisplay("A Known Paper Title", text)).toBe("A Known Paper Title");
    expect(titleFromText("Abstract\nThe model improves accuracy by 12 percent.")).toBeNull();
    expect(paperTitleForDisplay("scan", "")).toBe("scan");
    expect(paperTitleForDisplay("", "")).toBe("Untitled paper");
  });
});
