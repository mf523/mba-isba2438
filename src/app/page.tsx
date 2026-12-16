"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/client";
import AuthErrorNote from "@/components/AuthErrorNote";
import UploadsList from "@/components/UploadsList";

interface MapRow {
  id: string;
  title: string;
  createdAt: string;
}

export default function WorkspacePage() {
  const [maps, setMaps] = useState<MapRow[] | null>(null);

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
        <Link className="btn" href="/maps/new">Start from your own claim</Link>
      </div>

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
