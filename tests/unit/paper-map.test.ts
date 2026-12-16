import { beforeEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/client", () => ({ api }));
import { createPaperMap, loadPaperForMap } from "../../src/lib/paper-map";

const paper = {
  id: "saved-paper", title: "Attention Is All You Need", parseStatus: "OK", parseReason: null,
  claims: [
    { id: "second", text: "A second finding.", strengthScore: 50, isUserAuthored: false, extractionMethod: "MODEL" },
    { id: "first", text: "The central finding.", strengthScore: 80, isUserAuthored: false, extractionMethod: "MODEL" },
  ],
  extractionJobs: [{ status: "DONE", error: "An internal extraction note" }],
};
beforeEach(() => vi.resetAllMocks());

describe("reopening an uploaded paper", () => {
  it("loads the existing claims without uploading again and uses the paper title for its map", async () => {
    api.mockResolvedValueOnce({ paper })
      .mockResolvedValueOnce({ map: { id: "map" } })
      .mockResolvedValueOnce({ edgesCreated: 1 });
    const saved = await loadPaperForMap("saved-paper");
    expect(saved.ready).toBe(true);
    expect(saved.claims.map((claim) => claim.id)).toEqual(["first", "second"]);
    expect(saved).not.toHaveProperty("error");
    expect(await createPaperMap(saved.claims.map((claim) => claim.id), saved.title)).toEqual({ id: "map" });
    expect(api.mock.calls.map(([url]) => url)).toEqual(["/api/v1/papers/saved-paper", "/api/v1/maps", "/api/v1/maps/map/expand"]);
    expect(JSON.parse(api.mock.calls[1][1].body)).toMatchObject({ title: paper.title });
  });

  it("keeps waiting for an upload whose extraction is still running", async () => {
    api.mockResolvedValue({ paper: { ...paper, claims: [], extractionJobs: [{ status: "RUNNING" }] } });
    expect((await loadPaperForMap("saved-paper")).ready).toBe(false);
  });

  it("opens an older paper with saved claims and no extraction job", async () => {
    api.mockResolvedValue({ paper: { ...paper, extractionJobs: [] } });
    expect((await loadPaperForMap("saved-paper")).ready).toBe(true);
  });

  it("reports parse failures instead of leaving the picker loading forever", async () => {
    api.mockResolvedValue({ paper: { ...paper, parseStatus: "FAILED", parseReason: "The PDF could not be read." } });
    await expect(loadPaperForMap("saved-paper")).rejects.toThrow("The PDF could not be read");
  });

  it.each(["FAILED", "CANCELLED"])("reports %s extraction without exposing worker notes", async (status) => {
    api.mockResolvedValue({ paper: { ...paper, extractionJobs: [{ status, error: "Internal worker failure" }] } });
    await expect(loadPaperForMap("saved-paper")).rejects.toThrow("Claim extraction could not finish");
  });
});
