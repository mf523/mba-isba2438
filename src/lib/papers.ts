import type { Prisma } from "@/generated/prisma/client";

export function visiblePapersWhere(userId: string): Prisma.PaperWhereInput {
  return { OR: [{ source: "CORPUS" }, { ownerId: userId }] };
}

export function visibleClaimPapersWhere(userId: string): Prisma.ClaimWhereInput {
  return { OR: [{ paperId: null }, { paper: visiblePapersWhere(userId) }] };
}
