import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { MockProvider } from "../../src/lib/extraction/mock";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const d = TEST_DATABASE_URL ? describe : describe.skip;

let prisma: PrismaClient;

beforeAll(() => {
  if (!TEST_DATABASE_URL) return;
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  delete process.env.OLLAMA_API_KEY;
  process.env.AUTH_SECRET = "test-secret-for-entitlements-suite";
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) });
});

afterAll(async () => {
  if (!prisma) return;
  await prisma.verificationEvent.deleteMany();
  await prisma.edge.deleteMany();
  await prisma.mapClaim.deleteMany();
  await prisma.crawlJob.deleteMany();
  await prisma.map.deleteMany();
  await prisma.extractionJob.deleteMany();
  await prisma.claim.deleteMany();
  await prisma.paper.deleteMany();
  await prisma.creditEntry.deleteMany();
  await prisma.idempotencyRecord.deleteMany();
  await prisma.user.deleteMany();
  await prisma.$disconnect();
});

async function seededUser(plan: "FREE" | "PAYG" | "PRO", isAnonymous: boolean, suffix: string) {
  return prisma.user.create({
    data: {
      email: isAnonymous ? `anon+${suffix}@devices.claimatlas.local` : `${suffix}@example.edu`,
      plan,
      isAnonymous,
    },
  });
}

async function paperWithJob(ownerId: string | null, suffix: string) {
  const paper = await prisma.paper.create({
    data: {
      source: "UPLOAD",
      ownerId,
      title: `trial-${suffix}`,
      fullText: "Attention mechanisms replace recurrence in modern transformer models.",
      textNormalized:
        "Attention mechanisms replace recurrence in modern transformer models. Transformer training converges faster than recurrent baselines on large corpora. Experiments demonstrate state of the art machine translation quality improvements.",
      parseStatus: "OK",
    },
  });
  const job = await prisma.extractionJob.create({
    data: { paperId: paper.id, status: "RUNNING", claimedBy: "worker-test", claimedAt: new Date(), heartbeatAt: new Date() },
  });
  return { paper, job };
}

d("entitlements in the extraction pipeline", () => {
  it("anonymous owner: sentence fallback completes without a trial grant", async () => {
    const user = await seededUser("FREE", true, "anon-trial-check");
    const { job } = await paperWithJob(user.id, "anon");
    const { runExtractionJob } = await import("../../src/lib/jobs/extraction-orchestrator");
    await runExtractionJob(job.id, "worker-test", prisma, new MockProvider());
    await expect(prisma.extractionJob.findUniqueOrThrow({ where: { id: job.id } })).resolves.toMatchObject({ status: "DONE" });
    expect(await prisma.creditEntry.count({ where: { userId: user.id, kind: "GRANT" } })).toBe(0);
    expect(await prisma.claim.count({ where: { paperId: job.paperId } })).toBe(3);
  });

  it("registered FREE: all extractions complete without trial charges or a downgrade", async () => {
    const user = await seededUser("FREE", false, "trial-user");
    const { runExtractionJob } = await import("../../src/lib/jobs/extraction-orchestrator");
    process.env.OLLAMA_API_KEY = "test-key-trial-suite";
    try {
      for (let i = 1; i <= 6; i += 1) {
        const { job } = await paperWithJob(user.id, `trial-${i}`);
        await runExtractionJob(job.id, "worker-test", undefined, new MockProvider());
        await expect(prisma.extractionJob.findUniqueOrThrow({ where: { id: job.id } })).resolves.toMatchObject({ status: "DONE" });
        const grants = await prisma.creditEntry.count({ where: { userId: user.id, kind: "GRANT" } });
        expect(grants).toBe(0);
      }
    } finally {
      delete process.env.OLLAMA_API_KEY;
    }
    const { GET: sessionGet } = await import("../../src/app/api/v1/session/route");
    const { sessionTokenFor } = await import("../../src/lib/identity");
    const response = await sessionGet(
      new Request("http://localhost:3000/api/v1/session", {
        headers: { cookie: `claimatlas_session=${sessionTokenFor(user.id)}` },
      }),
    );
    const body = await response.json();
    expect(body.trialRemaining).toBeNull();
  });

  it("PAID owner: extraction never charges a GRANT", async () => {
    const user = await seededUser("PRO", false, "paid-user");
    const { job } = await paperWithJob(user.id, "paid");
    const { runExtractionJob } = await import("../../src/lib/jobs/extraction-orchestrator");
    await runExtractionJob(job.id, "worker-test", prisma, new MockProvider());
    await expect(prisma.extractionJob.findUniqueOrThrow({ where: { id: job.id } })).resolves.toMatchObject({ status: "DONE" });
    expect(await prisma.creditEntry.count({ where: { userId: user.id, kind: "GRANT" } })).toBe(0);
  });
});
