import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { api } = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock("@/lib/client", () => ({ api }));

import { createExamplePaperMap } from "../../src/lib/example-paper-flow";
import { EXAMPLE_PAPER_TITLE } from "../../src/lib/example-paper";

const claims = [
  { id: "unranked", strengthScore: null },
  { id: "second", strengthScore: 0.8 },
  { id: "first", strengthScore: 0.9 },
  { id: "third", strengthScore: 0.5 },
];
function extracted(status: string, selected = claims) {
  return { paper: { parseStatus: "OK", parseReason: null, claims: selected, extractionJobs: [{ status }] } };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  api.mockResolvedValueOnce({ paper: { id: "uploaded", parseStatus: "OK", parseReason: null } });
});
afterEach(() => vi.useRealTimers());

describe("one-click example flow", () => {
  it("waits for extraction, selects the normal top three claims, and expands the map before returning it", async () => {
    const controller = new AbortController();
    const progress = vi.fn();
    api.mockResolvedValueOnce(extracted("RUNNING"))
      .mockResolvedValueOnce(extracted("DONE"))
      .mockResolvedValueOnce({ map: { id: "new-map" } })
      .mockResolvedValueOnce({ edgesCreated: 2 });
    const result = createExamplePaperMap(controller.signal, progress);
    await vi.advanceTimersByTimeAsync(0);
    expect(api.mock.calls.map(([url]) => url)).toEqual(["/api/v1/papers/example", "/api/v1/papers/uploaded"]);
    await vi.advanceTimersByTimeAsync(1500);
    await expect(result).resolves.toEqual({ id: "new-map" });
    expect(progress.mock.calls.flat()).toEqual(["fetching", "extracting", "building"]);
    expect(api.mock.calls.map(([url]) => url)).toEqual([
      "/api/v1/papers/example", "/api/v1/papers/uploaded", "/api/v1/papers/uploaded", "/api/v1/maps", "/api/v1/maps/new-map/expand",
    ]);
    expect(api.mock.calls[0][1]).toEqual({ method: "POST", signal: controller.signal });
    const mapRequest = api.mock.calls[3][1];
    expect(mapRequest).toMatchObject({ method: "POST", signal: controller.signal });
    expect(JSON.parse(mapRequest.body)).toEqual({
      title: EXAMPLE_PAPER_TITLE,
      mapClaims: [{ claimId: "first", position: 0 }, { claimId: "second", position: 1 }, { claimId: "third", position: 2 }],
    });
  });

  it("preserves the actionable fetch error without attempting extraction or a map", async () => {
    api.mockReset().mockRejectedValue(new Error("Could not fetch the example from arXiv. Please try again."));
    await expect(createExamplePaperMap(new AbortController().signal, vi.fn())).rejects.toThrow("Could not fetch the example from arXiv");
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("stops when the downloaded PDF cannot be parsed", async () => {
    api.mockReset().mockResolvedValue({ paper: { id: "uploaded", parseStatus: "FAILED", parseReason: "Unreadable PDF" } });
    await expect(createExamplePaperMap(new AbortController().signal, vi.fn())).rejects.toThrow("Unreadable PDF");
    expect(api).toHaveBeenCalledTimes(1);
  });

  it.each(["FAILED", "CANCELLED"])("does not build a map after extraction is %s", async (status) => {
    api.mockResolvedValueOnce(extracted(status));
    await expect(createExamplePaperMap(new AbortController().signal, vi.fn())).rejects.toThrow("Claim extraction could not finish");
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("explains when no claims were found instead of creating an empty map", async () => {
    api.mockResolvedValueOnce(extracted("DONE", []));
    await expect(createExamplePaperMap(new AbortController().signal, vi.fn())).rejects.toThrow("No claims could be extracted");
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("stops polling and map creation when the user leaves", async () => {
    const controller = new AbortController();
    api.mockResolvedValueOnce(extracted("RUNNING"));
    const result = createExamplePaperMap(controller.signal, vi.fn());
    const rejected = expect(result).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await rejected;
    await vi.advanceTimersByTimeAsync(3000);
    expect(api).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("shows an error instead of polling forever when the worker never completes", async () => {
    api.mockResolvedValue(extracted("QUEUED", []));
    const result = createExamplePaperMap(new AbortController().signal, vi.fn());
    const rejected = expect(result).rejects.toThrow("taking longer than expected");
    await vi.advanceTimersByTimeAsync(0);
    vi.setSystemTime(Date.now() + 25 * 60_000);
    await vi.advanceTimersByTimeAsync(1500);
    await rejected;
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("surfaces a map expansion failure instead of reporting a finished map", async () => {
    api.mockResolvedValueOnce(extracted("DONE"))
      .mockResolvedValueOnce({ map: { id: "new-map" } })
      .mockRejectedValueOnce(new Error("Could not build evidence"));
    await expect(createExamplePaperMap(new AbortController().signal, vi.fn())).rejects.toThrow("Could not build evidence");
  });
});
