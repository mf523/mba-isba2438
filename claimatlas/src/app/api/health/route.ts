import { getPrisma } from "@/lib/prisma";
import { withLogging } from "@/lib/http/logger";

export const GET = withLogging(async () => {
  try {
    await getPrisma().$queryRaw`SELECT 1`;
    return Response.json({ status: "ok" });
  } catch {
    return Response.json({ status: "error", database: "unreachable" }, { status: 503 });
  }
});

export const dynamic = "force-dynamic";
