import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withIdempotency } from "@/lib/http/idempotency";

const createSchema = z.object({
  text: z.string().min(1).max(500),
});

export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    const body = await request.json().catch(() => {
      throw new ApiError("BAD_REQUEST", "request body must be valid JSON");
    });
    const input = createSchema.parse(body);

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
}

export const dynamic = "force-dynamic";
