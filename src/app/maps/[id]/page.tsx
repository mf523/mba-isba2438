"use client";

import { useCallback, useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiClientError } from "@/lib/client";
import MapHeader from "@/components/map/MapHeader";
import ClaimCard from "@/components/map/ClaimCard";
import Inspector from "@/components/map/Inspector";
import Tray from "@/components/map/Tray";

interface EdgeRow {
  id: string;
  relation: "SUPPORTS" | "CONTRADICTS" | "EXTENDS" | "BACKGROUND" | "RELATED";
  confidence: number | null;
  quote: string | null;
  verifyState: "UNREVIEWED" | "VERIFIED" | "REJECTED";
  gateExplanation: string | null;
  evidencePaper: { id: string; arxivId: string | null; title: string | null };
  verificationEvents: { action: string }[];
}

interface ClaimDetail {
  id: string;
  text: string;
  strengthScore: number | null;
  isUserAuthored: boolean;
  extractionMethod: "MODEL" | "SENTENCE";
  userId: string;
  edges: EdgeRow[];
}

interface MapResponse {
  map: {
    id: string;
    title: string;
    rootClaim: { id: string; text: string } | null;
    mapClaims: { claimId: string; position: number; claim: ClaimDetail }[];
  };
  tray: { id: string; text: string; strengthScore: number | null; extractionMethod: "MODEL" | "SENTENCE" }[];
}

export default function MapCanvasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Canvas mapId={id} />;
}

function Canvas({ mapId }: { mapId: string }) {
  const router = useRouter();
  const [data, setData] = useState<MapResponse | null>(null);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await api<MapResponse>(`/api/v1/maps/${mapId}`);
      setData(result);
    } catch {
      setNotFound(true);
    }
  }, [mapId]);

  useEffect(() => {
    api<{ userId: string }>("/api/v1/session")
      .then((s) => setSessionUserId(s.userId))
      .catch(() => setSessionUserId(null));

    const initial = setTimeout(load, 0);

    let poll: ReturnType<typeof setInterval> | null = null;
    const startPolling = () => {
      if (poll) return;
      poll = setInterval(load, 2000);
    };

    const es = new EventSource(`/api/v1/maps/${mapId}/events`);
    es.addEventListener("map", (event) => {
      const payload = JSON.parse((event as MessageEvent).data) as MapResponse;
      setData(payload);
    });
    es.addEventListener("deleted", () => {
      es.close();
      setNotFound(true);
    });
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) {
        startPolling();
      }
    };

    return () => {
      clearTimeout(initial);
      es.close();
      if (poll) clearInterval(poll);
    };
  }, [load, mapId]);

  async function patchMap(body: Record<string, unknown>, failureMessage: string) {
    setError(null);
    try {
      await api(`/api/v1/maps/${mapId}`, { method: "PATCH", body: JSON.stringify(body) });
      await load();
    } catch {
      setError(failureMessage);
    }
  }

  async function renameMap(title: string) {
    setBusy(true);
    await patchMap({ title }, "Could not rename the map.");
    setBusy(false);
  }

  async function deleteMap() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/maps/${mapId}`, { method: "DELETE" });
      router.push("/");
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not delete the map.");
      setBusy(false);
    }
  }

  async function findEvidence() {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/maps/${mapId}/expand`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not check for evidence.");
    }
    setBusy(false);
  }

  async function editClaim(claimId: string, text: string) {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/v1/claims/${claimId}`, { method: "PATCH", body: JSON.stringify({ text }) });
      await api(`/api/v1/maps/${mapId}/expand`, { method: "POST" });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not update the claim.");
    }
    setBusy(false);
  }

  async function deleteClaim(claimId: string) {
    setBusy(true);
    setInspecting(null);
    setError(null);
    try {
      await api(`/api/v1/claims/${claimId}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not delete the claim.");
    }
    setBusy(false);
  }

  async function patchMapClaims(mapClaims: { claimId: string; position: number }[]) {
    await patchMap({ mapClaims }, "Could not update the map.");
  }

  async function prune(claimId: string) {
    setInspecting(null);
    if (!data) return;
    await patchMapClaims(
      data.map.mapClaims
        .filter((mc) => mc.claimId !== claimId)
        .map((mc, i) => ({ claimId: mc.claimId, position: i })),
    );
  }

  async function promote(claimId: string) {
    if (!data) return;
    await patchMapClaims([
      ...data.map.mapClaims.map((mc) => ({ claimId: mc.claimId, position: mc.position })),
      { claimId, position: data.map.mapClaims.length },
    ]);
  }

  async function verify(edge: EdgeRow, action: "VERIFIED" | "REJECTED") {
    setError(null);
    try {
      await api(`/api/v1/edges/${edge.id}/verify`, {
        method: "PATCH",
        body: JSON.stringify({ action }),
      });
      await load();
    } catch {
      setError("Could not record verification.");
    }
  }

  async function removeEdge(edge: EdgeRow) {
    setError(null);
    try {
      await api(`/api/v1/edges/${edge.id}`, { method: "DELETE" });
      await load();
    } catch {
      setError("Could not remove the link.");
    }
  }

  if (notFound) {
    return (
      <main className="workspace">
        <p className="error-box" role="alert">Map not found.</p>
        <Link href="/" className="btn">Back to workspace</Link>
      </main>
    );
  }
  if (!data) {
    return <main className="workspace"><p className="muted">Loading map…</p></main>;
  }

  const { map, tray } = data;
  const claimById = new Map(map.mapClaims.map((mc) => [mc.claimId, mc.claim]));
  const inspectingClaim = inspecting ? claimById.get(inspecting) ?? null : null;

  return (
    <main className={`workspace wide ${inspectingClaim ? "with-inspector" : ""}`}>
      <MapHeader
        mapId={mapId}
        title={map.title}
        rootClaim={map.rootClaim}
        busy={busy}
        onFindEvidence={findEvidence}
        onRename={renameMap}
        onDelete={deleteMap}
      />

      {error && <p className="error-box" role="alert">{error}</p>}

      <div className="map-body">
        <section className="canvas" data-testid="canvas">
          {map.mapClaims.length === 0 ? (
            <p className="muted">No claims on this map yet — add some from the suggestions below.</p>
          ) : (
            <ul className="claim-grid">
              {map.mapClaims.map(({ claim }) => (
                <ClaimCard
                  key={claim.id}
                  claim={claim}
                  isRoot={map.rootClaim?.id === claim.id}
                  open={inspecting === claim.id}
                  owned={Boolean(sessionUserId && claim.isUserAuthored && claim.userId === sessionUserId)}
                  busy={busy}
                  onInspect={() => setInspecting(claim.id)}
                  onPrune={() => void prune(claim.id)}
                  onEdit={(text) => editClaim(claim.id, text)}
                  onDelete={() => deleteClaim(claim.id)}
                />
              ))}
            </ul>
          )}
        </section>

        <Inspector
          claim={inspectingClaim}
          busy={busy}
          onClose={() => setInspecting(null)}
          onVerify={verify}
          onRemove={removeEdge}
        />
      </div>

      <Tray items={tray} busy={busy} onPromote={promote} />
    </main>
  );
}
