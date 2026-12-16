import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { cursorParams, pageResponse } from "@/lib/pagination";

export const GET = withLogging(async (request: Request) => {
  try {
    const user = await requireUser(request);
    const { cursor, limit } = cursorParams(request);
    const entries = await getPrisma().creditEntry.findMany({
      where: { userId: user.id },
      orderBy: { id: "asc" },
      take: limit,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, kind: true, amountCents: true, balanceAfter: true, createdAt: true },
    });
    return Response.json(pageResponse(entries, limit), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
