import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";
import { parseJsonBody } from "@/lib/http/validate";
import { withLogging } from "@/lib/http/logger";

const createSchema = z.object({
  text: z.string().min(1).max(500),
});

export const POST = withLogging(async (request: Request) => {
  try {
    const user = await requireUser(request);
    const input = await parseJsonBody(request, createSchema);

    return await withIdempotency(request, user.id, async () => {
      const claim = await getPrisma().claim.create({
        data: { text: input.text, isUserAuthored: true, strengthScore: null, paperId: null, userId: user.id },
        select: { id: true, text: true, isUserAuthored: true },
      });
      return { status: 201, body: { claim } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
