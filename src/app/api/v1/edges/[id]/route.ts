import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { evidenceForDisplay, isSamePaper, paperIdentitySelect } from "@/lib/evidence";
import { visibleClaimPapersWhere, visiblePapersWhere } from "@/lib/papers";

type Params = { params: Promise<{ id: string }> };

export const GET = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const edge = await getPrisma().edge.findFirst({
      where: {
        id,
        deletedAt: null,
        claim: {
          mapClaims: { some: { map: { ownerId: user.id } } },
          ...visibleClaimPapersWhere(user.id),
        },
        evidencePaper: visiblePapersWhere(user.id),
      },
      include: {
        claim: { select: { id: true, text: true, paper: { select: paperIdentitySelect } } },
        evidencePaper: { select: paperIdentitySelect },
        verificationEvents: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!edge || isSamePaper(edge.claim.paper, edge.evidencePaper)) {
      throw new ApiError("NOT_FOUND", "edge not found");
    }
    return Response.json(
      { edge: evidenceForDisplay({ ...edge, claim: { id: edge.claim.id, text: edge.claim.text } }) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return handleApiError(error);
  }
});

export const DELETE = withLogging(async (request: Request, { params }: Params) => {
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

    await prisma.edge.update({ where: { id }, data: { deletedAt: new Date() } });
    return Response.json({ deleted: id }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
