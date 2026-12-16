import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/lib/http/errors";

const mocks = vi.hoisted(() => ({
  prisma: {
    paper: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    extractionJob: { create: vi.fn() },
  },
  requireUser: vi.fn(),
  getOrCreateAnonymousUser: vi.fn(),
  uploadsInLastHour: vi.fn(),
  getDocumentProxy: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ getPrisma: () => mocks.prisma }));
vi.mock("@/lib/identity", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../src/lib/identity")>(),
  requireUser: mocks.requireUser,
  getOrCreateAnonymousUser: mocks.getOrCreateAnonymousUser,
}));
vi.mock("@/lib/ratelimit", () => ({
  ANON_UPLOAD_LIMIT_PER_HOUR: 3,
  uploadsInLastHour: mocks.uploadsInLastHour,
}));
vi.mock("unpdf", () => ({
  getDocumentProxy: mocks.getDocumentProxy,
  extractText: async () => ({ text: "Research evidence supports this finding. ".repeat(10) }),
}));

import { GET, POST } from "../../src/app/api/v1/papers/route";
import { GET as getPaper } from "../../src/app/api/v1/papers/[id]/route";

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.requireUser.mockResolvedValue({ id: "owner", isAnonymous: false });
  mocks.prisma.paper.findMany.mockResolvedValue([]);
  mocks.prisma.paper.create.mockResolvedValue({ id: "new-paper", parseStatus: "OK" });
  mocks.uploadsInLastHour.mockResolvedValue(0);
});
afterEach(() => vi.restoreAllMocks());

const visibility = { OR: [{ source: "CORPUS" }, { ownerId: "owner" }] };

function uploadRequest() {
  const body = new FormData();
  body.append("file", new File(["pdf"], "research.pdf", { type: "application/pdf" }));
  return new Request("http://localhost/api/v1/papers", { method: "POST", body });
}

describe("paper visibility", () => {
  it.each(["", "?source=UPLOAD", "?source=CORPUS", "?source=unknown"])(
    "restricts paper listings to shared papers and the current owner (%s)",
    async (query) => {
      const response = await GET(new Request(`http://localhost/api/v1/papers${query}`));
      expect(response.status).toBe(200);
      expect(mocks.prisma.paper.findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining(visibility),
      }));
      expect(response.headers.get("cache-control")).toBe("no-store");
    },
  );

  it("keeps failed uploads visible to their owner and scopes pagination", async () => {
    await GET(new Request("http://localhost/api/v1/papers?source=UPLOAD&limit=1&cursor=previous"));
    const query = mocks.prisma.paper.findMany.mock.calls[0][0];
    expect(query.where).toMatchObject({ ...visibility, source: "UPLOAD" });
    expect(query.where.parseStatus).toBeUndefined();
    expect(query).toMatchObject({ take: 1, cursor: { id: "previous" }, skip: 1 });
  });

  it("returns 404 when a paper is missing or outside the reader's visibility", async () => {
    mocks.prisma.paper.findFirst.mockResolvedValue(null);
    const response = await getPaper(new Request("http://localhost/api/v1/papers/foreign"), {
      params: Promise.resolve({ id: "foreign" }),
    });
    expect(response.status).toBe(404);
    expect(mocks.prisma.paper.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "foreign", ...visibility },
    }));
  });

  it("assigns uploads to the authenticated user", async () => {
    const response = await POST(uploadRequest());
    expect(response.status).toBe(201);
    expect(mocks.getOrCreateAnonymousUser).not.toHaveBeenCalled();
    expect(mocks.prisma.paper.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ ownerId: "owner", source: "UPLOAD" }),
    }));
  });

  it("stores the PDF title instead of its upload filename", async () => {
    mocks.getDocumentProxy.mockResolvedValue({ getMetadata: async () => ({ info: { Title: "Attention Is All You Need" } }) });
    await POST(uploadRequest());
    expect(mocks.prisma.paper.create).toHaveBeenCalledWith({ data: expect.objectContaining({ title: "Attention Is All You Need" }) });
  });

  it("returns real headings for older uploads without exposing their full text in the list", async () => {
    mocks.prisma.paper.findMany.mockResolvedValue([{
      id: "saved", title: "1706.03762", source: "UPLOAD", parseStatus: "OK",
      fullText: "Attention Is All You Need\n\nAuthors\nAbstract\nResearch findings follow.",
    }]);
    const response = await GET(new Request("http://localhost/api/v1/papers?source=UPLOAD"));
    const { items } = await response.json();
    expect(items[0].title).toBe("Attention Is All You Need");
    expect(items[0]).not.toHaveProperty("fullText");
  });

  it("reopens an owned upload with its title, saved claims and extraction state", async () => {
    mocks.prisma.paper.findFirst.mockResolvedValue({
      id: "saved", title: "1706.03762", source: "UPLOAD", parseStatus: "OK",
      fullText: "Attention Is All You Need\n\nAuthors\nAbstract", claims: [{ id: "claim" }], extractionJobs: [{ status: "DONE" }],
    });
    const response = await getPaper(new Request("http://localhost/api/v1/papers/saved"), { params: Promise.resolve({ id: "saved" }) });
    expect(await response.json()).toEqual({ paper: expect.objectContaining({
      title: "Attention Is All You Need", claims: [{ id: "claim" }], extractionJobs: [{ status: "DONE" }],
    }) });
  });

  it("still bootstraps a new anonymous uploader", async () => {
    mocks.requireUser.mockRejectedValue(new ApiError("UNAUTHORIZED", "missing device cookie"));
    mocks.getOrCreateAnonymousUser.mockResolvedValue({ id: "anonymous", isAnonymous: true });
    const response = await POST(uploadRequest());
    expect(response.status).toBe(201);
    expect(response.headers.get("set-cookie")).toContain("claimatlas_device=");
    expect(mocks.prisma.paper.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ ownerId: "anonymous" }),
    }));
  });

  it("does not turn authentication failures into anonymous uploads", async () => {
    mocks.requireUser.mockRejectedValue(new ApiError("INTERNAL", "session failed"));
    const response = await POST(uploadRequest());
    expect(response.status).toBe(500);
    expect(mocks.getOrCreateAnonymousUser).not.toHaveBeenCalled();
    expect(mocks.prisma.paper.create).not.toHaveBeenCalled();
  });
});
