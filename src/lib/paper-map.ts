import { api } from "@/lib/client";

export function rankPaperClaims<T extends { strengthScore: number | null }>(claims: T[]): T[] {
  return [...claims].sort((a, b) => (b.strengthScore ?? -1) - (a.strengthScore ?? -1));
}

export async function createPaperMap(claimIds: string[], title: string, signal?: AbortSignal) {
  const { map } = await api<{ map: { id: string } }>("/api/v1/maps", {
    method: "POST", signal,
    body: JSON.stringify({ title, mapClaims: claimIds.map((claimId, position) => ({ claimId, position })) }),
  });
  await api(`/api/v1/maps/${map.id}/expand`, { method: "POST", signal });
  return map;
}

export interface PaperClaim {
  id: string;
  text: string;
  strengthScore: number | null;
  isUserAuthored: boolean;
  extractionMethod: "MODEL" | "SENTENCE";
}

export async function loadPaperForMap(id: string, signal?: AbortSignal) {
  const { paper } = await api<{ paper: {
    id: string;
    title: string | null;
    parseStatus: string;
    parseReason: string | null;
    claims: PaperClaim[];
    extractionJobs: { status: string }[];
  } }>(`/api/v1/papers/${encodeURIComponent(id)}`, { signal });
  if (paper.parseStatus === "FAILED") throw new Error(paper.parseReason ?? "The PDF could not be parsed.");
  const job = paper.extractionJobs[0];
  if (job?.status === "FAILED" || job?.status === "CANCELLED") {
    throw new Error("Claim extraction could not finish. Please try uploading the paper again.");
  }
  return {
    id: paper.id,
    title: paper.title || "Untitled paper",
    claims: rankPaperClaims(paper.claims),
    ready: paper.parseStatus === "OK" && (paper.claims.length > 0 || !job || job.status === "DONE"),
  };
}
