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
        console.log(`[${workerId}] requeued ${requeued} stale job(s)`);
      }

      const jobId = await claimNextJob(workerId);
      if (jobId) {
        console.log(`[${workerId}] claimed job ${jobId}`);
        await failJob(jobId, workerId, "no handler registered in M0 skeleton (extraction orchestrator lands M0.5)");
        console.log(`[${workerId}] job ${jobId} marked FAILED: no handler`);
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
