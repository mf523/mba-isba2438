import type { PrismaClient } from "../../generated/prisma/client";
import { getPrisma } from "../prisma";

export const STALE_CLAIM_MS = 60_000;

export async function claimNextJob(
  workerId: string,
  client: PrismaClient = getPrisma(),
): Promise<string | null> {
  const now = new Date();
  const candidate = await client.crawlJob.findFirst({
    where: { status: "QUEUED" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!candidate) return null;
  const claimed = await client.crawlJob.updateMany({
    where: { id: candidate.id, status: "QUEUED" },
    data: { status: "RUNNING", claimedBy: workerId, claimedAt: now, heartbeatAt: now },
  });
  return claimed.count === 1 ? candidate.id : null;
}

export async function heartbeat(
  jobId: string,
  workerId: string,
  client: PrismaClient = getPrisma(),
): Promise<void> {
  await client.crawlJob.updateMany({
    where: { id: jobId, status: "RUNNING", claimedBy: workerId },
    data: { heartbeatAt: new Date() },
  });
}

export async function requeueStaleJobs(
  staleMs: number = STALE_CLAIM_MS,
  client: PrismaClient = getPrisma(),
): Promise<number> {
  const cutoff = new Date(Date.now() - staleMs);
  const requeued = await client.crawlJob.updateMany({
    where: { status: "RUNNING", heartbeatAt: { lt: cutoff } },
    data: { status: "QUEUED", claimedBy: null, claimedAt: null, heartbeatAt: null },
  });
  return requeued.count;
}

export async function failJob(
  jobId: string,
  workerId: string,
  error: string,
  client: PrismaClient = getPrisma(),
): Promise<void> {
  await client.crawlJob.updateMany({
    where: { id: jobId, status: "RUNNING", claimedBy: workerId },
    data: { status: "FAILED", error },
  });
}
