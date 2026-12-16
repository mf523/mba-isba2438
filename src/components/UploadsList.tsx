"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiClientError } from "@/lib/client";

interface PaperRow {
  id: string;
  title: string;
  source: "UPLOAD" | "CORPUS";
  parseStatus: "OK" | "FAILED";
  createdAt: string;
}

export default function UploadsList() {
  const [uploads, setUploads] = useState<PaperRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const r = await api<{ items: PaperRow[] }>("/api/v1/papers?source=UPLOAD&limit=100");
      setUploads([...r.items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    } catch {
      setUploads([]);
    }
  }

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      void load();
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  async function rename(id: string, current: string) {
    setError(null);
    const title = window.prompt("New paper title", current);
    if (title === null) return;
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      await api(`/api/v1/papers/${id}`, { method: "PATCH", body: JSON.stringify({ title: trimmed }) });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not rename the upload.");
    }
  }

  async function remove(id: string, title: string) {
    setError(null);
    if (!window.confirm(`Delete upload “${title}” and everything built on it (claims, edges, map entries)?`)) {
      return;
    }
    try {
      await api(`/api/v1/papers/${id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not delete the upload.");
    }
  }

  return (
    <section>
      <h2>Your uploads</h2>
      {error && <p className="error-box" role="alert">{error}</p>}
      {uploads === null ? (
        <p className="muted">Loading…</p>
      ) : uploads.length === 0 ? (
        <p className="muted">No uploads yet.</p>
      ) : (
        <ul className="map-list">
          {uploads.map((p) => (
            <li key={p.id} className="upload-row">
              <Link className="upload-link" href={`/upload?paper=${encodeURIComponent(p.id)}`}>
                <span>
                  {p.title}
                  {p.parseStatus === "FAILED" ? <span className="badge failed">parse failed</span> : ""}
                </span>
                <span className="muted">{new Date(p.createdAt).toLocaleString()}</span>
              </Link>
              <button className="btn small" onClick={() => void rename(p.id, p.title)}>
                Rename
              </button>
              <button className="btn small danger" onClick={() => void remove(p.id, p.title)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
