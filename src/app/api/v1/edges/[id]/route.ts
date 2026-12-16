import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";

type Params = { params: Promise<{ id: string }> };

export const GET = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const edge = await getPrisma().edge.findFirst({
      where: {
        id,
        deletedAt: null,
        claim: { mapClaims: { some: { map: { ownerId: user.id } } } },
      },
      include: {
        claim: { select: { id: true, text: true } },
        evidencePaper: { select: { id: true, arxivId: true, title: true } },
        verificationEvents: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!edge) throw new ApiError("NOT_FOUND", "edge not found");
    return Response.json({ edge }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
