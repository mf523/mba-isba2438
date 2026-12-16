import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const d = TEST_DATABASE_URL ? describe : describe.skip;

let prisma: PrismaClient;

beforeAll(() => {
  if (!TEST_DATABASE_URL) return;
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) });
});

afterAll(async () => {
  if (!prisma) return;
  await prisma.verificationEvent.deleteMany();
  await prisma.edge.deleteMany();
  await prisma.mapClaim.deleteMany();
  await prisma.crawlJob.deleteMany();
  await prisma.map.deleteMany();
  await prisma.claim.deleteMany();
  await prisma.paper.deleteMany();
  await prisma.creditEntry.deleteMany();
  await prisma.idempotencyRecord.deleteMany();
  await prisma.user.deleteMany();
  await prisma.$disconnect();
});

function req(method: string, path: string, opts: { deviceId?: string; body?: unknown; key?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.deviceId) headers.cookie = `claimatlas_device=${opts.deviceId}`;
  if (opts.key) headers["idempotency-key"] = opts.key;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body) } : {}),
  });
}

function ctx(id: string) {
  return { params: Promise.resolve({ id }) };
}

async function envelope(res: Response) {
  const body = await res.json();
  expect(body).toHaveProperty("error.code");
  expect(body.error).toHaveProperty("message");
  return body.error;
}

d("validation envelopes on every mutating endpoint", () => {
  afterEach(async () => {
    await prisma.idempotencyRecord.deleteMany();
    await prisma.creditEntry.deleteMany();
    vi.restoreAllMocks();
  });

  let userId: string;
  let claimId: string;
  let edgeId: string;
  let mapId: string;

  beforeAll(async () => {
    if (!TEST_DATABASE_URL) return;
    const user = await prisma.user.upsert({
      where: { email: "anon+validation@devices.claimatlas.local" },
      update: {},
      create: { email: "anon+validation@devices.claimatlas.local", isAnonymous: true },
    });
    userId = user.id;
    const paper = await prisma.paper.create({
      data: { source: "UPLOAD", ownerId: userId, title: "validation paper", fullText: "x".repeat(250), parseStatus: "OK" },
    });
    const claim = await prisma.claim.create({
      data: { paperId: paper.id, text: "validation claim", isUserAuthored: true, userId },
    });
    claimId = claim.id;
    const evidence = await prisma.paper.create({
      data: { source: "CORPUS", arxivId: "9999.00002", title: "validation evidence", fullText: "x".repeat(250), parseStatus: "OK" },
    });
    const edge = await prisma.edge.create({
      data: { claimId: claim.id, evidencePaperId: evidence.id, relation: "SUPPORTS", quote: "q", quoteNormalized: "q" },
    });
    edgeId = edge.id;
    const map = await prisma.map.create({
      data: { ownerId: userId, title: "validation map", mapClaims: { create: { claimId: claim.id, position: 0 } } },
    });
    mapId = map.id;
    void userId;
  });

  it("POST /maps with an empty body returns 422 + fieldErrors, not 500", async () => {
    const route = await import("../../src/app/api/v1/maps/route");
    const res = await route.POST(req("POST", "/api/v1/maps", { deviceId: "validation", body: {} }));
    expect(res.status).toBe(422);
    const error = await envelope(res);
    expect(error.code).toBe("UNPROCESSABLE_ENTITY");
    expect(error.fieldErrors?.title).toBeTruthy();
  });

  it("POST /maps with malformed JSON returns 400", async () => {
    const route = await import("../../src/app/api/v1/maps/route");
    const res = await route.POST(req("POST", "/api/v1/maps", { deviceId: "validation", body: "{not json" }));
    expect(res.status).toBe(400);
    const error = await envelope(res);
    expect(error.code).toBe("BAD_REQUEST");
  });

  it("POST /maps with wrong-typed fields returns 422 + fieldErrors", async () => {
    const route = await import("../../src/app/api/v1/maps/route");
    const res = await route.POST(
      req("POST", "/api/v1/maps", { deviceId: "validation", body: { title: 5, mapClaims: "nope" } }),
    );
    expect(res.status).toBe(422);
    const error = await envelope(res);
    expect(error.fieldErrors?.title).toBeTruthy();
    expect(error.fieldErrors?.mapClaims).toBeTruthy();
  });

  it("PATCH /maps/:id with an empty title returns 422", async () => {
    const route = await import("../../src/app/api/v1/maps/[id]/route");
    const res = await route.PATCH(
      req("PATCH", `/api/v1/maps/${mapId}`, { deviceId: "validation", body: { title: "" } }),
      ctx(mapId),
    );
    expect(res.status).toBe(422);
    const error = await envelope(res);
    expect(error.fieldErrors?.title).toBeTruthy();
  });

  it("POST /claims with a missing or empty text returns 422 + fieldErrors", async () => {
    const route = await import("../../src/app/api/v1/claims/route");
    for (const body of [{}, { text: "" }]) {
      const res = await route.POST(req("POST", "/api/v1/claims", { deviceId: "validation", body }));
      expect(res.status).toBe(422);
      const error = await envelope(res);
      expect(error.code).toBe("UNPROCESSABLE_ENTITY");
      expect(error.fieldErrors?.text).toBeTruthy();
    }
  });

  it("PATCH /claims/:id with an out-of-range strength returns 422", async () => {
    const route = await import("../../src/app/api/v1/claims/[id]/route");
    const res = await route.PATCH(
      req("PATCH", `/api/v1/claims/${claimId}`, { deviceId: "validation", body: { strengthScore: 999 } }),
      ctx(claimId),
    );
    expect(res.status).toBe(422);
    const error = await envelope(res);
    expect(error.fieldErrors?.strengthScore).toBeTruthy();
  });

  it("PATCH /edges/:id/verify with a missing or unknown action returns 422", async () => {
    const route = await import("../../src/app/api/v1/edges/[id]/verify/route");
    for (const body of [{}, { action: "MAYBE" }]) {
      const res = await route.PATCH(
        req("PATCH", `/api/v1/edges/${edgeId}/verify`, { deviceId: "validation", body }),
        ctx(edgeId),
      );
      expect(res.status).toBe(422);
      const error = await envelope(res);
      expect(error.fieldErrors?.action).toBeTruthy();
    }
  });

  it("POST /billing/topup with an invalid amount returns 422 and with a valid amount still requires the key", async () => {
    const route = await import("../../src/app/api/v1/billing/topup/route");
    const bad = await route.POST(req("POST", "/api/v1/billing/topup", { deviceId: "validation", body: { amountCents: 1 } }));
    expect(bad.status).toBe(422);
    const error = await envelope(bad);
    expect(error.fieldErrors?.amountCents).toBeTruthy();

    const noKey = await route.POST(
      req("POST", "/api/v1/billing/topup", { deviceId: "validation", body: { amountCents: 500 } }),
    );
    expect(noKey.status).toBe(400);
    const noKeyError = await envelope(noKey);
    expect(noKeyError.code).toBe("BAD_REQUEST");
  });

  it("a valid map create returns 201 with its server log line", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const route = await import("../../src/app/api/v1/maps/route");
    const res = await route.POST(
      req("POST", "/api/v1/maps", {
        deviceId: "validation",
        key: "validation-log-201",
        body: { title: "logged create" },
      }),
    );
    expect(res.status).toBe(201);
    expect(spy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[api\] POST \/api\/v1\/maps -> 201 \d+ms$/),
    );
  });
});
