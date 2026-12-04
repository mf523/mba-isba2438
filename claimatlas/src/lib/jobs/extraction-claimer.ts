import type { PrismaClient } from "../../generated/prisma/client";
import { getPrisma } from "../prisma";

export async function claimNextExtractionJob(
  workerId: string,
  client: PrismaClient = getPrisma(),
): Promise<string | null> {
  const candidate = await client.extractionJob.findFirst({
    where: { status: "QUEUED" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  if (!candidate) return null;
  const now = new Date();
  const claimed = await client.extractionJob.updateMany({
    where: { id: candidate.id, status: "QUEUED" },
    data: { status: "RUNNING", claimedBy: workerId, claimedAt: now, heartbeatAt: now },
  });
  return claimed.count === 1 ? candidate.id : null;
}

export async function heartbeatExtractionJob(
  jobId: string,
  workerId: string,
  client: PrismaClient = getPrisma(),
): Promise<void> {
  await client.extractionJob.updateMany({
    where: { id: jobId, status: "RUNNING", claimedBy: workerId },
    data: { heartbeatAt: new Date() },
  });
}

export async function failExtractionJob(
  jobId: string,
  workerId: string,
  error: string,
  client: PrismaClient = getPrisma(),
): Promise<void> {
  await client.extractionJob.updateMany({
    where: { id: jobId, status: "RUNNING", claimedBy: workerId },
    data: { status: "FAILED", error },
  });
}

export async function requeueStaleExtractionJobs(
  staleMs: number,
  client: PrismaClient = getPrisma(),
): Promise<number> {
  const cutoff = new Date(Date.now() - staleMs);
  const requeued = await client.extractionJob.updateMany({
    where: { status: "RUNNING", heartbeatAt: { lt: cutoff } },
    data: { status: "QUEUED", claimedBy: null, claimedAt: null, heartbeatAt: null },
  });
  return requeued.count;
}
