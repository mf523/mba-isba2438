import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";
import { parseJsonBody } from "@/lib/http/validate";
import { withLogging } from "@/lib/http/logger";

const topupSchema = z.object({
  amountCents: z.number().int().min(100).max(100_000),
});

export const POST = withLogging(async (request: Request) => {
  try {
    const user = await requireUser(request);
    const input = await parseJsonBody(request, topupSchema);

    const idempotencyKey = request.headers.get("idempotency-key");
    if (!idempotencyKey) {
      throw new ApiError("BAD_REQUEST", "Idempotency-Key header is required for billing");
    }

    return await withIdempotency(request, user.id, async () => {
      const result = await getPrisma().$transaction(async (tx) => {
        const existing = await tx.creditEntry.findUnique({ where: { idempotencyKey } });
        if (existing) {
          const user2 = await tx.user.findUnique({ where: { id: user.id }, select: { creditBalance: true } });
          return { replayed: true, balanceAfter: user2!.creditBalance };
        }
        const updated = await tx.user.update({
          where: { id: user.id },
          data: { creditBalance: { increment: input.amountCents } },
          select: { creditBalance: true },
        });
        await tx.creditEntry.create({
          data: {
            userId: user.id,
            kind: "TOPUP",
            amountCents: input.amountCents,
            balanceAfter: updated.creditBalance,
            idempotencyKey,
          },
        });
        return { replayed: false, balanceAfter: updated.creditBalance };
      });
      return {
        status: 200,
        body: { creditBalance: result.balanceAfter, replayed: result.replayed },
      };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
