import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { runExtractionJob } from "../../src/lib/jobs/extraction-orchestrator";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const d = TEST_DATABASE_URL ? describe : describe.skip;

let prisma: PrismaClient;

beforeAll(() => {
  if (!TEST_DATABASE_URL) return;
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.OLLAMA_BASE_URL = "http://127.0.0.1:9";
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) });
});

afterAll(async () => {
  if (prisma) {
    await prisma.verificationEvent.deleteMany();
    await prisma.edge.deleteMany();
    await prisma.mapClaim.deleteMany();
    await prisma.map.deleteMany();
    await prisma.claim.deleteMany();
    await prisma.extractionJob.deleteMany();
    await prisma.paper.deleteMany();
    await prisma.creditEntry.deleteMany();
    await prisma.idempotencyRecord.deleteMany();
    await prisma.user.deleteMany();
    await prisma.$disconnect();
  }
});

function req(method: string, path: string, opts: { deviceId?: string; body?: unknown; key?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.deviceId) headers.cookie = `claimatlas_device=${opts.deviceId}`;
  if (opts.key) headers["idempotency-key"] = opts.key;
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
}

d("WO-004 backend glue", () => {
  it("extraction orchestrator turns a RUNNING job into claims + DONE", async () => {
    const text = Array.from({ length: 6 }, (_, i) => `Sentence number ${i} states that transformer attention layers improve with scale for language modeling tasks.`).join(" ");
    const paper = await prisma.paper.create({
      data: { source: "UPLOAD", title: "orchestrator paper", fullText: text, textNormalized: text, parseStatus: "OK" },
    });
    const job = await prisma.extractionJob.create({ data: { paperId: paper.id } });
    await prisma.extractionJob.update({
      where: { id: job.id },
      data: { status: "RUNNING", claimedBy: "test-worker", claimedAt: new Date(), heartbeatAt: new Date() },
    });

    await runExtractionJob(job.id, "test-worker", prisma);

    const done = await prisma.extractionJob.findUnique({ where: { id: job.id } });
    expect(done?.status).toBe("DONE");
    const claims = await prisma.claim.findMany({ where: { paperId: paper.id } });
    expect(claims.length).toBeGreaterThan(0);
    expect(claims[0].isUserAuthored).toBe(false);

    await runExtractionJob(job.id, "test-worker", prisma);
    const after = await prisma.claim.count({ where: { paperId: paper.id } });
    expect(after).toBe(claims.length);
  });

  it("creates a user-authored claim and expands a map around it", async () => {
    const claimsMod = await import("../../src/app/api/v1/claims/route");
    const created = await claimsMod.POST(req("POST", "/api/v1/claims", { deviceId: "w4", body: { text: "Attention mechanisms improve long-context reasoning." } }));
    expect(created.status).toBe(201);
    const { claim } = await created.json();
    expect(claim.isUserAuthored).toBe(true);

    await prisma.paper.create({
      data: {
        source: "CORPUS",
        arxivId: "9999.00002",
        title: "Attention mechanisms improve transformers",
        fullText: "Attention mechanisms improve context handling in large models. Attention improves reasoning across long documents in transformer architectures.",
        parseStatus: "OK",
      },
    });

    const mapsMod = await import("../../src/app/api/v1/maps/route");
    const mapRes = await mapsMod.POST(
      req("POST", "/api/v1/maps", { deviceId: "w4", body: { title: "w4 map", rootClaimId: claim.id, mapClaims: [{ claimId: claim.id, position: 0 }] } }),
    );
    const { map } = await mapRes.json();

    const expandMod = await import("../../src/app/api/v1/maps/[id]/expand/route");
    const expand = await expandMod.POST(req("POST", `/api/v1/maps/${map.id}/expand`, { deviceId: "w4", key: "w4-expand" }), { params: Promise.resolve({ id: map.id }) });
    const { edgesCreated } = await expand.json();
    expect(edgesCreated).toBeGreaterThan(0);

    const edges = await prisma.edge.findMany({ where: { claimId: claim.id }, include: { evidencePaper: true } });
    for (const edge of edges) {
      expect(edge.evidencePaper.source).toBe("CORPUS");
      expect(edge.quote.length).toBeGreaterThan(0);
      expect(edge.verifyState).toBe("UNREVIEWED");
    }
  });

  it("export returns a markdown scaffold of the map", async () => {
    const exportMod = await import("../../src/app/api/v1/maps/[id]/export/route");
    const map = await prisma.map.findFirst({ where: { title: "w4 map" }, include: { rootClaim: true } });
    const response = await exportMod.GET(req("GET", `/api/v1/maps/${map!.id}/export`, { deviceId: "w4" }), { params: Promise.resolve({ id: map!.id }) });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("attachment");
    const markdown = await response.text();
    expect(markdown).toContain("# w4 map");
    expect(markdown).toContain("## Literature review scaffold");
    expect(markdown).toContain("Attention mechanisms improve long-context reasoning.");

    await prisma.mapClaim.deleteMany({ where: { mapId: map!.id } });
    await prisma.map.delete({ where: { id: map!.id } });
  });
});
