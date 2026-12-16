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
