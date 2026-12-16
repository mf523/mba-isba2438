import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { newOauthState, oauthStateCookie } from "@/lib/identity";
import { googleAuthorizeUrl, googleConfig } from "@/lib/oauth";

export const GET = withLogging(async (request: Request) => {
  try {
    const config = googleConfig();
    if (!config) {
      throw new ApiError(
        "NOT_IMPLEMENTED",
        "Google sign-in is not configured — set AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET (see README)",
      );
    }
    const origin = new URL(request.url).origin;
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
