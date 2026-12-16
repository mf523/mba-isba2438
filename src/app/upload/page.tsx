"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiClientError } from "@/lib/client";

interface ClaimRow {
  id: string;
  text: string;
  strengthScore: number | null;
  isUserAuthored: boolean;
  extractionMethod: "MODEL" | "SENTENCE";
}

interface PaperResponse {
  paper: {
    id: string;
    title: string | null;
    parseStatus: "PENDING" | "PARSING" | "OK" | "FAILED";
    parseReason: string | null;
    claims: ClaimRow[];
    extractionJobs: { status: string; error: string | null }[];
  };
}

type Stage = "idle" | "uploading" | "processing" | "picking" | "building" | "failed";

export default function UploadPage() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>("idle");
  const [error, setError] = useState<string | null>(null);
  const [paperId, setPaperId] = useState<string | null>(null);
  const [claims, setClaims] = useState<ClaimRow[]>([]);
  const [extractionNotice, setExtractionNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("");
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const startPolling = useCallback(
    (id: string) => {
      stopPolling();
      pollRef.current = setInterval(async () => {
        try {
          const { paper } = await api<PaperResponse>(`/api/v1/papers/${id}`);
          const job = paper.extractionJobs[0];
          if (job?.status === "FAILED") {
            stopPolling();
            setError("Claim extraction could not finish. Please try again.");
            setStage("failed");
          } else if (paper.parseStatus === "FAILED") {
            stopPolling();
            setError(paper.parseReason ?? "The PDF could not be parsed.");
            setStage("failed");
          } else if (paper.parseStatus === "OK" && (paper.claims.length > 0 || job?.status === "DONE")) {
            stopPolling();
            const sorted = [...paper.claims].sort(
              (a, b) => (b.strengthScore ?? -1) - (a.strengthScore ?? -1),
            );
            setClaims(sorted);
            setExtractionNotice(job?.error ?? (sorted.length === 0 ? "No claims were found in this paper. Try another paper or start from your own claim." : null));
            setSelected(new Set(sorted.slice(0, 3).map((c) => c.id)));
            setStage("picking");
          }
        } catch {
          /* transient — keep polling */
        }
      }, 1500);
    },
    [stopPolling],
  );

  async function upload(file: File) {
    setError(null);
    setStage("uploading");
    setExtractionNotice(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const { paper } = await api<{ paper: { id: string } }>("/api/v1/papers", {
        method: "POST",
        body: form,
      });
      setPaperId(paper.id);
      setStage("processing");
      startPolling(paper.id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Upload failed — try again.");
      setStage("failed");
    }
  }

  async function buildMap() {
    if (!paperId || selected.size === 0) return;
    setStage("building");
    try {
      const { map } = await api<{ map: { id: string } }>("/api/v1/maps", {
        method: "POST",
        body: JSON.stringify({
          title: title || claims.find((c) => selected.has(c.id))?.text.slice(0, 80) || "Paper map",
          mapClaims: [...selected].map((claimId, position) => ({ claimId, position })),
        }),
      });
      await api(`/api/v1/maps/${map.id}/expand`, { method: "POST" });
      router.push(`/maps/${map.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not build the map.");
      setStage("picking");
    }
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <main className="workspace">
      <h1>Upload a paper</h1>

      {(stage === "idle" || stage === "failed") && (
        <>
          <label className="file-drop" htmlFor="pdf">
            <input
              id="pdf"
              type="file"
              accept="application/pdf"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload(file);
              }}
            />
            <span>Choose a PDF (≤ 50 MB)</span>
          </label>
          {stage === "failed" && (
            <p className="error-box" role="alert">
              {error}{" "}
              <button className="btn" onClick={() => setStage("idle")}>Try again</button>
            </p>
          )}
        </>
      )}

      {stage === "uploading" && <p className="muted">Uploading…</p>}

      {stage === "processing" && (
        <p className="muted" data-testid="progress">
          Parsing and extracting claims — this can take a moment…
        </p>
      )}

      {(stage === "picking" || stage === "building") && (
        <section>
          <h2>Pick the claims to map</h2>
          {extractionNotice && <p className="muted" role="status">{extractionNotice}</p>}
          <p className="muted">The first 3 are pre-selected — override freely.</p>
          <ul className="claim-pick">
            {claims.map((c) => (
              <li key={c.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.has(c.id)}
                    onChange={() => toggle(c.id)}
                  />
                  <span>{c.text}</span>
                  {c.extractionMethod === "SENTENCE" && <span className="badge">Sentence candidate</span>}
                  {c.strengthScore !== null && (
                    <span className="badge">{c.strengthScore}/100</span>
                  )}
                </label>
              </li>
            ))}
          </ul>
          <input
            className="text-input"
            placeholder="Map title (optional)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button className="btn primary" onClick={buildMap} disabled={selected.size === 0 || stage === "building"}>
            {stage === "building" ? "Assembling map…" : "Build map"}
          </button>
        </section>
      )}

      {error && stage !== "failed" && <p className="error-box" role="alert">{error}</p>}
    </main>
  );
}
