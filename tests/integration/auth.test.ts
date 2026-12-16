import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const d = TEST_DATABASE_URL ? describe : describe.skip;

let prisma: PrismaClient;

beforeAll(() => {
  if (!TEST_DATABASE_URL) return;
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.AUTH_SECRET = "test-secret-for-auth-suite";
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

const EMAIL = `auth-test-${Date.now()}@example.com`;
const PASSWORD = "sup3r-secret-password";

function form(path: string, fields: Record<string, string>, deviceId?: string) {
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (deviceId) headers.cookie = `claimatlas_device=${deviceId}`;
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers,
    body: new URLSearchParams(fields).toString(),
  });
}

d("accounts: email + password", () => {
  it("registers, sets a session cookie and carries the anonymous visitor's data over", async () => {
    const register = (await import("../../src/app/api/auth/register/route")).POST;

    const device = `carry-device-${Date.now()}`;
    const anon = await prisma.user.create({ data: { email: `anon+${device}@devices.claimatlas.local`, isAnonymous: true } });
    await prisma.map.create({ data: { ownerId: anon.id, title: "carried map" } });
    await prisma.paper.create({ data: { ownerId: anon.id, source: "UPLOAD", title: "carried paper", fullText: "text" } });
    await prisma.claim.create({ data: { userId: anon.id, text: "carried claim", isUserAuthored: true } });

    const response = await register(form("/api/auth/register", { email: EMAIL, password: PASSWORD }, device));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/");
    const setCookie = response.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("claimatlas_session=");

    const user = await prisma.user.findUnique({ where: { email: EMAIL } });
    expect(user?.passwordHash).toContain("scrypt:");
    expect(user?.isAnonymous).toBe(false);

    expect(await prisma.map.findFirst({ where: { ownerId: user!.id, title: "carried map" } })).toBeTruthy();
    expect(await prisma.paper.findFirst({ where: { ownerId: user!.id, title: "carried paper" } })).toBeTruthy();
    expect(await prisma.claim.findFirst({ where: { userId: user!.id, text: "carried claim" } })).toBeTruthy();
    const carried = await prisma.user.findUnique({ where: { id: anon.id } });
    expect(carried?.mergedIntoUserId).toBe(user!.id);
  });

  it("rejects a duplicate email with a friendly redirect and no session", async () => {
    const register = (await import("../../src/app/api/auth/register/route")).POST;
    const response = await register(form("/api/auth/register", { email: EMAIL, password: PASSWORD }));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("signupError=");
    expect(response.headers.get("location")).toContain(encodeURIComponent(EMAIL));
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("rejects a short password with a friendly redirect", async () => {
    const register = (await import("../../src/app/api/auth/register/route")).POST;
    const response = await register(form("/api/auth/register", { email: `short-${Date.now()}@example.com`, password: "short" }));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toContain("Please+use+at+least+8+characters");
  });

  it("signs in with the right password and refuses the wrong one", async () => {
    const signin = (await import("../../src/app/api/auth/signin/route")).POST;

    const wrong = await signin(form("/api/auth/signin", { email: EMAIL, password: "definitely-not-it" }));
    expect(wrong.status).toBe(302);
    expect(wrong.headers.get("location")).toContain("signinError=");
    expect(wrong.headers.get("location")).toContain(encodeURIComponent(EMAIL));
    expect(wrong.headers.get("set-cookie")).toBeNull();

    const ok = await signin(form("/api/auth/signin", { email: EMAIL, password: PASSWORD }));
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toBe("/");
    expect(ok.headers.get("set-cookie")).toContain("claimatlas_session=");
  });

  it("signs an unknown email the same way as a wrong password (no enumeration)", async () => {
    const signin = (await import("../../src/app/api/auth/signin/route")).POST;
    const unknown = await signin(form("/api/auth/signin", { email: `nobody-${Date.now()}@example.com`, password: PASSWORD }));
    expect(unknown.status).toBe(302);
    expect(unknown.headers.get("location")).toContain("signinError=");
  });

  it("clears the session on signout", async () => {
    const signout = (await import("../../src/app/api/auth/signout/route")).POST;
    const response = await signout();
    expect(response.status).toBe(302);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});
