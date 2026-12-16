import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { withIdempotency } from "@/lib/http/idempotency";
import { paperIdentitySelect } from "@/lib/evidence";
import { visibleClaimPapersWhere, visiblePapersWhere } from "@/lib/papers";
import { assessEvidenceLinks, evidenceCandidates } from "@/lib/evidence-assessment";
import type { EvidencePair } from "@/lib/extraction/ollama";
import { normalizeText } from "@/lib/parse/normalize";

type Params = { params: Promise<{ id: string }> };

export const POST = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const prisma = getPrisma();
    const map = await prisma.map.findFirst({ where: { id, ownerId: user.id }, select: { id: true } });
    if (!map) throw new ApiError("NOT_FOUND", "map not found");

    return await withIdempotency(request, user.id, async () => {
      const claims = await prisma.claim.findMany({
        where: { mapClaims: { some: { mapId: id } }, ...visibleClaimPapersWhere(user.id) },
        include: {
          paper: { select: paperIdentitySelect },
          edges: { select: { id: true, evidencePaperId: true, judgedByModel: true, deletedAt: true } },
        },
      });
      const papers = await prisma.paper.findMany({
        where: { ...visiblePapersWhere(user.id), parseStatus: "OK" },
        select: { ...paperIdentitySelect, textNormalized: true, fullText: true },
      });
      const pairs: EvidencePair[] = [];
      const claimByPair = new Map<string, (typeof claims)[number]>();
      for (const claim of claims) {
        const candidates = evidenceCandidates(claim, papers, claim.edges.filter((edge) => !edge.deletedAt).map((edge) => edge.evidencePaperId));
        for (const paper of candidates) {
          if (claim.edges.some((edge) => edge.evidencePaperId === paper.id && edge.judgedByModel)) continue;
          const pairId = `${claim.id}:${paper.id}`;
          pairs.push({ id: pairId, claim: claim.text, paper: { ...paper, fullText: paper.textNormalized ?? paper.fullText } });
          claimByPair.set(pairId, claim);
        }
      }
      const assessments = new Map((await assessEvidenceLinks(pairs)).map((assessment) => [assessment.id, assessment]));
      let edgesCreated = 0;
      for (const pair of pairs) {
        const claim = claimByPair.get(pair.id)!;
        const assessment = assessments.get(pair.id);
        const where = { claimId: claim.id, evidencePaperId: pair.paper.id };
        const existing = claim.edges.find((edge) => edge.evidencePaperId === pair.paper.id);
        if (!assessment || assessment.relation === "UNRELATED") {
          if (existing) {
            await prisma.edge.updateMany({ where, data: { deletedAt: new Date(), judgedByModel: true } });
          }
          continue;
        }
        const data = {
          relation: assessment.relation,
          quote: assessment.quote,
          quoteNormalized: normalizeText(assessment.quote).toLowerCase(),
          confidence: null,
          judgedByModel: assessment.judgedByModel,
          gateExplanation: assessment.explanation,
          verifyState: "UNREVIEWED" as const,
          deletedAt: null,
        };
        await prisma.edge.upsert({
          where: { claimId_evidencePaperId: where },
          create: { ...where, ...data },
          update: data,
        });
        if (!existing) edgesCreated += 1;
      }
      return { status: 200, body: { edgesCreated } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
