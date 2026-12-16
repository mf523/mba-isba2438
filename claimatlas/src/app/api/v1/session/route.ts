import {
  deviceIdFrom,
  deviceCookie,
  getOrCreateAnonymousUser,
  sessionUserIdFrom,
  getPrisma,
} from "@/lib/identity";
import { trialGrantsUsed, TRIAL_PAPERS } from "@/lib/entitlements";
import { withLogging } from "@/lib/http/logger";

export const GET = withLogging(async (request: Request) => {
  try {
    const sessionUserId = sessionUserIdFrom(request);
    if (sessionUserId) {
      const user = await getPrisma().user.findUnique({ where: { id: sessionUserId } });
      if (user && !user.isAnonymous) {
        const trialRemaining =
          user.plan === "FREE" ? Math.max(0, TRIAL_PAPERS - (await trialGrantsUsed(user.id))) : null;
        return Response.json(
          { userId: user.id, email: user.email, isAnonymous: false, plan: user.plan, trialRemaining },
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
});

export const dynamic = "force-dynamic";
