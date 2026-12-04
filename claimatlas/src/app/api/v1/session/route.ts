import {
  deviceIdFrom,
  deviceCookie,
  getOrCreateAnonymousUser,
  sessionUserIdFrom,
} from "@/lib/identity";
import { getPrisma } from "@/lib/prisma";

export async function GET(request: Request) {
  try {
    const sessionUserId = sessionUserIdFrom(request);
    if (sessionUserId) {
      const user = await getPrisma().user.findUnique({ where: { id: sessionUserId } });
      if (user && !user.isAnonymous) {
        return Response.json(
          { userId: user.id, email: user.email, isAnonymous: false },
          { headers: { "cache-control": "no-store" } },
        );
      }
    }
    const deviceId = deviceIdFrom(request) ?? crypto.randomUUID();
    const user = await getOrCreateAnonymousUser(deviceId);
    return Response.json(
      { userId: user.id, isAnonymous: true },
      { headers: { "set-cookie": deviceCookie(deviceId), "cache-control": "no-store" } },
    );
  } catch {
    return Response.json({ error: { code: "INTERNAL", message: "session bootstrap failed" } }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
