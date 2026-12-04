import { getPrisma } from "@/lib/prisma";
import { ApiError } from "@/lib/http/errors";

export async function mapDetailPayload(mapId: string, userId: string) {
  const prisma = getPrisma();
  const map = await prisma.map.findFirst({
    where: { id: mapId, ownerId: userId },
    include: {
      rootClaim: { select: { id: true, text: true } },
      mapClaims: {
        orderBy: { position: "asc" },
        include: {
          claim: {
            include: {
              edges: {
                where: { deletedAt: null },
                orderBy: { id: "asc" },
                include: {
                  evidencePaper: { select: { id: true, arxivId: true, title: true } },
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

  const tray = await prisma.claim.findMany({
    where: {
      isUserAuthored: false,
      mapClaims: { none: { mapId } },
      edges: { some: { deletedAt: null } },
    },
    orderBy: [{ strengthScore: { sort: "desc", nulls: "last" } }, { id: "asc" }],
    take: 10,
    select: { id: true, text: true, strengthScore: true },
  });

  return { map, tray };
}
