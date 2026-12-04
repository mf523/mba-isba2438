"use client";

import { useCallback, useEffect, useState, use } from "react";
import Link from "next/link";
import { api } from "@/lib/client";

interface EdgeRow {
  id: string;
  relation: "SUPPORTS" | "CONTRADICTS" | "EXTENDS" | "BACKGROUND";
  confidence: number | null;
  quote: string | null;
  verifyState: "UNVERIFIED" | "VERIFIED" | "REJECTED";
  evidencePaper: { id: string; arxivId: string | null; title: string | null };
  verificationEvents: { action: string }[];
}

interface ClaimDetail {
  id: string;
  text: string;
  strengthScore: number | null;
  isUserAuthored: boolean;
  edges: EdgeRow[];
}

interface MapResponse {
  map: {
    id: string;
    title: string;
    rootClaim: { id: string; text: string } | null;
    mapClaims: { claimId: string; position: number; claim: ClaimDetail }[];
  };
  tray: { id: string; text: string; strengthScore: number | null }[];
}

export default function MapCanvasPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Canvas mapId={id} />;
}

function Canvas({ mapId }: { mapId: string }) {
  const [data, setData] = useState<MapResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [inspecting, setInspecting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<MapResponse>(`/api/v1/maps/${mapId}`);
      setData(result);
    } catch {
      setNotFound(true);
    }
  }, [mapId]);

  useEffect(() => {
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
  const inspectingClaim = inspecting ? claimById.get(inspecting) : null;

  async function patchMap(mapClaims: { claimId: string; position: number }[]) {
    setError(null);
    try {
      await api(`/api/v1/maps/${mapId}`, {
        method: "PATCH",
        body: JSON.stringify({ mapClaims }),
      });
      await load();
    } catch {
      setError("Could not update the map.");
    }
  }

  async function prune(claimId: string) {
    setInspecting(null);
    await patchMap(
      map.mapClaims
        .filter((mc) => mc.claimId !== claimId)
        .map((mc, i) => ({ claimId: mc.claimId, position: i })),
    );
  }

  async function promote(claimId: string) {
    await patchMap([
      ...map.mapClaims.map((mc) => ({ claimId: mc.claimId, position: mc.position })),
      { claimId, position: map.mapClaims.length },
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

  return (
    <main className={`workspace wide ${inspectingClaim ? "with-inspector" : ""}`}>
      <header className="canvas-header">
        <Link href="/" className="back">← Workspace</Link>
        <div>
          <h1 data-testid="map-title">{map.title}</h1>
          {map.rootClaim && (
            <p className="root-claim" data-testid="root-claim">
              <span className="badge root">root</span> {map.rootClaim.text}
            </p>
          )}
        </div>
        <a className="btn" href={`/api/v1/maps/${mapId}/export`} download>
          Export Markdown
        </a>
      </header>

      {error && <p className="error-box" role="alert">{error}</p>}

      <section className="canvas" data-testid="canvas">
        {map.mapClaims.length === 0 ? (
          <p className="muted">No claims on this map yet — promote some from the tray below.</p>
        ) : (
          <ul className="claim-grid">
            {map.mapClaims.map(({ claim }) => (
              <li
                key={claim.id}
                className={`claim-card ${inspecting === claim.id ? "open" : ""} ${map.rootClaim?.id === claim.id ? "root" : ""}`}
                data-testid="claim-card"
              >
                <div className="claim-card-head">
                  <button className="claim-text" onClick={() => setInspecting(claim.id)}>
                    {claim.text}
                  </button>
                  <button
                    className="icon-btn"
                    title="Remove from map"
                    onClick={() => prune(claim.id)}
                  >
                    ✕
                  </button>
                </div>
                <p className="muted">
                  {claim.edges.length === 0
                    ? "no evidence linked"
                    : `${claim.edges.length} evidence link${claim.edges.length === 1 ? "" : "s"}`}
                  {claim.strengthScore !== null ? ` · strength ${claim.strengthScore}/100` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {inspectingClaim && (
        <aside className="inspector" data-testid="inspector">
          <header>
            <h2>Inspector</h2>
            <button className="icon-btn" onClick={() => setInspecting(null)}>✕</button>
          </header>
          <p className="inspector-claim">{inspectingClaim.text}</p>
          {inspectingClaim.edges.length === 0 ? (
            <p className="muted">No evidence for this claim in the corpus yet.</p>
          ) : (
            <ul className="edge-list">
              {inspectingClaim.edges.map((edge) => {
                const state = edge.verificationEvents[0]?.action ?? edge.verifyState;
                return (
                  <li key={edge.id} data-testid="edge-row">
                    <p>
                      <span className={`badge ${edge.relation.toLowerCase()} ${state.toLowerCase()}`}>
                        {edge.relation} · {state}
                      </span>
                    </p>
                    <p className="edge-paper">{edge.evidencePaper.title ?? "Untitled"}</p>
                    {edge.evidencePaper.arxivId && (
                      <p className="muted">arXiv:{edge.evidencePaper.arxivId}</p>
                    )}
                    {edge.confidence !== null && (
                      <p className="muted">confidence {(edge.confidence * 100).toFixed(0)}%</p>
                    )}
                    {edge.quote && <blockquote>{edge.quote}</blockquote>}
                    <div className="verify-actions">
                      <button
                        className="btn small"
                        onClick={() => verify(edge, "VERIFIED")}
                      >
                        ✓ Verify
                      </button>
                      <button
                        className="btn small danger"
                        onClick={() => verify(edge, "REJECTED")}
                      >
                        ✕ Reject
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      )}

      <section className="tray">
        <h2>Tray — claims from the corpus</h2>
        {tray.length === 0 ? (
          <p className="muted">Nothing to promote yet.</p>
        ) : (
          <ul className="tray-list">
            {tray.map((c) => (
              <li key={c.id}>
                <span>{c.text}</span>
                <button className="btn small" onClick={() => promote(c.id)}>
                  + Promote
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
