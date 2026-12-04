import { clearSessionCookie } from "@/lib/identity";

export async function POST() {
  return new Response(null, {
    status: 302,
    headers: {
      location: "/",
      "set-cookie": clearSessionCookie(),
      "cache-control": "no-store",
    },
  });
}

export const dynamic = "force-dynamic";
