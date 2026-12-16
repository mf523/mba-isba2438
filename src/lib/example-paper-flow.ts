import { api } from "@/lib/client";
import { EXAMPLE_PAPER_TITLE } from "@/lib/example-paper";
import { createPaperMap, rankPaperClaims } from "@/lib/paper-map";

export type ExampleStage = "fetching" | "extracting" | "building";

interface ExtractingPaper {
  parseStatus: string;
  parseReason: string | null;
  claims: { id: string; strengthScore: number | null }[];
  extractionJobs: { status: string }[];
}

function pause(signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, 1500);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export async function createExamplePaperMap(signal: AbortSignal, onProgress: (stage: ExampleStage) => void) {
  signal.throwIfAborted();
  onProgress("fetching");
  const { paper: uploaded } = await api<{ paper: { id: string; parseStatus: string; parseReason: string | null } }>(
    "/api/v1/papers/example", { method: "POST", signal },
  );
  if (uploaded.parseStatus === "FAILED") throw new Error(uploaded.parseReason ?? "The example PDF could not be read. Please try again.");
  onProgress("extracting");
  const deadline = Date.now() + 25 * 60_000;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    const { paper } = await api<{ paper: ExtractingPaper }>(`/api/v1/papers/${uploaded.id}`, { signal });
    const job = paper.extractionJobs[0];
    if (paper.parseStatus === "FAILED") throw new Error(paper.parseReason ?? "The example PDF could not be read. Please try again.");
    if (job?.status === "FAILED" || job?.status === "CANCELLED") throw new Error("Claim extraction could not finish for the example paper. Please try again.");
    if (job?.status === "DONE") {
      const claims = rankPaperClaims(paper.claims).slice(0, 3);
      if (claims.length === 0) throw new Error("No claims could be extracted from the example paper. Please try another paper or start from your own claim.");
      signal.throwIfAborted();
      onProgress("building");
      return createPaperMap(claims.map((claim) => claim.id), EXAMPLE_PAPER_TITLE, signal);
    }
    await pause(signal);
  }
  throw new Error("The example paper is taking longer than expected to process. Please try again later.");
}
