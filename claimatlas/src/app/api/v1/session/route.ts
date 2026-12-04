import { deviceIdFrom, deviceCookie, getOrCreateAnonymousUser } from "@/lib/identity";

export async function GET(request: Request) {
  try {
    const deviceId = deviceIdFrom(request) ?? crypto.randomUUID();
    const user = await getOrCreateAnonymousUser(deviceId);
    return Response.json(
      { userId: user.id, isAnonymous: user.isAnonymous },
      { headers: { "set-cookie": deviceCookie(deviceId) } },
    );
  } catch {
    return Response.json({ error: { code: "INTERNAL", message: "session bootstrap failed" } }, { status: 500 });
  }
}

export const dynamic = "force-dynamic";
