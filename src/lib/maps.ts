import { getPrisma } from "@/lib/prisma";
import { ApiError } from "@/lib/http/errors";
import { evidenceForDisplay, independentEvidence, paperIdentitySelect } from "@/lib/evidence";
import { visibleClaimPapersWhere, visiblePapersWhere } from "@/lib/papers";
import { normalizeText } from "@/lib/parse/normalize";

export async function mapWithEvidence(mapId: string, userId: string) {
  const prisma = getPrisma();
  const map = await prisma.map.findFirst({
    where: { id: mapId, ownerId: userId },
    include: {
      rootClaim: { where: visibleClaimPapersWhere(userId), select: { id: true, text: true } },
      mapClaims: {
        where: { claim: visibleClaimPapersWhere(userId) },
        orderBy: { position: "asc" },
        include: {
          claim: {
            include: {
              paper: { select: paperIdentitySelect },
              edges: {
                where: { deletedAt: null, evidencePaper: visiblePapersWhere(userId) },
                orderBy: { id: "asc" },
                include: {
                  evidencePaper: { select: paperIdentitySelect },
                  verificationEvents: { orderBy: { createdAt: "desc" }, take: 1 },
                },
              },
            },
          },
        },
      },
      crawlJobs: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  if (!map) throw new ApiError("NOT_FOUND", "map not found");

  return {
    ...map,
    mapClaims: map.mapClaims.map(({ claim, ...entry }) => {
      const { paper, ...details } = claim;
      return { ...entry, claim: { ...details, edges: independentEvidence(paper, claim.edges).map(evidenceForDisplay) } };
    }),
  };
}

function claimKey(text: string): string {
  return normalizeText(text).toLowerCase();
}

export async function mapDetailPayload(mapId: string, userId: string) {
  const map = await mapWithEvidence(mapId, userId);
  const prisma = getPrisma();
  const seen = new Set(map.mapClaims.map(({ claim }) => claimKey(claim.text)));
  if (map.rootClaim) seen.add(claimKey(map.rootClaim.text));
  const tray: { id: string; text: string; strengthScore: number | null; extractionMethod: "MODEL" | "SENTENCE" }[] = [];
  const batchSize = 50;
  let cursor: string | undefined;

  while (tray.length < 10) {
    const candidates = await prisma.claim.findMany({
      where: {
        isUserAuthored: false,
        paper: visiblePapersWhere(userId),
        mapClaims: { none: { mapId } },
        edges: { some: { deletedAt: null, evidencePaper: visiblePapersWhere(userId) } },
      },
      orderBy: [{ strengthScore: { sort: "desc", nulls: "last" } }, { id: "asc" }],
      take: batchSize,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: {
        id: true, text: true, strengthScore: true, extractionMethod: true,
        paper: { select: paperIdentitySelect },
        edges: {
          where: { deletedAt: null, evidencePaper: visiblePapersWhere(userId) },
          select: { evidencePaper: { select: paperIdentitySelect } },
        },
      },
    });
    for (const claim of candidates) {
      const key = claimKey(claim.text);
      if (seen.has(key) || independentEvidence(claim.paper, claim.edges).length === 0) continue;
      seen.add(key);
      tray.push({ id: claim.id, text: claim.text, strengthScore: claim.strengthScore, extractionMethod: claim.extractionMethod });
      if (tray.length === 10) break;
    }
    if (candidates.length < batchSize) break;
    cursor = candidates[candidates.length - 1].id;
  }

  return { map, tray };
}
