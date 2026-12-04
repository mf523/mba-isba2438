import { getPrisma } from "./prisma";
import { ApiError } from "./http/errors";

const DEVICE_COOKIE = "claimatlas_device";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function deviceIdFrom(request: Request): string | null {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === DEVICE_COOKIE && rest.join("=").length > 0) {
      return rest.join("=");
    }
  }
  return null;
}

export function deviceCookie(deviceId: string): string {
  return `${DEVICE_COOKIE}=${deviceId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${COOKIE_MAX_AGE}`;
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

export async function requireUser(request: Request) {
  const deviceId = deviceIdFrom(request);
  if (!deviceId) {
    throw new ApiError("UNAUTHORIZED", "missing device cookie");
  }
  return getOrCreateAnonymousUser(deviceId);
}
