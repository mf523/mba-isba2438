import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  claim: { findUnique: vi.fn(), update: vi.fn() },
  edge: { updateMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ getPrisma: () => prisma }));
vi.mock("@/lib/identity", () => ({ requireUser: async () => ({ id: "owner" }) }));
import { PATCH } from "../../src/app/api/v1/claims/[id]/route";

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  prisma.claim.findUnique.mockResolvedValue({ id: "claim", text: "Original claim", isUserAuthored: true, userId: "owner" });
  prisma.claim.update.mockResolvedValue({ id: "claim" });
  prisma.$transaction.mockImplementation((run) => run(prisma));
});
afterEach(() => vi.restoreAllMocks());

async function edit(body: unknown) {
  return PATCH(new Request("http://localhost/api/v1/claims/claim", { method: "PATCH", body: JSON.stringify(body) }), {
    params: Promise.resolve({ id: "claim" }),
  });
}

describe("claim edits and evidence", () => {
  it("invalidates old judgments atomically when the claim text changes", async () => {
    expect((await edit({ text: "Different claim" })).status).toBe(200);
    expect(prisma.edge.updateMany).toHaveBeenCalledWith({
      where: { claimId: "claim" },
      data: expect.objectContaining({ judgedByModel: false, relation: "RELATED", confidence: null, verifyState: "UNREVIEWED" }),
    });
  });

  it.each([{ text: "Original claim" }, { strengthScore: 50 }])("preserves judgments when the text is unchanged", async (body) => {
    expect((await edit(body)).status).toBe(200);
    expect(prisma.edge.updateMany).not.toHaveBeenCalled();
  });
});
