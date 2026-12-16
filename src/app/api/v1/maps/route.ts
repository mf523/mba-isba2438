import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";
import { parseJsonBody } from "@/lib/http/validate";
import { withLogging } from "@/lib/http/logger";
import { MAP_CREATION_LIMIT_PER_HOUR, mapsInLastHour } from "@/lib/ratelimit";
import { cursorParams, pageResponse } from "@/lib/pagination";

const createSchema = z.object({
  title: z.string().min(1).max(200),
  rootClaimId: z.string().min(1).nullable().optional(),
  mapClaims: z
    .array(z.object({ claimId: z.string().min(1), position: z.number().int().min(0) }))
    .max(50)
    .default([]),
});

export const POST = withLogging(async (request: Request) => {
  try {
    const user = await requireUser(request);
    if ((await mapsInLastHour(user.id)) >= MAP_CREATION_LIMIT_PER_HOUR) {
      throw new ApiError("FORBIDDEN", "map creation rate limit exceeded (20/hour)");
    }
    const input = await parseJsonBody(request, createSchema);

    return await withIdempotency(request, user.id, async () => {
      const prisma = getPrisma();
      if (input.rootClaimId) {
        const claim = await prisma.claim.findUnique({ where: { id: input.rootClaimId }, select: { id: true } });
        if (!claim) throw new ApiError("UNPROCESSABLE_ENTITY", "rootClaimId does not exist", {
          rootClaimId: ["unknown claim"],
        });
      }
      const map = await prisma.map.create({
        data: {
          ownerId: user.id,
          title: input.title,
          rootClaimId: input.rootClaimId ?? null,
          mapClaims: {
            create: input.mapClaims.map((mc) => ({ claimId: mc.claimId, position: mc.position })),
          },
        },
        include: { mapClaims: { orderBy: { position: "asc" } } },
      });
      return { status: 201, body: { map } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const GET = withLogging(async (request: Request) => {
  try {
    const user = await requireUser(request);
    const { cursor, limit } = cursorParams(request);
    const maps = await getPrisma().map.findMany({
      where: { ownerId: user.id },
      orderBy: { id: "asc" },
      take: limit,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, title: true, rootClaimId: true, createdAt: true, updatedAt: true },
    });
    return Response.json(pageResponse(maps, limit), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
