import { getPrisma } from "./prisma";

export const ANON_UPLOAD_LIMIT_PER_HOUR = 3;

export async function uploadsInLastHour(userId: string): Promise<number> {
  const since = new Date(Date.now() - 60 * 60 * 1000);
  return getPrisma().paper.count({
    where: { source: "UPLOAD", ownerId: userId, createdAt: { gte: since } },
  });
}

