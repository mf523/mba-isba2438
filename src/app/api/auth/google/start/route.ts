import { handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { newOauthState, oauthStateCookie } from "@/lib/identity";
import { googleAuthorizeUrl, googleConfig } from "@/lib/oauth";

export const GET = withLogging(async (request: Request) => {
  const origin = new URL(request.url).origin;
  try {
    const config = googleConfig();
    if (!config) {
      // Friendly redirect, not a raw error page — the home page renders authError.
      return new Response(null, {
        status: 302,
        headers: {
          location: `${origin}/?authError=${encodeURIComponent(
            "Google sign-in is not configured — add AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET to .env (see README), then restart the server.",
          )}`,
          "cache-control": "no-store",
        },
      });
    }
    const state = newOauthState();
    return new Response(null, {
      status: 302,
      headers: {
        location: googleAuthorizeUrl(origin, state),
        "set-cookie": oauthStateCookie(state),
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
