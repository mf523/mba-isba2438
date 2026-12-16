"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiClientError } from "@/lib/client";
import { createPaperMap, loadPaperForMap, type PaperClaim } from "@/lib/paper-map";

type Stage = "idle" | "uploading" | "processing" | "picking" | "building" | "failed";

export default function UploadWorkspace({ initialPaperId }: { initialPaperId: string | null }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>(initialPaperId ? "processing" : "idle");
  const [error, setError] = useState<string | null>(null);
  const [paperId, setPaperId] = useState<string | null>(initialPaperId);
  const [claims, setClaims] = useState<PaperClaim[]>([]);
  const [extractionNotice, setExtractionNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState("");
  const [paperTitle, setPaperTitle] = useState("");
  useEffect(() => {
    if (stage !== "processing" || !paperId) return;
    const controller = new AbortController();
    const deadline = Date.now() + 25 * 60_000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const paper = await loadPaperForMap(paperId!, controller.signal);
        if (controller.signal.aborted) return;
        setPaperTitle(paper.title);
        setTitle(paper.title.slice(0, 200));
        if (paper.ready) {
          setClaims(paper.claims);
          setSelected(new Set(paper.claims.slice(0, 3).map((claim) => claim.id)));
          setExtractionNotice(paper.claims.length === 0 ? "No claims were found in this paper. Try another paper or start from your own claim." : null);
          setStage("picking");
          return;
        }
        if (Date.now() >= deadline) throw new Error("This paper is taking longer than expected. You can reopen it from Your uploads later.");
        timer = setTimeout(() => void poll(), 1500);
      } catch (error) {
        if (controller.signal.aborted) return;
        setError(error instanceof Error ? error.message : "Could not open this paper. Please try again.");
        setStage("failed");
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [paperId, stage]);

  async function upload(file: File) {
    setError(null);
    setStage("uploading");
    setPaperId(null);
    setPaperTitle("");
    setTitle("");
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
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Upload failed — try again.");
      setStage("failed");
    }
  }

  async function buildMap() {
    if (!paperId || selected.size === 0) return;
    setStage("building");
    try {
      const map = await createPaperMap(
        [...selected],
        (title.trim() || paperTitle).slice(0, 200) || "Paper map",
      );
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
      <h1>{paperTitle || (initialPaperId ? "Your paper" : "Upload a paper")}</h1>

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
              <button className="btn" onClick={() => { setError(null); setStage(paperId ? "processing" : "idle"); }}>Try again</button>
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
                  {c.strengthScore !== null && (
                    <span className="badge">{c.strengthScore}/100</span>
                  )}
                </label>
              </li>
            ))}
          </ul>
          <input
            className="text-input"
            aria-label="Map title"
            placeholder="Map title"
            maxLength={200}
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
