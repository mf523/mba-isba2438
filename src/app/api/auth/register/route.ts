import { z } from "zod";
import { hashPassword } from "@/lib/password";
import {
  deviceIdFrom,
  getOrCreateAnonymousUser,
  mergeAnonymousUser,
  registerUser,
  sessionCookie,
} from "@/lib/identity";
import { ApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";

const formSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, "password must be at least 8 characters"),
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
    const passwordHash = await hashPassword(form.password);
    const user = await registerUser(form.email, passwordHash);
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
    return redirect(`/signin?authError=${encodeURIComponent("sign-up failed — try again")}`);
  }
});

export const dynamic = "force-dynamic";
