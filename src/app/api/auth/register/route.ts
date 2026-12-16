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
  password: z.string().min(8, "Please use at least 8 characters for your password."),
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

function backWithError(message: string, email: string) {
  const params = new URLSearchParams({ signupError: message, email });
  return redirect(`/signin?${params.toString()}`);
}

export const POST = withLogging(async (request: Request) => {
  let email = "";
  try {
    const form = formSchema.parse(Object.fromEntries((await request.formData()).entries()));
    email = form.email;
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
    if (error instanceof ApiError) return backWithError(error.message, email);
    if (error instanceof z.ZodError) {
      return backWithError(error.issues[0]?.message ?? "Please check the form and try again.", email);
    }
    return backWithError("Sign-up did not go through — please try again.", email);
  }
});

export const dynamic = "force-dynamic";
