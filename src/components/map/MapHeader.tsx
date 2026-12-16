"use client";

import { useState } from "react";
import Link from "next/link";

interface MapHeaderProps {
  mapId: string;
  title: string;
  rootClaim: { id: string; text: string } | null;
  busy: boolean;
  onRename: (title: string) => Promise<void>;
  onDelete: () => Promise<void>;
}

export default function MapHeader({ mapId, title, rootClaim, busy, onRename, onDelete }: MapHeaderProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(title);
  const [confirming, setConfirming] = useState(false);

  function startRename() {
    setDraft(title);
    setEditing(true);
  }

  async function submitRename() {
    const next = draft.trim();
    setEditing(false);
    if (next && next !== title) await onRename(next);
  }

  async function submitDelete() {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    await onDelete();
  }

  return (
    <header className="canvas-header">
      <Link href="/" className="back">← Workspace</Link>
      <div>
        {editing ? (
          <span className="rename-row">
            <input
              aria-label="Map title"
              value={draft}
              maxLength={200}
              autoFocus
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitRename();
                if (e.key === "Escape") setEditing(false);
              }}
            />
            <button className="btn small" onClick={() => void submitRename()} disabled={busy}>Save</button>
            <button className="btn small" onClick={() => setEditing(false)}>Cancel</button>
          </span>
        ) : (
          <h1 data-testid="map-title" onClick={startRename} title="Click to rename">
            {title}
          </h1>
        )}
        {rootClaim && (
          <p className="root-claim" data-testid="root-claim">
            <span className="badge root">root</span> {rootClaim.text}
          </p>
        )}
      </div>
      <span className="canvas-header-actions">
        <button className="btn small" onClick={startRename} disabled={busy}>Rename</button>
        <button className="btn small danger" onClick={() => void submitDelete()} disabled={busy}>
          {confirming ? "Really delete?" : "Delete map"}
        </button>
        <a className="btn" href={`/api/v1/maps/${mapId}/export`} download>
          Export Markdown
        </a>
      </span>
    </header>
  );
}
