import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { withIdempotency } from "@/lib/http/idempotency";
import { isSamePaper, paperIdentitySelect } from "@/lib/evidence";
import { visibleClaimPapersWhere } from "@/lib/papers";

type Params = { params: Promise<{ id: string }> };

const STOP_WORDS = new Set([
  "about", "above", "after", "again", "against", "because", "before", "below", "between", "both",
  "cannot", "could", "does", "doing", "down", "during", "each", "few", "from", "further", "had",
  "has", "have", "having", "into", "itself", "just", "more", "most", "only", "other", "over",
  "same", "should", "some", "such", "than", "that", "their", "them", "then", "there", "these",
  "they", "this", "those", "through", "under", "until", "very", "what", "when", "where", "which",
  "while", "with", "would", "your",
]);

function significantWords(text: string): string[] {
  return [...new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 4 && !STOP_WORDS.has(w)),
  )];
}

function firstSentenceContaining(text: string, words: string[]): string | null {
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    const lower = sentence.toLowerCase();
    if (words.some((w) => lower.includes(w))) return sentence.slice(0, 300);
  }
  return null;
}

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
        include: { paper: { select: paperIdentitySelect } },
      });
      const corpusPapers = await prisma.paper.findMany({
        where: { source: "CORPUS", parseStatus: "OK" },
        select: { ...paperIdentitySelect, textNormalized: true },
      });

      let edgesCreated = 0;
      for (const claim of claims) {
        const words = significantWords(claim.text);
        if (words.length === 0) continue;
        const scored = corpusPapers
          .filter((p) => !isSamePaper(claim.paper, p))
          .map((p) => {
            const haystack = `${p.title ?? ""} ${p.textNormalized ?? ""}`.toLowerCase();
            const hits = words.filter((w) => haystack.includes(w)).length;
            return { paper: p, hits };
          })
          .filter((s) => s.hits >= 2)
          .sort((a, b) => b.hits - a.hits)
          .slice(0, 3);

        for (const { paper, hits } of scored) {
          const quote =
            firstSentenceContaining(paper.textNormalized ?? "", words) ??
            paper.title ??
            "no matched quote";
          const created = await prisma.edge.createMany({
            data: [
              {
                claimId: claim.id,
                evidencePaperId: paper.id,
                relation: hits >= Math.max(3, Math.ceil(words.length / 2)) ? "SUPPORTS" : "EXTENDS",
                quote,
                quoteNormalized: quote.toLowerCase(),
                confidence: Math.min(0.9, 0.4 + hits * 0.1),
              },
            ],
            skipDuplicates: true,
          });
          edgesCreated += created.count;
        }
      }
      return { status: 200, body: { edgesCreated } };
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
