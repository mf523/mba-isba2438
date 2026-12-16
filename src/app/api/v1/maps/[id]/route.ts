import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";
import { parseJsonBody } from "@/lib/http/validate";
import { withLogging } from "@/lib/http/logger";
import { mapDetailPayload } from "@/lib/maps";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  rootClaimId: z.string().min(1).nullable().optional(),
  mapClaims: z
    .array(z.object({ claimId: z.string().min(1), position: z.number().int().min(0) }))
    .max(50)
    .optional(),
});

export const GET = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const payload = await mapDetailPayload(id, user.id);
    return Response.json(payload, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const PATCH = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();

    const map = await prisma.map.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
    if (!map) throw new ApiError("NOT_FOUND", "map not found");

    const input = await parseJsonBody(request, patchSchema);

    return await withIdempotency(request, user.id, async () => {
      const updated = await prisma.$transaction(async (tx) => {
        if (input.rootClaimId) {
          const claim = await tx.claim.findUnique({ where: { id: input.rootClaimId }, select: { id: true } });
          if (!claim) throw new ApiError("UNPROCESSABLE_ENTITY", "rootClaimId does not exist");
        }
        if (input.mapClaims) {
          await tx.mapClaim.deleteMany({ where: { mapId: id } });
          if (input.mapClaims.length > 0) {
            await tx.mapClaim.createMany({
              data: input.mapClaims.map((mc) => ({ mapId: id, claimId: mc.claimId, position: mc.position })),
            });
          }
        }
        return tx.map.update({
          where: { id },
          data: {
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.rootClaimId !== undefined ? { rootClaimId: input.rootClaimId } : {}),
          },
          include: { mapClaims: { orderBy: { position: "asc" } } },
        });
      });
      return { status: 200, body: { map: updated } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const DELETE = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();

    const map = await prisma.map.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
    if (!map) throw new ApiError("NOT_FOUND", "map not found");

    return await withIdempotency(request, user.id, async () => {
      await prisma.$transaction(async (tx) => {
        await tx.crawlJob.deleteMany({ where: { mapId: id } });
        await tx.mapClaim.deleteMany({ where: { mapId: id } });
        await tx.map.delete({ where: { id } });
      });
      return { status: 200, body: { deleted: id } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
