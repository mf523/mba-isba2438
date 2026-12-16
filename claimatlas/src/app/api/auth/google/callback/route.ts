import {
  deviceIdFrom,
  getOrCreateAnonymousUser,
  getOrCreateRegisteredUser,
  mergeAnonymousUser,
  oauthStateFrom,
  sessionCookie,
} from "@/lib/identity";
import { exchangeCodeForProfile, googleConfig } from "@/lib/oauth";
import { withLogging } from "@/lib/http/logger";

export const GET = withLogging(async (request: Request) => {
  const url = new URL(request.url);
  const fail = (reason: string) =>
    new Response(null, {
      status: 302,
      headers: {
        location: `${url.origin}/?authError=${encodeURIComponent(reason)}`,
        "set-cookie": "claimatlas_oauth_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0",
        "cache-control": "no-store",
      },
    });
  try {
    if (!googleConfig()) {
      return fail(
        "Google sign-in is not configured — set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET (see README)",
      );
    }
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const stateCookie = oauthStateFrom(request);
    if (!code || !state || !stateCookie || state !== stateCookie) {
      return fail("invalid or expired sign-in state — try again");
    }
    const profile = await exchangeCodeForProfile(code, `${url.origin}/api/auth/google/callback`);
    if (!profile.email) {
      return fail("Google account did not share an email address");
    }
    if (profile.email_verified !== true) {
      return fail("Google account email is not verified — verify it at accounts.google.com and retry");
    }
    const realUser = await getOrCreateRegisteredUser(profile.email);
    const deviceId = deviceIdFrom(request);
    if (deviceId) {
      const anonUser = await getOrCreateAnonymousUser(deviceId);
      if (anonUser.isAnonymous && anonUser.id !== realUser.id && !anonUser.mergedIntoUserId) {
        await mergeAnonymousUser(anonUser.id, realUser.id);
      }
    }
    return new Response(null, {
      status: 302,
      headers: {
        location: `${url.origin}/`,
        "set-cookie": sessionCookie(realUser.id),
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : "sign-in failed");
  }
});

export const dynamic = "force-dynamic";
