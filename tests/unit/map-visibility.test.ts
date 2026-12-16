import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  map: { findFirst: vi.fn() },
  claim: { findMany: vi.fn() },
  paper: { findMany: vi.fn() },
  edge: { upsert: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ getPrisma: () => prisma }));
vi.mock("@/lib/identity", () => ({ requireUser: async () => ({ id: "owner" }) }));

import { LocalOllamaProvider } from "../../src/lib/extraction/ollama";
import { mapDetailPayload } from "../../src/lib/maps";
import { GET as exportMap } from "../../src/app/api/v1/maps/[id]/export/route";
import { GET as getEdge } from "../../src/app/api/v1/edges/[id]/route";
import { POST as expandMap } from "../../src/app/api/v1/maps/[id]/expand/route";

const source = { id: "upload", title: "Attention Research", arxivId: "1706.03762" };
const evidence = { id: "corpus", title: "Transformer Research", arxivId: "1810.04805" };
const visibility = { OR: [{ source: "CORPUS" }, { ownerId: "owner" }] };
const claimVisibility = { OR: [{ paperId: null }, { paper: visibility }] };
const params = { params: Promise.resolve({ id: "map" }) };

function edge(paper = evidence) {
  return {
    id: `edge-${paper.id}`, evidencePaper: paper, relation: "SUPPORTS", quote: `Quote from ${paper.id}`,
    verificationEvents: [], verifyState: "UNREVIEWED", judgedByModel: true,
  };
}

function candidate(id: string, text: string, paper = source) {
  return { id, text, strengthScore: 90, paper, edges: [edge()] };
}

function mapFixture() {
  return {
    id: "map", title: "Research map", rootClaim: { id: "root", text: "Root claim" }, crawlJobs: [],
    mapClaims: [{
      claimId: "on-map", position: 0,
      claim: { ...candidate("on-map", "Already on map"), edges: [edge(source), edge()] },
    }],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  prisma.map.findFirst.mockResolvedValue(mapFixture());
  prisma.claim.findMany.mockResolvedValue([]);
  prisma.edge.upsert.mockResolvedValue({ id: "new-edge" });
  prisma.edge.updateMany.mockResolvedValue({ count: 1 });
  vi.spyOn(LocalOllamaProvider.prototype, "judgeEvidence").mockRejectedValue(new Error("offline"));
});
afterEach(() => vi.restoreAllMocks());

describe("map and tray visibility", () => {
  it("scopes map claims, evidence, and tray candidates to readable papers", async () => {
    const { map } = await mapDetailPayload("map", "owner");
    const query = prisma.map.findFirst.mock.calls[0][0];
    expect(query.where).toEqual({ id: "map", ownerId: "owner" });
    expect(query.include.rootClaim.where).toEqual(claimVisibility);
    expect(query.include.mapClaims.where).toEqual({ claim: claimVisibility });
    expect(query.include.mapClaims.include.claim.include.edges.where).toEqual({
      deletedAt: null, evidencePaper: visibility,
    });
    expect(prisma.claim.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        isUserAuthored: false, paper: visibility, mapClaims: { none: { mapId: "map" } },
      }),
    }));
    expect(map.mapClaims[0].claim.edges).toEqual([edge()]);
    expect(map.mapClaims[0].claim).not.toHaveProperty("paper");
  });

  it("deduplicates tray text against the map, root, and other suggestions", async () => {
    prisma.claim.findMany.mockResolvedValue([
      candidate("already", "  ALREADY   ON MAP  "),
      candidate("root-copy", "Root claim"),
      candidate("first", "Another finding"),
      candidate("copy", "another\nfinding"),
      { ...candidate("self-only", "Self-citation"), edges: [edge(source)] },
      candidate("second", "A different finding"),
    ]);
    const { tray } = await mapDetailPayload("map", "owner");
    expect(tray.map((claim) => claim.id)).toEqual(["first", "second"]);
  });

  it("fills ten distinct slots even when an entire query batch contains duplicates", async () => {
    prisma.claim.findMany
      .mockResolvedValueOnce(Array.from({ length: 50 }, (_, i) => candidate(`duplicate-${i}`, "Already on map")))
      .mockResolvedValueOnce(Array.from({ length: 12 }, (_, i) => candidate(`fresh-${i}`, `Finding ${i}`)));
    const { tray } = await mapDetailPayload("map", "owner");
    expect(tray).toHaveLength(10);
    expect(tray.map((claim) => claim.id)).toEqual(Array.from({ length: 10 }, (_, i) => `fresh-${i}`));
    expect(prisma.claim.findMany.mock.calls[1][0]).toMatchObject({ cursor: { id: "duplicate-49" }, skip: 1 });
  });

  it("does not query the tray for a missing or foreign map", async () => {
    prisma.map.findFirst.mockResolvedValue(null);
    await expect(mapDetailPayload("foreign", "owner")).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(prisma.claim.findMany).not.toHaveBeenCalled();
  });

  it("omits stored self-citations from Markdown exports", async () => {
    const response = await exportMap(new Request("http://localhost/api/v1/maps/map/export"), params);
    expect(response.status).toBe(200);
    const markdown = await response.text();
    expect(markdown).toContain("Quote from corpus");
    expect(markdown).not.toContain("Quote from upload");
  });

  it("omits internal claim and seed notes from exported maps", async () => {
    const map = mapFixture();
    Object.assign(map.mapClaims[0].claim, { isUserAuthored: false, extractionMethod: "SENTENCE" });
    Object.assign(map.mapClaims[0].claim.edges[1], {
      judgedByModel: false, gateExplanation: "Seeded sample edge; hand-authored, not LLM-produced.",
    });
    prisma.map.findFirst.mockResolvedValue(map);
    const response = await exportMap(new Request("http://localhost/api/v1/maps/map/export"), params);
    const markdown = await response.text();
    expect(markdown).not.toMatch(/Sentence candidate|Seeded sample edge|hand-authored|LLM-produced/i);
    expect(markdown).toContain("Support or contradiction has not been established");
  });

  it("does not expose a self-citation through the direct edge endpoint", async () => {
    prisma.edge.findFirst.mockResolvedValue({ ...edge(source), claim: candidate("claim", "Finding") });
    const response = await getEdge(new Request("http://localhost/api/v1/edges/self"), {
      params: Promise.resolve({ id: "self" }),
    });
    expect(response.status).toBe(404);
    expect(prisma.edge.findFirst.mock.calls[0][0].where).toMatchObject({
      evidencePaper: visibility, claim: claimVisibility,
    });
  });
});

describe("evidence expansion", () => {
  it("skips the source paper and corpus copies before ranking evidence", async () => {
    prisma.claim.findMany.mockResolvedValue([{ ...candidate("claim", "Attention transformer research improves learning"), paperId: source.id, edges: [] }]);
    prisma.paper.findMany.mockResolvedValue([
      source,
      { ...source, id: "title-copy", arxivId: null, title: "ATTENTION research.pdf" },
      { ...source, id: "arxiv-copy", arxivId: "1706.03762v3", title: "Attention transformer learning" },
      { ...evidence, textNormalized: "Attention transformer research improves learning." },
    ]);
    const response = await expandMap(new Request("http://localhost/api/v1/maps/map/expand", { method: "POST" }), params);
    expect(await response.json()).toEqual({ edgesCreated: 1 });
    expect(prisma.edge.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.edge.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ claimId: "claim", evidencePaperId: evidence.id, relation: "RELATED", judgedByModel: false, confidence: null }),
    }));
  });

  it("still finds corpus evidence when starting from a user's claim", async () => {
    prisma.claim.findMany.mockResolvedValue([{ id: "root", text: "Attention transformer research", paperId: null, paper: null, edges: [] }]);
    prisma.paper.findMany.mockResolvedValue([{ ...source, textNormalized: "Attention transformer research." }]);
    const response = await expandMap(new Request("http://localhost/api/v1/maps/map/expand", { method: "POST" }), params);
    expect(await response.json()).toEqual({ edgesCreated: 1 });
    expect(prisma.edge.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({ claimId: "root", evidencePaperId: source.id, relation: "RELATED" }),
    }));
  });
});

describe("semantic evidence persistence", () => {
  it("keeps supporting/contradicting judgments and drops an existing unrelated link", async () => {
    prisma.claim.findMany.mockResolvedValue([{
      id: "claim", text: "Attention transformer research", paper: null,
      edges: [{ id: "old", evidencePaperId: "unrelated", judgedByModel: false, deletedAt: null }],
    }]);
    prisma.paper.findMany.mockResolvedValue(["support", "contradict", "unrelated"].map((id) => ({
      id, title: `Attention transformer research ${id}`, arxivId: null, fullText: "Attention transformer research.", textNormalized: null,
    })));
    vi.mocked(LocalOllamaProvider.prototype.judgeEvidence).mockResolvedValue([
      { id: "claim:support", relation: "SUPPORTS", quote: "Attention transformer research.", explanation: "Supports the claim." },
      { id: "claim:contradict", relation: "CONTRADICTS", quote: "Attention transformer research.", explanation: "Contradicts the claim." },
      { id: "claim:unrelated", relation: "UNRELATED", quote: "", explanation: "Does not address the claim." },
    ]);
    const response = await expandMap(new Request("http://localhost/api/v1/maps/map/expand", { method: "POST" }), params);
    expect(await response.json()).toEqual({ edgesCreated: 2 });
    expect(prisma.edge.upsert.mock.calls.map(([input]) => input.create.relation)).toEqual(["SUPPORTS", "CONTRADICTS"]);
    for (const [input] of prisma.edge.upsert.mock.calls) {
      expect(input.create.judgedByModel).toBe(true);
      expect(input.update.verifyState).toBe("UNREVIEWED");
    }
    expect(prisma.edge.updateMany).toHaveBeenCalledWith({
      where: { claimId: "claim", evidencePaperId: "unrelated" },
      data: { deletedAt: expect.any(Date), judgedByModel: true },
    });
  });

  it("removes an existing ungrounded link while saving the other valid judgments", async () => {
    prisma.claim.findMany.mockResolvedValue([{
      id: "claim", text: "Attention transformer research", paper: null,
      edges: [{ id: "old", evidencePaperId: "ungrounded", judgedByModel: false, deletedAt: null }],
    }]);
    prisma.paper.findMany.mockResolvedValue(["grounded", "ungrounded"].map((id) => ({
      id, title: `Attention transformer research ${id}`, arxivId: null, fullText: "Attention transformer research.", textNormalized: null,
    })));
    vi.mocked(LocalOllamaProvider.prototype.judgeEvidence).mockResolvedValue([
      { id: "claim:grounded", relation: "SUPPORTS", quote: "Attention transformer research.", explanation: "Supports the claim." },
    ]);
    const response = await expandMap(new Request("http://localhost/api/v1/maps/map/expand", { method: "POST" }), params);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ edgesCreated: 1 });
    expect(prisma.edge.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.edge.upsert.mock.calls[0][0].create).toMatchObject({ evidencePaperId: "grounded", relation: "SUPPORTS" });
    expect(prisma.edge.updateMany).toHaveBeenCalledWith({
      where: { claimId: "claim", evidencePaperId: "ungrounded" },
      data: { deletedAt: expect.any(Date), judgedByModel: true },
    });
  });

  it("does not rejudge an existing model-assessed link or duplicate it", async () => {
    prisma.claim.findMany.mockResolvedValue([{
      id: "claim", text: "Attention transformer research", paper: null,
      edges: [{ id: "known", evidencePaperId: evidence.id, judgedByModel: true, deletedAt: null }],
    }]);
    prisma.paper.findMany.mockResolvedValue([{ ...evidence, fullText: "Attention transformer research.", textNormalized: null }]);
    const response = await expandMap(new Request("http://localhost/api/v1/maps/map/expand", { method: "POST" }), params);
    expect(await response.json()).toEqual({ edgesCreated: 0 });
    expect(LocalOllamaProvider.prototype.judgeEvidence).not.toHaveBeenCalled();
    expect(prisma.edge.upsert).not.toHaveBeenCalled();
  });
});
