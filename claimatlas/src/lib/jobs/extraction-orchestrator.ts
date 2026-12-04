import type { PrismaClient } from "../../generated/prisma/client";
import { getPrisma } from "../prisma";
import { heartbeatExtractionJob, failExtractionJob } from "./extraction-claimer";
import { MockProvider } from "../extraction/mock";
import { HostedOllamaProvider, hostedOllamaConfigFromEnv } from "../extraction/hosted";
import type { ExtractionProvider } from "../extraction/types";

export function getProvider(): ExtractionProvider {
  const hosted = hostedOllamaConfigFromEnv();
  if (hosted) return new HostedOllamaProvider(hosted);
  return new MockProvider();
}

export async function runExtractionJob(
  jobId: string,
  workerId: string,
  client: PrismaClient = getPrisma(),
): Promise<void> {
  try {
    const job = await client.extractionJob.findUnique({
      where: { id: jobId },
      include: { paper: { select: { id: true, arxivId: true, title: true, textNormalized: true } } },
    });
    if (!job || job.status !== "RUNNING" || job.claimedBy !== workerId) return;
    const paper = job.paper;

    await heartbeatExtractionJob(jobId, workerId, client);
    const provider = getProvider();
    const result = await provider.extract({
      arxivId: paper.arxivId,
      title: paper.title ?? "",
      fullText: paper.textNormalized ?? "",
    });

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
