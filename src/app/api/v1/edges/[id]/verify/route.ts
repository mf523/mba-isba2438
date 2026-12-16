import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";
import { parseJsonBody } from "@/lib/http/validate";
import { withLogging } from "@/lib/http/logger";

type Params = { params: Promise<{ id: string }> };

const verifySchema = z.object({
  action: z.enum(["VERIFIED", "REJECTED"]),
});

export const PATCH = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();

    const edge = await prisma.edge.findFirst({
      where: {
        id,
        deletedAt: null,
        claim: { mapClaims: { some: { map: { ownerId: user.id } } } },
      },
      select: { id: true },
    });
    if (!edge) throw new ApiError("NOT_FOUND", "edge not found");

    const input = await parseJsonBody(request, verifySchema);

    return await withIdempotency(request, user.id, async () => {
      const [updated] = await prisma.$transaction([
        prisma.edge.update({
          where: { id },
          data: { verifyState: input.action },
        }),
        prisma.verificationEvent.create({
          data: { edgeId: id, userId: user.id, action: input.action },
        }),
      ]);
      return { status: 200, body: { edge: { id: updated.id, verifyState: updated.verifyState } } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
