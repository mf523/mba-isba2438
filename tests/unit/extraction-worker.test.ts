import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client";
import { runExtractionJob, EXTRACTION_FALLBACK_NOTICE } from "../../src/lib/jobs/extraction-orchestrator";
import type { ExtractionResult } from "../../src/lib/extraction/schema";

const text = "Attention mechanisms replace recurrence in transformer models. Bidirectional context improves language understanding across tasks. Experiments demonstrate improvements on multiple language benchmarks.";
const prisma = {
  extractionJob: { findUnique: vi.fn(), updateMany: vi.fn() },
  claim: { findMany: vi.fn(), createMany: vi.fn(), updateMany: vi.fn() },
  creditEntry: { create: vi.fn(), count: vi.fn() },
};
const client = prisma as unknown as PrismaClient;
const extracted: ExtractionResult = {
  method: "MODEL", relations: [], claims: [{ text: "Attention replaces recurrence.", supportingQuotes: [text.split(". ")[0]], strengthScore: null }],
};

beforeEach(() => {
  vi.resetAllMocks();
  prisma.extractionJob.findUnique.mockResolvedValue({
    id: "job", status: "RUNNING", claimedBy: "worker",
    paper: { id: "paper", title: "Study", arxivId: null, textNormalized: text, owner: { id: "anonymous", isAnonymous: true, plan: "FREE" } },
  });
  prisma.claim.findMany.mockResolvedValue([]);
  prisma.extractionJob.updateMany.mockResolvedValue({ count: 1 });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("extraction worker", () => {
  it("persists real model claims for an anonymous owner without consuming trial grants", async () => {
    await runExtractionJob("job", "worker", client, { name: "test-model", extract: async () => extracted });
    expect(prisma.claim.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ extractionMethod: "MODEL", text: extracted.claims[0].text })] });
    expect(prisma.creditEntry.create).not.toHaveBeenCalled();
    expect(prisma.creditEntry.count).not.toHaveBeenCalled();
    expect(prisma.extractionJob.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { status: "DONE", error: null } }));
  });

  it("marks offline sentence candidates honestly and never invents strength scores", async () => {
    await runExtractionJob("job", "worker", client, { name: "offline", extract: async () => { throw new Error("unreachable"); } });
    const rows = prisma.claim.createMany.mock.calls[0][0].data;
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row).toMatchObject({ extractionMethod: "SENTENCE", strengthScore: null });
    expect(prisma.extractionJob.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({ data: { status: "DONE", error: EXTRACTION_FALLBACK_NOTICE } }));
  });

  it("keeps the job lease alive throughout long model calls and clears its timer", async () => {
    vi.useFakeTimers();
    const job = runExtractionJob("job", "worker", client, {
      name: "slow-model",
      extract: () => new Promise((resolve) => setTimeout(() => resolve(extracted), 45_000)),
    });
    await vi.advanceTimersByTimeAsync(40_000);
    expect(prisma.extractionJob.updateMany).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(5_000);
    await job;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not create duplicate claims from a repeated model response", async () => {
    await runExtractionJob("job", "worker", client, { name: "test-model", extract: async () => ({ ...extracted, claims: [...extracted.claims, ...extracted.claims] }) });
    expect(prisma.claim.createMany.mock.calls[0][0].data).toHaveLength(1);
  });
});
