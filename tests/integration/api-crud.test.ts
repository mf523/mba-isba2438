import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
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
  await prisma.extractionJob.deleteMany();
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
  return new Request(`http://localhost:3000${path}`, {
    method,
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });
}

let userId: string;
let paperId: string;
let claimId: string;
let edgeId: string;
let mapId: string;

beforeAll(async () => {
  if (!TEST_DATABASE_URL) return;
  const user = await prisma.user.upsert({
    where: { email: "anon+crud@devices.claimatlas.local" },
    update: {},
    create: { email: "anon+crud@devices.claimatlas.local", isAnonymous: true },
  });
  userId = user.id;
  const paper = await prisma.paper.create({
    data: { source: "UPLOAD", ownerId: userId, title: "crud test paper", fullText: "x".repeat(250), parseStatus: "OK" },
  });
  paperId = paper.id;
  const claim = await prisma.claim.create({ data: { paperId, text: "crud claim", isUserAuthored: true, userId } });
  claimId = claim.id;
  const evidence = await prisma.paper.create({
    data: { source: "CORPUS", arxivId: "9999.00001", title: "evidence", fullText: "x".repeat(250), parseStatus: "OK" },
  });
  const edge = await prisma.edge.create({
    data: { claimId: claim.id, evidencePaperId: evidence.id, relation: "SUPPORTS", quote: "q", quoteNormalized: "q" },
  });
  edgeId = edge.id;
  const map = await prisma.map.create({
    data: { ownerId: userId, title: "crud map", mapClaims: { create: { claimId: claim.id, position: 0 } } },
  });
  mapId = map.id;
});

d("WO-003 CRUD API surface", () => {
  afterEach(async () => {
    await prisma.idempotencyRecord.deleteMany();
    await prisma.verificationEvent.deleteMany();
    await prisma.creditEntry.deleteMany();
  });

  it("401s everything without a device cookie", async () => {
    const papers = await import("../../src/app/api/v1/papers/route");
    expect((await papers.GET(req("GET", "/api/v1/papers"))).status).toBe(401);
    const maps = await import("../../src/app/api/v1/maps/route");
    expect((await maps.GET(req("GET", "/api/v1/maps"))).status).toBe(401);
  });

  it("lists papers with cursor pagination", async () => {
    const route = await import("../../src/app/api/v1/papers/route");
    const p1 = await (route.GET(req("GET", "/api/v1/papers?limit=1", { deviceId: "crud" })) as Promise<Response>);
    const j1 = await p1.json();
    expect(j1.items).toHaveLength(1);
    expect(j1.nextCursor).toBeTruthy();
    const p2 = await (route.GET(req("GET", `/api/v1/papers?limit=1&cursor=${j1.nextCursor}`, { deviceId: "crud" })) as Promise<Response>);
    const j2 = await p2.json();
    expect(j2.items[0].id).not.toBe(j1.items[0].id);
  });

  it("returns one query plan with multi-model data for GET /maps/:id (func 3.4)", async () => {
    const handler = (await import("../../src/app/api/v1/maps/[id]/route")).GET;
    const response = await handler(req("GET", `/api/v1/maps/${mapId}`, { deviceId: "crud" }), { params: Promise.resolve({ id: mapId }) });
    expect(response.status).toBe(200);
    const { map } = await response.json();
    expect(map.ownerId).toBe(userId);
    expect(map.rootClaim).toBeNull();
    expect(map.mapClaims).toHaveLength(1);
    const mc = map.mapClaims[0];
    expect(mc.claim.text).toBe("crud claim");
    expect(mc.claim.edges).toHaveLength(1);
    expect(mc.claim.edges[0].evidencePaper.arxivId).toBe("9999.00001");
    expect(Array.isArray(mc.claim.edges[0].verificationEvents)).toBe(true);
  });

  it("404s a foreign or missing map, PATCHes map (claims replace) and DELETEs it", async () => {
    const mod = await import("../../src/app/api/v1/maps/[id]/route");
    expect((await mod.GET(req("GET", "/api/v1/maps/nope", { deviceId: "crud" }), { params: Promise.resolve({ id: "nope" }) })).status).toBe(404);

    const other = await prisma.user.create({ data: { email: "other@example.com" } });
    const foreignMap = await prisma.map.create({ data: { ownerId: other.id, title: "foreign" } });
    expect((await mod.GET(req("GET", `/api/v1/maps/${foreignMap.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: foreignMap.id }) })).status).toBe(404);

    const patch = await mod.PATCH(req("PATCH", `/api/v1/maps/${mapId}`, { deviceId: "crud", body: { title: "renamed", mapClaims: [] } }), { params: Promise.resolve({ id: mapId }) });
    expect(patch.status).toBe(200);
    const { map } = await patch.json();
    expect(map.title).toBe("renamed");
    expect(map.mapClaims).toHaveLength(0);

    expect((await mod.DELETE(req("DELETE", `/api/v1/maps/${mapId}`, { deviceId: "crud", key: "del-map" }), { params: Promise.resolve({ id: mapId }) })).status).toBe(200);
    expect(await prisma.map.count({ where: { id: mapId } })).toBe(0);
  });

  it("edits and deletes only user-authored claims", async () => {
    const mod = await import("../../src/app/api/v1/claims/[id]/route");
    const extracted = await prisma.claim.create({ data: { paperId, text: "extracted claim" } });

    expect((await mod.PATCH(req("PATCH", `/api/v1/claims/${extracted.id}`, { deviceId: "crud", body: { text: "hijack" } }), { params: Promise.resolve({ id: extracted.id }) })).status).toBe(403);

    const patch = await mod.PATCH(req("PATCH", `/api/v1/claims/${claimId}`, { deviceId: "crud", body: { text: "edited claim", strengthScore: 77 } }), { params: Promise.resolve({ id: claimId }) });
    const { claim } = await patch.json();
    expect(claim.text).toBe("edited claim");
    expect(claim.strengthScore).toBe(77);

    expect((await mod.DELETE(req("DELETE", `/api/v1/claims/${extracted.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: extracted.id }) })).status).toBe(403);
  });

  it("refuses claim edits by anyone but the creator (PE follow-up F3)", async () => {
    const mod = await import("../../src/app/api/v1/claims/[id]/route");
    const foreignUser = await prisma.user.create({ data: { email: "foreign-creator@example.com" } });
    const foreignClaim = await prisma.claim.create({
      data: { text: "not yours", isUserAuthored: true, userId: foreignUser.id },
    });

    expect((await mod.PATCH(req("PATCH", `/api/v1/claims/${foreignClaim.id}`, { deviceId: "crud", body: { text: "hijacked" } }), { params: Promise.resolve({ id: foreignClaim.id }) })).status).toBe(403);
    expect((await mod.DELETE(req("DELETE", `/api/v1/claims/${foreignClaim.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: foreignClaim.id }) })).status).toBe(403);

    await prisma.claim.delete({ where: { id: foreignClaim.id } });
    await prisma.user.delete({ where: { id: foreignUser.id } });
  });

  it("renames an owned upload via PATCH and refuses foreign papers and bad titles", async () => {
    const mod = await import("../../src/app/api/v1/papers/[id]/route");
    const upload = await prisma.paper.create({
      data: { source: "UPLOAD", ownerId: userId, title: "original title", fullText: "text", parseStatus: "OK" },
    });
    const corpus = await prisma.paper.create({ data: { source: "CORPUS", arxivId: "9999.00077", title: "corpus paper", fullText: "text" } });

    const renamed = await mod.PATCH(req("PATCH", `/api/v1/papers/${upload.id}`, { deviceId: "crud", body: { title: "  renamed upload  " } }), { params: Promise.resolve({ id: upload.id }) });
    expect(renamed.status).toBe(200);
    const { paper } = await renamed.json();
    expect(paper.title).toBe("renamed upload");
    expect(await prisma.paper.findUnique({ where: { id: upload.id }, select: { title: true } })).toMatchObject({ title: "renamed upload" });

    expect((await mod.PATCH(req("PATCH", `/api/v1/papers/${upload.id}`, { deviceId: "crud", body: { title: "" } }), { params: Promise.resolve({ id: upload.id }) })).status).toBe(422);
    expect((await mod.PATCH(req("PATCH", `/api/v1/papers/${upload.id}`, { deviceId: "crud", body: { title: "x".repeat(201) } }), { params: Promise.resolve({ id: upload.id }) })).status).toBe(422);
    expect((await mod.PATCH(req("PATCH", `/api/v1/papers/${corpus.id}`, { deviceId: "crud", body: { title: "hijack" } }), { params: Promise.resolve({ id: corpus.id }) })).status).toBe(403);

    const other = await prisma.user.create({ data: { email: "rename-other@example.com" } });
    const foreign = await prisma.paper.create({
      data: { source: "UPLOAD", ownerId: other.id, title: "foreign upload", fullText: "text", parseStatus: "OK" },
    });
    expect((await mod.PATCH(req("PATCH", `/api/v1/papers/${foreign.id}`, { deviceId: "crud", body: { title: "hijack" } }), { params: Promise.resolve({ id: foreign.id }) })).status).toBe(403);

    await prisma.paper.delete({ where: { id: corpus.id } });
    await prisma.paper.delete({ where: { id: foreign.id } });
    await prisma.paper.delete({ where: { id: upload.id } });
    await prisma.user.delete({ where: { id: other.id } });
  });

  it("rate-limits map creation (PE follow-up)", async () => {
    const mod = await import("../../src/app/api/v1/maps/route");
    const { MAP_CREATION_LIMIT_PER_HOUR } = await import("../../src/lib/ratelimit");
    await prisma.map.createMany({
      data: Array.from({ length: MAP_CREATION_LIMIT_PER_HOUR }, (_, i) => ({ ownerId: userId, title: `rate map ${i}` })),
    });

    const response = await mod.POST(req("POST", "/api/v1/maps", { deviceId: "crud", body: { title: "one too many" } }));
    expect(response.status).toBe(403);
    const { error } = await response.json();
    expect(error.code).toBe("FORBIDDEN");
  });

  it("verifies an owned edge idempotently, refuses foreign edges (PE review F1/F2)", async () => {
    const mod = await import("../../src/app/api/v1/edges/[id]/verify/route");
    const readMod = await import("../../src/app/api/v1/edges/[id]/route");

    const claim = await prisma.claim.create({ data: { text: "verify claim", isUserAuthored: true } });
    await prisma.map.create({
      data: { ownerId: userId, title: "verify map", mapClaims: { create: { claimId: claim.id, position: 0 } } },
    });
    const evidence = await prisma.paper.findFirst({ where: { arxivId: "9999.00001" } });
    const ownedEdge = await prisma.edge.create({
      data: { claimId: claim.id, evidencePaperId: evidence!.id, relation: "SUPPORTS", quote: "q", quoteNormalized: "q" },
    });

    const other = await prisma.user.create({ data: { email: "other-verify@example.com" } });
    const otherClaim = await prisma.claim.create({ data: { text: "other claim", isUserAuthored: true } });
    await prisma.map.create({
      data: { ownerId: other.id, title: "other verify map", mapClaims: { create: { claimId: otherClaim.id, position: 0 } } },
    });
    const foreignEdge = await prisma.edge.create({
      data: { claimId: otherClaim.id, evidencePaperId: evidence!.id, relation: "SUPPORTS", quote: "q", quoteNormalized: "q" },
    });

    expect((await readMod.GET(req("GET", `/api/v1/edges/${foreignEdge.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: foreignEdge.id }) })).status).toBe(404);
    expect((await mod.PATCH(req("PATCH", `/api/v1/edges/${foreignEdge.id}/verify`, { deviceId: "crud", body: { action: "VERIFIED" } }), { params: Promise.resolve({ id: foreignEdge.id }) })).status).toBe(404);

    const read = await readMod.GET(req("GET", `/api/v1/edges/${ownedEdge.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: ownedEdge.id }) });
    expect(read.status).toBe(200);

    const first = await mod.PATCH(req("PATCH", `/api/v1/edges/${ownedEdge.id}/verify`, { deviceId: "crud", body: { action: "VERIFIED" }, key: "verify-1" }), { params: Promise.resolve({ id: ownedEdge.id }) });
    expect(first.status).toBe(200);
    const replay = await mod.PATCH(req("PATCH", `/api/v1/edges/${ownedEdge.id}/verify`, { deviceId: "crud", body: { action: "VERIFIED" }, key: "verify-1" }), { params: Promise.resolve({ id: ownedEdge.id }) });
    expect(replay.headers.get("idempotent-replay")).toBe("true");

    await mod.PATCH(req("PATCH", `/api/v1/edges/${ownedEdge.id}/verify`, { deviceId: "crud", body: { action: "REJECTED" } }), { params: Promise.resolve({ id: ownedEdge.id }) });
    expect((await prisma.verificationEvent.findMany({ where: { edgeId: ownedEdge.id } }))).toHaveLength(2);
    const edge = await prisma.edge.findUnique({ where: { id: ownedEdge.id } });
    expect(edge?.verifyState).toBe("REJECTED");
  });

  it("soft-deletes an owned edge and refuses foreign edges", async () => {
    const mod = await import("../../src/app/api/v1/edges/[id]/route");

    const claim = await prisma.claim.create({ data: { text: "delete edge claim", isUserAuthored: true } });
    await prisma.map.create({
      data: { ownerId: userId, title: "delete edge map", mapClaims: { create: { claimId: claim.id, position: 0 } } },
    });
    const evidence = await prisma.paper.findFirst({ where: { arxivId: "9999.00001" } });
    const ownedEdge = await prisma.edge.create({
      data: { claimId: claim.id, evidencePaperId: evidence!.id, relation: "SUPPORTS", quote: "q", quoteNormalized: "q" },
    });

    const other = await prisma.user.create({ data: { email: "edge-delete-other@example.com" } });
    const otherClaim = await prisma.claim.create({ data: { text: "other claim", isUserAuthored: true } });
    await prisma.map.create({
      data: { ownerId: other.id, title: "other map", mapClaims: { create: { claimId: otherClaim.id, position: 0 } } },
    });
    const foreignEdge = await prisma.edge.create({
      data: { claimId: otherClaim.id, evidencePaperId: evidence!.id, relation: "SUPPORTS", quote: "q", quoteNormalized: "q" },
    });

    expect((await mod.DELETE(req("DELETE", `/api/v1/edges/${foreignEdge.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: foreignEdge.id }) })).status).toBe(404);
    expect(await prisma.edge.findUnique({ where: { id: foreignEdge.id }, select: { deletedAt: true } })).toMatchObject({ deletedAt: null });

    const removed = await mod.DELETE(req("DELETE", `/api/v1/edges/${ownedEdge.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: ownedEdge.id }) });
    expect(removed.status).toBe(200);
    const deleted = await prisma.edge.findUnique({ where: { id: ownedEdge.id }, select: { deletedAt: true } });
    expect(deleted?.deletedAt).not.toBeNull();

    expect((await mod.DELETE(req("DELETE", `/api/v1/edges/${ownedEdge.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: ownedEdge.id }) })).status).toBe(404);

    await prisma.mapClaim.deleteMany({ where: { map: { ownerId: other.id } } });
    await prisma.map.deleteMany({ where: { ownerId: other.id } });
    await prisma.claim.deleteMany({ where: { userId: other.id } });
    await prisma.edge.deleteMany({ where: { claimId: { in: [claim.id, otherClaim.id] } } });
    await prisma.user.delete({ where: { id: other.id } });
  });

  it("maps Prisma P2003 to 422 for a bogus mapClaim reference (PE review F4)", async () => {
    const mod = await import("../../src/app/api/v1/maps/[id]/route");
    const claim = await prisma.claim.create({ data: { text: "attach claim", isUserAuthored: true } });
    const map = await prisma.map.create({ data: { ownerId: userId, title: "p2003 map" } });
    const response = await mod.PATCH(
      req("PATCH", `/api/v1/maps/${map.id}`, { deviceId: "crud", body: { mapClaims: [{ claimId: "does-not-exist", position: 0 }] } }),
      { params: Promise.resolve({ id: map.id }) },
    );
    expect(response.status).toBe(422);
    const { error } = await response.json();
    expect(error.code).toBe("UNPROCESSABLE_ENTITY");
    await prisma.map.delete({ where: { id: map.id } });
    await prisma.claim.delete({ where: { id: claim.id } });
  });

  it("keeps parallel same-key topups to one ledger entry, balance never inconsistent", async () => {
    const mod = await import("../../src/app/api/v1/billing/topup/route");
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        mod.POST(req("POST", "/api/v1/billing/topup", { deviceId: "crud", body: { amountCents: 500 }, key: "topup-1" })),
      ),
    );
    for (const r of attempts) expect(r.status).toBe(200);
    const entries = await prisma.creditEntry.findMany({ where: { userId, kind: "TOPUP" } });
    expect(entries).toHaveLength(1);
    expect(entries[0].amountCents).toBe(500);
    const user = await prisma.user.findUnique({ where: { id: userId } });
    expect(user!.creditBalance).toBe(500);

    const ledger = await import("../../src/app/api/v1/billing/ledger/route");
    const response = await ledger.GET(req("GET", "/api/v1/billing/ledger", { deviceId: "crud" }));
    const body = await response.json();
    expect(body.items).toHaveLength(1);
  });

  it("deletes an owned upload with manual cascade, refuses foreign/corpus papers", async () => {
    const mod = await import("../../src/app/api/v1/papers/[id]/route");
    const corpusPaper = await prisma.paper.findFirst({ where: { source: "CORPUS" } });
    expect((await mod.DELETE(req("DELETE", `/api/v1/papers/${corpusPaper!.id}`, { deviceId: "crud" }), { params: Promise.resolve({ id: corpusPaper!.id }) })).status).toBe(403);

    const response = await mod.DELETE(req("DELETE", `/api/v1/papers/${paperId}`, { deviceId: "crud", key: "del-paper" }), { params: Promise.resolve({ id: paperId }) });
    expect(response.status).toBe(200);
    expect(await prisma.paper.count({ where: { id: paperId } })).toBe(0);
    expect(await prisma.claim.count({ where: { id: claimId } })).toBe(0);
    expect(await prisma.edge.count({ where: { id: edgeId } })).toBe(0);
    expect(await prisma.mapClaim.count({ where: { mapId } })).toBe(0);
  });
});
