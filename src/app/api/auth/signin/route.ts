import { z } from "zod";
import {
  authenticateUser,
  deviceIdFrom,
  getOrCreateAnonymousUser,
  mergeAnonymousUser,
  sessionCookie,
} from "@/lib/identity";
import { ApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";

const formSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1, "password is required"),
});

function redirect(location: string, setCookie?: string) {
  return new Response(null, {
    status: 302,
    headers: {
      location,
      "cache-control": "no-store",
      ...(setCookie ? { "set-cookie": setCookie } : {}),
    },
  });
}

export const POST = withLogging(async (request: Request) => {
  try {
    const form = formSchema.parse(Object.fromEntries((await request.formData()).entries()));
    const user = await authenticateUser(form.email, form.password);
    const deviceId = deviceIdFrom(request);
    if (deviceId) {
      const anonUser = await getOrCreateAnonymousUser(deviceId);
      if (anonUser.isAnonymous && anonUser.id !== user.id && !anonUser.mergedIntoUserId) {
        await mergeAnonymousUser(anonUser.id, user.id);
      }
    }
    return redirect("/", sessionCookie(user.id));
  } catch (error) {
    if (error instanceof ApiError) return redirect(`/signin?authError=${encodeURIComponent(error.message)}`);
    if (error instanceof z.ZodError) {
      return redirect(`/signin?authError=${encodeURIComponent(error.issues[0]?.message ?? "check the form and try again")}`);
    }
    return redirect(`/signin?authError=${encodeURIComponent("sign-in failed — try again")}`);
  }
});

export const dynamic = "force-dynamic";
