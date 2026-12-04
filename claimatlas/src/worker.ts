import {
  claimNextExtractionJob,
  failExtractionJob,
  requeueStaleExtractionJobs,
} from "./lib/jobs/extraction-claimer";
import { claimNextJob, failJob, requeueStaleJobs } from "./lib/jobs/claimer";

const POLL_INTERVAL_MS = 5_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  const workerId = `worker-${process.pid}`;
  let running = true;
  const stop = () => {
    running = false;
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  console.log(`[${workerId}] polling for jobs`);

  while (running) {
    try {
      const requeued = await requeueStaleJobs();
      if (requeued > 0) {
        console.log(`[${workerId}] requeued ${requeued} stale crawl job(s)`);
      }
      const requeuedExtraction = await requeueStaleExtractionJobs(60_000);
      if (requeuedExtraction > 0) {
        console.log(`[${workerId}] requeued ${requeuedExtraction} stale extraction job(s)`);
      }

      const crawlJobId = await claimNextJob(workerId);
      if (crawlJobId) {
        console.log(`[${workerId}] claimed crawl job ${crawlJobId}`);
        await failJob(crawlJobId, workerId, "no handler registered in M0 skeleton (crawl orchestrator lands M1)");
        continue;
      }

      const extractionJobId = await claimNextExtractionJob(workerId);
      if (extractionJobId) {
        console.log(`[${workerId}] claimed extraction job ${extractionJobId}`);
        await failExtractionJob(
          extractionJobId,
          workerId,
          "no handler registered in M1.2 (extraction orchestrator lands M1.2b)",
        );
        continue;
      }

      await sleep(POLL_INTERVAL_MS);
    } catch (error) {
      console.error(`[${workerId}] loop error:`, error);
      await sleep(POLL_INTERVAL_MS);
    }
  }

  console.log(`[${workerId}] shut down cleanly`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
