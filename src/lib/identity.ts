import { createHmac, timingSafeEqual } from "node:crypto";
import { getPrisma } from "./prisma";
import { verifyPassword } from "./password";
import { ApiError } from "./http/errors";

export { getPrisma };

const DEVICE_COOKIE = "claimatlas_device";
const SESSION_COOKIE = "claimatlas_session";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;

function authSecret(): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 8) {
    throw new ApiError("INTERNAL", "AUTH_SECRET is not configured");
  }
  return secret;
}

function sign(value: string): string {
  return createHmac("sha256", authSecret()).update(value).digest("base64url");
}

function verifySignature(value: string, signature: string): boolean {
  const expected = Buffer.from(sign(value));
  const provided = Buffer.from(signature);
  return expected.length === provided.length && timingSafeEqual(expected, provided);
}

export function deviceIdFrom(request: Request): string | null {
  return cookieFrom(request, DEVICE_COOKIE);
}

export function deviceCookie(deviceId: string): string {
  return `${DEVICE_COOKIE}=${deviceId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`;
}

export function cookieFrom(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [cookieName, ...rest] = part.trim().split("=");
    if (cookieName === name && rest.join("=").length > 0) {
      return rest.join("=");
    }
  }
  return null;
}

type SessionPayload = { userId: string; exp: number };

export function sessionTokenFor(userId: string): string {
  const payload: SessionPayload = {
    userId,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encoded}.${sign(encoded)}`;
}

export function sessionUserIdFrom(request: Request): string | null {
  const token = cookieFrom(request, SESSION_COOKIE);
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  if (!verifySignature(encoded, signature)) return null;
  let payload: SessionPayload;
  try {
    payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SessionPayload;
  } catch {
    return null;
  }
  if (!payload || typeof payload.userId !== "string") return null;
  if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload.userId;
}

export function sessionCookie(userId: string): string {
  return `${SESSION_COOKIE}=${sessionTokenFor(userId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}`;
}

export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export async function getOrCreateAnonymousUser(deviceId: string) {
  const prisma = getPrisma();
  const email = `anon+${deviceId}@devices.claimatlas.local`;
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return existing;
  return prisma.user.create({
    data: { email, plan: "FREE", isAnonymous: true },
  });
}

export async function registerUser(email: string, passwordHash: string) {
  const prisma = getPrisma();
  const normalized = email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalized } });
  if (existing && !existing.isAnonymous) {
    throw new ApiError("CONFLICT", "An account with this email already exists — try signing in instead.");
  }
  if (existing) {
    return prisma.user.update({
      where: { email: normalized },
      data: { isAnonymous: false, passwordHash },
    });
  }
  return prisma.user.create({
    data: { email: normalized, plan: "FREE", isAnonymous: false, passwordHash },
  });
}

export async function authenticateUser(email: string, password: string) {
  const prisma = getPrisma();
  const normalized = email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalized } });
  if (!user || user.isAnonymous || !user.passwordHash) {
    throw new ApiError("UNAUTHORIZED", "That email and password don't match an account. Check them and try again.");
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) throw new ApiError("UNAUTHORIZED", "That email and password don't match an account. Check them and try again.");
  return user;
}

export async function mergeAnonymousUser(anonUserId: string, realUserId: string) {
  const prisma = getPrisma();
  await prisma.$transaction([
    prisma.map.updateMany({ data: { ownerId: realUserId }, where: { ownerId: anonUserId } }),
    prisma.paper.updateMany({ data: { ownerId: realUserId }, where: { ownerId: anonUserId } }),
    prisma.claim.updateMany({ data: { userId: realUserId }, where: { userId: anonUserId } }),
    prisma.creditEntry.updateMany({ data: { userId: realUserId }, where: { userId: anonUserId } }),
    prisma.verificationEvent.updateMany({
      data: { userId: realUserId },
      where: { userId: anonUserId },
    }),
    prisma.idempotencyRecord.updateMany({
      data: { userId: realUserId },
      where: { userId: anonUserId },
    }),
    prisma.user.update({
      where: { id: anonUserId },
      data: { mergedIntoUserId: realUserId },
    }),
  ]);
}

export async function requireUser(request: Request) {
  const sessionUserId = sessionUserIdFrom(request);
  if (sessionUserId) {
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({ where: { id: sessionUserId } });
    if (user && !user.isAnonymous) return user;
  }
  const deviceId = deviceIdFrom(request);
  if (!deviceId) {
    throw new ApiError("UNAUTHORIZED", "missing device cookie");
  }
  return getOrCreateAnonymousUser(deviceId);
}
