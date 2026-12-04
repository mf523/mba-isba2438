import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  rootClaimId: z.string().min(1).nullable().optional(),
  mapClaims: z
    .array(z.object({ claimId: z.string().min(1), position: z.number().int().min(0) }))
    .max(50)
    .optional(),
});

export async function GET(request: Request, { params }: Params) {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const map = await getPrisma().map.findFirst({
      where: { id, ownerId: user.id },
      include: {
        rootClaim: { select: { id: true, text: true } },
        mapClaims: {
          orderBy: { position: "asc" },
          include: {
            claim: {
              include: {
                edges: {
                  where: { deletedAt: null },
                  orderBy: { id: "asc" },
                  include: {
                    evidencePaper: { select: { id: true, arxivId: true, title: true } },
                    verificationEvents: { orderBy: { createdAt: "desc" }, take: 1 },
                  },
                },
              },
            },
          },
        },
        crawlJobs: { orderBy: { createdAt: "desc" }, take: 1 },
      },
    });
    if (!map) throw new ApiError("NOT_FOUND", "map not found");

    const tray = await getPrisma().claim.findMany({
      where: {
        isUserAuthored: false,
        mapClaims: { none: { mapId: id } },
        edges: { some: { deletedAt: null } },
      },
      orderBy: [{ strengthScore: { sort: "desc", nulls: "last" } }, { id: "asc" }],
      take: 10,
      select: { id: true, text: true, strengthScore: true },
    });
    return Response.json({ map, tray }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();

    const map = await prisma.map.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
    if (!map) throw new ApiError("NOT_FOUND", "map not found");

    const body = await request.json().catch(() => {
      throw new ApiError("BAD_REQUEST", "request body must be valid JSON");
    });
    const input = patchSchema.parse(body);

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
}

export async function DELETE(request: Request, { params }: Params) {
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
}

export const dynamic = "force-dynamic";
