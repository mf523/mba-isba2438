import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/lib/http/errors";
import { EXAMPLE_PAPER_TITLE, EXAMPLE_PAPER_URL } from "../../src/lib/example-paper";

const mocks = vi.hoisted(() => ({
  prisma: { paper: { create: vi.fn() }, extractionJob: { create: vi.fn() } },
  requireUser: vi.fn(),
  getOrCreateAnonymousUser: vi.fn(),
  uploadsInLastHour: vi.fn(),
  extractText: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ getPrisma: () => mocks.prisma }));
vi.mock("@/lib/identity", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/lib/identity")>(),
  requireUser: mocks.requireUser,
  getOrCreateAnonymousUser: mocks.getOrCreateAnonymousUser,
}));
vi.mock("@/lib/ratelimit", () => ({ ANON_UPLOAD_LIMIT_PER_HOUR: 3, uploadsInLastHour: mocks.uploadsInLastHour }));
vi.mock("unpdf", () => ({ getDocumentProxy: vi.fn(), extractText: mocks.extractText }));

import { POST } from "../../src/app/api/v1/papers/example/route";
import { EXAMPLE_FETCH_ERROR } from "../../src/lib/fetch-example-paper";
import { MAX_UPLOAD_BYTES } from "../../src/lib/paper-upload";

const paperText = "The Transformer achieves better translation quality using attention alone. ".repeat(10);
const request = () => new Request("http://localhost/api/v1/papers/example", { method: "POST" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", mocks.fetch);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.requireUser.mockResolvedValue({ id: "owner", isAnonymous: false });
  mocks.uploadsInLastHour.mockResolvedValue(0);
  mocks.fetch.mockImplementation(async () => new Response("%PDF-1.4 example", { headers: { "content-type": "application/pdf" } }));
  mocks.extractText.mockResolvedValue({ text: paperText });
  mocks.prisma.paper.create.mockImplementation(async ({ data }) => ({ id: "example-upload", ...data }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("example paper upload", () => {
  it("fetches on demand and queues a normal upload owned by the current user", async () => {
    expect(mocks.fetch).not.toHaveBeenCalled();
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith(EXAMPLE_PAPER_URL, {
      cache: "no-store", headers: { accept: "application/pdf" }, signal: expect.any(AbortSignal),
    });
    expect(mocks.prisma.paper.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      source: "UPLOAD", ownerId: "owner", title: EXAMPLE_PAPER_TITLE,
      fullText: paperText, parseStatus: "OK", parseReason: null,
    }) });
    expect(mocks.prisma.extractionJob.create).toHaveBeenCalledWith({ data: { paperId: "example-upload" } });
    expect(await response.json()).toEqual({ paper: {
      id: "example-upload", title: EXAMPLE_PAPER_TITLE, parseStatus: "OK", parseReason: null, extractionQueued: true,
    } });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("bootstraps a first-time visitor and sets the cookie used for the map", async () => {
    mocks.requireUser.mockRejectedValue(new ApiError("UNAUTHORIZED", "missing device cookie"));
    mocks.getOrCreateAnonymousUser.mockResolvedValue({ id: "visitor", isAnonymous: true });
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(response.headers.get("set-cookie")).toContain("claimatlas_device=");
    expect(mocks.prisma.paper.create).toHaveBeenCalledWith({ data: expect.objectContaining({ ownerId: "visitor" }) });
  });

  it("applies the normal anonymous upload limit before fetching", async () => {
    mocks.requireUser.mockResolvedValue({ id: "visitor", isAnonymous: true });
    mocks.uploadsInLastHour.mockResolvedValue(3);
    const response = await POST(request());
    expect(response.status).toBe(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.prisma.paper.create).not.toHaveBeenCalled();
  });

  it.each(["unavailable", "network", "timeout", "html", "oversized", "oversized-stream"])(
    "returns an actionable fetch error and creates no upload when arXiv fails (%s)", async (failure) => {
      if (failure === "unavailable") mocks.fetch.mockResolvedValue(new Response("Unavailable", { status: 503 }));
      if (failure === "network") mocks.fetch.mockRejectedValue(new TypeError("fetch failed"));
      if (failure === "timeout") mocks.fetch.mockRejectedValue(new DOMException("timed out", "TimeoutError"));
      if (failure === "html") mocks.fetch.mockResolvedValue(new Response("<html>temporarily unavailable</html>"));
      if (failure === "oversized") mocks.fetch.mockResolvedValue(new Response("%PDF-1.4", { headers: { "content-length": String(MAX_UPLOAD_BYTES + 1) } }));
      if (failure === "oversized-stream") {
        let remaining = 51;
        const chunk = new Uint8Array(1024 * 1024);
        mocks.fetch.mockResolvedValue(new Response(new ReadableStream({
          pull(controller) {
            if (remaining-- > 0) controller.enqueue(chunk);
            else controller.close();
          },
        })));
      }
      const response = await POST(request());
      expect(response.status).toBe(502);
      expect(await response.json()).toEqual({ error: { code: "BAD_GATEWAY", message: EXAMPLE_FETCH_ERROR } });
      expect(mocks.prisma.paper.create).not.toHaveBeenCalled();
      expect(mocks.prisma.extractionJob.create).not.toHaveBeenCalled();
    },
  );

  it("handles an unreadable PDF just like a manual upload without queuing extraction", async () => {
    mocks.extractText.mockRejectedValue(new Error("invalid PDF"));
    const response = await POST(request());
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ paper: expect.objectContaining({
      parseStatus: "FAILED", parseReason: "could not parse PDF: invalid PDF", extractionQueued: false,
    }) });
    expect(mocks.prisma.extractionJob.create).not.toHaveBeenCalled();
  });
});
