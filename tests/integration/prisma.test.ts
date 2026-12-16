import { PrismaClient } from "../../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

const d = TEST_DATABASE_URL ? describe : describe.skip;

let prisma: PrismaClient;

beforeAll(() => {
  if (!TEST_DATABASE_URL) return;
  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }),
  });
});

afterAll(async () => {
  if (prisma) await prisma.$disconnect();
});

d("prisma + postgres (compose test profile)", () => {
  afterEach(async () => {
    await prisma.verificationEvent.deleteMany();
    await prisma.creditEntry.deleteMany();
    await prisma.crawlJob.deleteMany();
    await prisma.mapClaim.deleteMany();
    await prisma.map.deleteMany();
    await prisma.edge.deleteMany();
    await prisma.claim.deleteMany();
    await prisma.extractionJob.deleteMany();
    await prisma.paper.deleteMany();
    await prisma.user.deleteMany();
  });

  it("creates and reads a user through prisma", async () => {
    const user = await prisma.user.create({
      data: { email: "int@example.com", plan: "PRO", creditBalance: 100 },
    });
    const found = await prisma.user.findUnique({ where: { email: "int@example.com" } });
    expect(found?.id).toBe(user.id);
  });

  it("keeps related data consistent on create", async () => {
    const user = await prisma.user.create({ data: { email: "rel@example.com" } });
    const paper = await prisma.paper.create({
      data: { source: "CORPUS", arxivId: "0000.00001", title: "t", fullText: "x", parseStatus: "OK" },
    });
    const claim = await prisma.claim.create({ data: { paperId: paper.id, text: "c" } });
    const map = await prisma.map.create({
      data: {
        ownerId: user.id,
        title: "m",
        mapClaims: { create: { claimId: claim.id, position: 0 } },
      },
      include: { mapClaims: true },
    });
    expect(map.mapClaims).toHaveLength(1);
    await expect(prisma.mapClaim.count()).resolves.toBe(1);
  });

  it("rejects duplicate unique keys instead of writing invalid state", async () => {
    await prisma.user.create({ data: { email: "dup@example.com" } });
    await expect(
      prisma.user.create({ data: { email: "dup@example.com" } }),
    ).rejects.toThrow();
    await expect(prisma.user.count({ where: { email: "dup@example.com" } })).resolves.toBe(1);
  });
});
