import type { PrismaClient } from "../../generated/prisma/client";
import { getPrisma } from "../prisma";
import { heartbeatExtractionJob, failExtractionJob } from "./extraction-claimer";
import type { ExtractionProvider } from "../extraction/types";
import { selectProvider, trialGrantsUsed } from "../entitlements";

export async function runExtractionJob(
  jobId: string,
  workerId: string,
  client: PrismaClient = getPrisma(),
  providerOverride?: ExtractionProvider,
): Promise<void> {
  try {
    const job = await client.extractionJob.findUnique({
      where: { id: jobId },
      include: {
        paper: {
          select: { id: true, arxivId: true, title: true, textNormalized: true, ownerId: true, owner: { select: { id: true, plan: true, isAnonymous: true } } },
        },
      },
    });
    if (!job || job.status !== "RUNNING" || job.claimedBy !== workerId) return;
    const paper = job.paper;

    const subject = paper.owner;

    await heartbeatExtractionJob(jobId, workerId, client);
    const trialUsed = subject ? await trialGrantsUsed(subject.id) : 0;
    const { provider: selected, tier, chargeTrial } = selectProvider(subject, trialUsed);
    const provider: ExtractionProvider = providerOverride ?? selected;
    const result = await provider.extract({
      arxivId: paper.arxivId,
      title: paper.title ?? "",
      fullText: paper.textNormalized ?? "",
    });

    if (chargeTrial && tier === "FREE_TRIAL") {
      const usedAfter = await client.creditEntry.count({
        where: { userId: subject!.id, kind: "GRANT" },
      });
      if (usedAfter < 5) {
        await client.creditEntry.create({
          data: {
            userId: subject!.id,
            kind: "GRANT",
            amountCents: 0,
            balanceAfter: usedAfter + 1,
            idempotencyKey: `trial-extract-${jobId}`,
          },
        });
      }
    }

    const existing = await client.claim.findMany({
      where: { paperId: paper.id },
      select: { text: true },
    });
    const seen = new Set(existing.map((c) => c.text));
    const fresh = result.claims.filter((c) => !seen.has(c.text));
    if (fresh.length > 0) {
      await client.claim.createMany({
        data: fresh.map((c) => ({
          paperId: paper.id,
          text: c.text,
          strengthScore: c.strengthScore,
          isUserAuthored: false,
        })),
      });
    }

    await client.extractionJob.updateMany({
      where: { id: jobId, status: "RUNNING", claimedBy: workerId },
      data: { status: "DONE", error: null },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failExtractionJob(jobId, workerId, message.slice(0, 500), client);
  }
}
