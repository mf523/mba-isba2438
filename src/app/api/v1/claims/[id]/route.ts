import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";
import { parseJsonBody } from "@/lib/http/validate";
import { withLogging } from "@/lib/http/logger";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  text: z.string().min(1).optional(),
  strengthScore: z.number().int().min(0).max(100).nullable().optional(),
});

export const PATCH = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();

    const claim = await prisma.claim.findUnique({ where: { id }, select: { id: true, text: true, isUserAuthored: true, userId: true } });
    if (!claim) throw new ApiError("NOT_FOUND", "claim not found");
    if (!claim.isUserAuthored) throw new ApiError("FORBIDDEN", "only user-authored claims can be edited");
    if (claim.userId !== user.id) throw new ApiError("FORBIDDEN", "only the claim's creator can edit it");

    const input = await parseJsonBody(request, patchSchema);
    if (Object.keys(input).length === 0) {
      throw new ApiError("BAD_REQUEST", "nothing to update");
    }

    return await withIdempotency(request, user.id, async () => {
      const updated = await prisma.$transaction(async (tx) => {
        const updated = await tx.claim.update({ where: { id }, data: input });
        if (input.text !== undefined && input.text !== claim.text) {
          await tx.edge.updateMany({
            where: { claimId: id },
            data: {
              judgedByModel: false,
              relation: "RELATED",
              confidence: null,
              verifyState: "UNREVIEWED",
              gateExplanation: "The claim changed. This link needs a new model assessment.",
            },
          });
        }
        return updated;
      });
      return { status: 200, body: { claim: updated } };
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

    const claim = await prisma.claim.findUnique({
      where: { id },
      select: { id: true, isUserAuthored: true, userId: true, rootClaimOf: { select: { id: true } } },
    });
    if (!claim) throw new ApiError("NOT_FOUND", "claim not found");
    if (!claim.isUserAuthored) throw new ApiError("FORBIDDEN", "only user-authored claims can be deleted");
    if (claim.userId !== user.id) throw new ApiError("FORBIDDEN", "only the claim's creator can delete it");
    if (claim.rootClaimOf.length > 0) {
      throw new ApiError("CONFLICT", "claim is the root of a map — remove it as root first");
    }

    return await withIdempotency(request, user.id, async () => {
      await prisma.$transaction(async (tx) => {
        const edgeIds = (await tx.edge.findMany({ where: { claimId: id }, select: { id: true } })).map((e) => e.id);
        await tx.verificationEvent.deleteMany({ where: { edgeId: { in: edgeIds } } });
        await tx.edge.deleteMany({ where: { id: { in: edgeIds } } });
        await tx.mapClaim.deleteMany({ where: { claimId: id } });
        await tx.claim.delete({ where: { id } });
      });
      return { status: 200, body: { deleted: id } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
