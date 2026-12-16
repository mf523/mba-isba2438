import type { PrismaClient } from "../../generated/prisma/client";
import { getPrisma } from "../prisma";
import { heartbeatExtractionJob, failExtractionJob } from "./extraction-claimer";
import type { ExtractionProvider } from "../extraction/types";
import type { ExtractionResult } from "../extraction/schema";
import { selectProvider } from "../entitlements";
import { MockProvider } from "../extraction/mock";
import { normalizeText } from "../parse/normalize";

export const EXTRACTION_FALLBACK_NOTICE = "The model could not extract claims. These are unreviewed sentence candidates from the paper, not model-extracted claims.";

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
    const provider = providerOverride ?? selectProvider(paper.owner, 0).provider;
    const input = { arxivId: paper.arxivId, title: paper.title, fullText: paper.textNormalized ?? "" };

    await heartbeatExtractionJob(jobId, workerId, client);
    let heartbeatError: unknown;
    const heartbeatTimer = setInterval(() => {
      void heartbeatExtractionJob(jobId, workerId, client).catch((error: unknown) => { heartbeatError = error; });
    }, 20_000);
    let result: ExtractionResult;
    try {
      try {
        result = await provider.extract(input);
      } catch {
        result = await new MockProvider().extract(input);
      }
    } finally {
      clearInterval(heartbeatTimer);
    }
    if (heartbeatError) throw heartbeatError;

    const existing = await client.claim.findMany({ where: { paperId: paper.id }, select: { text: true } });
    const seen = new Set(existing.map((claim) => normalizeText(claim.text).toLowerCase()));
    const fresh = result.claims.filter((claim) => {
      const key = normalizeText(claim.text).toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (fresh.length > 0) {
      await client.claim.createMany({
        data: fresh.map((claim) => ({
          paperId: paper.id, text: claim.text, strengthScore: claim.strengthScore,
          isUserAuthored: false, extractionMethod: result.method,
        })),
      });
    }
    if (result.method === "MODEL") {
      for (const claim of result.claims) {
        await client.claim.updateMany({
          where: { paperId: paper.id, text: claim.text, isUserAuthored: false },
          data: { extractionMethod: "MODEL", strengthScore: claim.strengthScore },
        });
      }
    }
    await client.extractionJob.updateMany({
      where: { id: jobId, status: "RUNNING", claimedBy: workerId },
      data: { status: "DONE", error: result.method === "SENTENCE" ? EXTRACTION_FALLBACK_NOTICE : null },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await failExtractionJob(jobId, workerId, message.slice(0, 500), client);
  }
}
