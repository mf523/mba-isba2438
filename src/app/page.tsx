"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api } from "@/lib/client";
import { createExamplePaperMap, type ExampleStage } from "@/lib/example-paper-flow";
import AuthErrorNote from "@/components/AuthErrorNote";
import UploadsList from "@/components/UploadsList";

interface MapRow {
  id: string;
  title: string;
  createdAt: string;
}

export default function WorkspacePage() {
  const [maps, setMaps] = useState<MapRow[] | null>(null);
  const [exampleStage, setExampleStage] = useState<ExampleStage | null>(null);
  const [exampleError, setExampleError] = useState<string | null>(null);
  const exampleRequest = useRef<AbortController | null>(null);
  const router = useRouter();

  useEffect(() => () => exampleRequest.current?.abort(), []);

  async function tryExample() {
    if (exampleRequest.current) return;
    const controller = new AbortController();
    exampleRequest.current = controller;
    setExampleError(null);
    try {
      const map = await createExamplePaperMap(controller.signal, setExampleStage);
      if (!controller.signal.aborted) router.push(`/maps/${map.id}`);
    } catch (error) {
      if (!controller.signal.aborted) setExampleError(error instanceof Error ? error.message : "Could not prepare the example paper. Please try again.");
    } finally {
      if (!controller.signal.aborted) setExampleStage(null);
      exampleRequest.current = null;
    }
  }

  useEffect(() => {
    api<{ items: MapRow[] }>("/api/v1/maps")
      .then((r) => setMaps(r.items))
      .catch(() => setMaps([]));
  }, []);

  return (
    <main className="workspace">
      <header className="workspace-header">
        <div>
          <h1>ClaimAtlas</h1>
          <p className="tagline">Turn a paper or your own claim into a verifiable map of supporting and contradicting evidence.</p>
        </div>
      </header>

      <AuthErrorNote />

      <div className="actions">
        <Link className="btn primary" href="/upload">Upload a paper</Link>
        <button className="btn" type="button" disabled={exampleStage !== null} onClick={() => void tryExample()}>
          Try an example paper
        </button>
        <Link className="btn" href="/maps/new">Start from your own claim</Link>
      </div>

      {exampleStage && (
        <p className="muted" role="status">
          {exampleStage === "fetching" ? "Downloading and parsing the example paper from arXiv…"
            : exampleStage === "extracting" ? "Extracting claims from Attention Is All You Need…"
            : "Selecting claims and building the example evidence map…"}
        </p>
      )}
      {exampleError && <p className="error-box" role="alert">{exampleError}</p>}

      <section>
        <h2>Your maps</h2>
        {maps === null ? (
          <p className="muted">Loading…</p>
        ) : maps.length === 0 ? (
          <p className="muted">No maps yet — upload a paper or start from a claim.</p>
        ) : (
          <ul className="map-list">
            {maps.map((m) => (
              <li key={m.id}>
                <Link href={`/maps/${m.id}`}>{m.title}</Link>
                <span className="muted">{new Date(m.createdAt).toLocaleString()}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <UploadsList />
    </main>
  );
}
