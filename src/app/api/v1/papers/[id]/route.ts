import { paperTitleForDisplay } from "@/lib/parse/paper-title";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { withIdempotency } from "@/lib/http/idempotency";
import { parseJsonBody } from "@/lib/http/validate";
import { visiblePapersWhere } from "@/lib/papers";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const renameSchema = z.object({ title: z.string().trim().min(1).max(200) });

export const GET = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const paper = await getPrisma().paper.findFirst({
      where: { id, ...visiblePapersWhere(user.id) },
      select: {
        id: true,
        arxivId: true,
        title: true,
        source: true,
        parseStatus: true,
        parseReason: true,
        textNormalized: true,
        fullText: true,
        createdAt: true,
        claims: { select: { id: true, text: true, strengthScore: true, isUserAuthored: true, extractionMethod: true } },
        extractionJobs: { orderBy: { createdAt: "desc" }, take: 1, select: { status: true, error: true } },
      },
    });
    if (!paper) throw new ApiError("NOT_FOUND", "paper not found");
    const { fullText, ...details } = paper;
    return Response.json({ paper: {
      ...details, title: paper.source === "UPLOAD" ? paperTitleForDisplay(paper.title, fullText) : paper.title,
    } }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const PATCH = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();

    const paper = await prisma.paper.findUnique({
      where: { id },
      select: { id: true, ownerId: true, source: true },
    });
    if (!paper) throw new ApiError("NOT_FOUND", "paper not found");
    if (paper.source !== "UPLOAD" || paper.ownerId !== user.id) {
      throw new ApiError("FORBIDDEN", "only your own uploads can be renamed");
    }

    const input = await parseJsonBody(request, renameSchema);
    const updated = await prisma.paper.update({
      where: { id },
      data: { title: input.title },
      select: { id: true, arxivId: true, title: true, source: true, parseStatus: true, parseReason: true, createdAt: true },
    });
    return Response.json({ paper: updated }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const DELETE = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();

    const paper = await prisma.paper.findUnique({
      where: { id },
      select: { id: true, ownerId: true, source: true },
    });
    if (!paper) throw new ApiError("NOT_FOUND", "paper not found");
    if (paper.source !== "UPLOAD" || paper.ownerId !== user.id) {
      throw new ApiError("FORBIDDEN", "only your own uploads can be deleted");
    }

    const result = await withIdempotency(request, user.id, async () => {
      await prisma.$transaction(async (tx) => {
        const claimIds = (
          await tx.claim.findMany({ where: { paperId: id }, select: { id: true } })
        ).map((c) => c.id);
        const edgeIds = (
          await tx.edge.findMany({
            where: { OR: [{ claimId: { in: claimIds } }, { evidencePaperId: id }] },
            select: { id: true },
          })
        ).map((e) => e.id);

        await tx.verificationEvent.deleteMany({ where: { edgeId: { in: edgeIds } } });
        await tx.edge.deleteMany({ where: { id: { in: edgeIds } } });
        await tx.mapClaim.deleteMany({ where: { claimId: { in: claimIds } } });
        await tx.claim.deleteMany({ where: { id: { in: claimIds } } });
        await tx.extractionJob.deleteMany({ where: { paperId: id } });
        await tx.paper.delete({ where: { id } });
      });
      return { status: 200, body: { deleted: id } };
    });
    return result;
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
