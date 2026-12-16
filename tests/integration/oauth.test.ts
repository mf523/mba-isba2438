import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const d = TEST_DATABASE_URL ? describe : describe.skip;

let prisma: PrismaClient;

beforeAll(() => {
  if (!TEST_DATABASE_URL) return;
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.AUTH_SECRET = "test-secret-for-oauth-suite";
  process.env.AUTH_GOOGLE_ID = "test-client-id";
  process.env.AUTH_GOOGLE_SECRET = "test-client-secret";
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

function cookieValue(setCookie: string | null, name: string): string | null {
  if (!setCookie) return null;
  for (const part of setCookie.split(",")) {
    const [pair] = part.trim().split(";");
    const [cookieName, ...rest] = pair.split("=");
    if (cookieName.trim() === name) return rest.join("=");
  }
  return null;
}

function startMockFetch() {
  return vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === GOOGLE_TOKEN_URL) {
        return new Response(JSON.stringify({ access_token: "ya29.test-token" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === GOOGLE_USERINFO_URL) {
        const auth = init?.headers && "authorization" in (init.headers as Record<string, string>) ? (init.headers as Record<string, string>).authorization : "";
        if (auth !== "Bearer ya29.test-token") {
          return new Response("unauthorized", { status: 401 });
        }
        return new Response(
          JSON.stringify({ email: "homer.simpson@example.edu", email_verified: true }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`unexpected fetch: ${url}`);
    }),
  );
}

async function startSignIn(): Promise<Response> {
  const { GET: startGet } = await import("../../src/app/api/auth/google/start/route");
  return startGet(new Request("http://localhost:3000/api/auth/google/start"));
}

d("Google OAuth registration upgrade", () => {
  it("start: 302 to Google authorize URL with state cookie", async () => {
    const response = await startSignIn();
    expect(response.status).toBe(302);
    const location = response.headers.get("location") ?? "";
    expect(location).toContain("accounts.google.com/o/oauth2/v2/auth");
    expect(location).toContain("client_id=test-client-id");
    expect(location).toContain("redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fgoogle%2Fcallback");
    expect(cookieValue(response.headers.get("set-cookie"), "claimatlas_oauth_state")).toBeTruthy();
  });

  it("start: unconfigured → friendly redirect home with authError (no raw error page)", async () => {
    delete process.env.AUTH_GOOGLE_ID;
    const mod = await import("../../src/app/api/auth/google/start/route");
    const response = await mod.GET(new Request("http://localhost:3000/api/auth/google/start"));
    expect(response.status).toBe(302);
    const location = response.headers.get("location");
    expect(location).toContain("localhost:3000/?authError=");
    expect(location).toContain("not%20configured");
    expect(response.headers.get("set-cookie")).toBeNull();
    process.env.AUTH_GOOGLE_ID = "test-client-id";
  });

  it("callback: rejects state mismatch", async () => {
    const mod = await import("../../src/app/api/auth/google/callback/route");
    const response = await mod.GET(
      new Request("http://localhost:3000/api/auth/google/callback?code=abc&state=forged"),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("authError=");
  });

  it("callback: happy path — user upserted, anon merged, session honored, cap bypassed", async () => {
    startMockFetch();

    const anonHeaders = { "content-type": "application/json" };
    const { POST: mapsPost } = await import("../../src/app/api/v1/maps/route");
    const createMap = async (cookie: string) =>
      mapsPost(
        new Request("http://localhost:3000/api/v1/maps", {
          method: "POST",
          headers: { ...anonHeaders, cookie: `claimatlas_device=${cookie}` },
          body: JSON.stringify({ title: "anon map" }),
        }),
      );

    const deviceSecret = "device-abc-123";
    const mapResponse = await createMap(deviceSecret);
    expect(mapResponse.status).toBe(201);
    const mapBody = await mapResponse.json();
    const anonMapId = mapBody.map.id;

    const anonUser = await prisma.user.findUniqueOrThrow({
      where: { email: `anon+${deviceSecret}@devices.claimatlas.local` },
    });
    expect(anonUser.isAnonymous).toBe(true);

    const anonPaper = await prisma.paper.create({
      data: {
        source: "UPLOAD",
        ownerId: anonUser.id,
        title: "anon paper for merge audit",
        fullText: "filler",
        parseStatus: "FAILED",
        parseReason: "test fixture",
      },
    });
    const anonClaim = await prisma.claim.create({
      data: { userId: anonUser.id, text: "claim used to audit the merge" },
    });
    const anonEdge = await prisma.edge.create({
      data: {
        claimId: anonClaim.id,
        evidencePaperId: anonPaper.id,
        relation: "SUPPORTS",
        quote: "supporting quote for merge audit",
        quoteNormalized: "supporting quote for merge audit",
        verifyState: "VERIFIED",
      },
    });
    const anonVerification = await prisma.verificationEvent.create({
      data: { edgeId: anonEdge.id, userId: anonUser.id, action: "VERIFIED" },
    });
    await prisma.idempotencyRecord.create({
      data: {
        key: "oauth-merge-replay-key",
        userId: anonUser.id,
        method: "POST",
        path: "/api/v1/maps",
        status: 201,
        responseBody: "{}",
        expiresAt: new Date(Date.now() + 60_000),
      },
    });

    const startResponse = await startSignIn();
    const state = cookieValue(startResponse.headers.get("set-cookie"), "claimatlas_oauth_state");
    expect(state).toBeTruthy();

    const { GET: callbackGet } = await import("../../src/app/api/auth/google/callback/route");
    const callback = await callbackGet(
      new Request(`http://localhost:3000/api/auth/google/callback?code=auth-code&state=${state}`, {
        headers: {
          cookie: `claimatlas_oauth_state=${state}; claimatlas_device=${deviceSecret}`,
        },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("http://localhost:3000/");
    const session = cookieValue(callback.headers.get("set-cookie"), "claimatlas_session");
    expect(session).toBeTruthy();

    const registered = await prisma.user.findUniqueOrThrow({
      where: { email: "homer.simpson@example.edu" },
    });
    expect(registered.isAnonymous).toBe(false);

    const mergedAnon = await prisma.user.findUniqueOrThrow({ where: { id: anonUser.id } });
    expect(mergedAnon.mergedIntoUserId).toBe(registered.id);

    const reassignedMap = await prisma.map.findUniqueOrThrow({ where: { id: anonMapId } });
    expect(reassignedMap.ownerId).toBe(registered.id);

    expect(await prisma.verificationEvent.findUniqueOrThrow({ where: { id: anonVerification.id } }))
      .toMatchObject({ userId: registered.id });
    expect(await prisma.idempotencyRecord.findUniqueOrThrow({ where: { key: "oauth-merge-replay-key" } }))
      .toMatchObject({ userId: registered.id });

    const { GET: sessionGet } = await import("../../src/app/api/v1/session/route");
    const sessionResponse = await sessionGet(
      new Request("http://localhost:3000/api/v1/session", {
        headers: { cookie: `claimatlas_session=${session}` },
      }),
    );
    const sessionBody = await sessionResponse.json();
    expect(sessionBody.isAnonymous).toBe(false);
    expect(sessionBody.email).toBe("homer.simpson@example.edu");

    for (let i = 0; i < 3; i += 1) {
      await prisma.paper.create({
        data: {
          source: "UPLOAD",
          ownerId: registered.id,
          title: `registered-upload-${i}`,
          fullText: `filler text ${i}`,
          parseStatus: "FAILED",
          parseReason: "test fixture",
        },
      });
    }
    const { GET: papersGet, POST: papersPost } = await import("../../src/app/api/v1/papers/route");
    const listResponse = await papersGet(
      new Request("http://localhost:3000/api/v1/papers", {
        headers: { cookie: `claimatlas_session=${session}` },
      }),
    );
    expect(listResponse.status).toBe(200);

    const form = new FormData();
    form.append(
      "file",
      new Blob(["%PDF-1.4 minimal"], { type: "application/pdf" }),
      "tiny.pdf",
    );
    const uploadResponse = await papersPost(
      new Request("http://localhost:3000/api/v1/papers", {
        method: "POST",
        headers: { cookie: `claimatlas_session=${session}` },
        body: form,
      }),
    );
    expect(uploadResponse.status).not.toBe(403);

    const { POST: signoutPost } = await import("../../src/app/api/auth/signout/route");
    const signout = await signoutPost();
    expect(signout.status).toBe(302);
    expect(signout.headers.get("set-cookie") ?? "").toContain("Max-Age=0");
  });

  it("callback: rejects unverified email (F1 regression)", async () => {
    startMockFetch();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === GOOGLE_TOKEN_URL) {
          return new Response(JSON.stringify({ access_token: "ya29.test-token" }), { status: 200 });
        }
        if (url === GOOGLE_USERINFO_URL) {
          return new Response(
            JSON.stringify({ email: "unverified@example.com", email_verified: false }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        throw new Error(`unexpected fetch: ${url}`);
      }),
    );
    const startResponse = await startSignIn();
    const state = cookieValue(startResponse.headers.get("set-cookie"), "claimatlas_oauth_state");
    const { GET: callbackGet } = await import("../../src/app/api/auth/google/callback/route");
    const callback = await callbackGet(
      new Request(`http://localhost:3000/api/auth/google/callback?code=auth-code&state=${state}`, {
        headers: { cookie: `claimatlas_oauth_state=${state}` },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toContain("not%20verified");
    expect(await prisma.user.findUnique({ where: { email: "unverified@example.com" } })).toBeNull();
  });

  it("callback: token exchange failure redirects with honest error", async () => {
    startMockFetch();
    const startResponse = await startSignIn();
    const state = cookieValue(startResponse.headers.get("set-cookie"), "claimatlas_oauth_state");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("denied", { status: 400 })),
    );
    const { GET: callbackGet } = await import("../../src/app/api/auth/google/callback/route");
    const callback = await callbackGet(
      new Request(`http://localhost:3000/api/auth/google/callback?code=bad&state=${state}`, {
        headers: { cookie: `claimatlas_oauth_state=${state}` },
      }),
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toContain("token%20exchange%20failed");
  });
});
