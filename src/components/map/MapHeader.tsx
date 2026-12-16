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
  onFindEvidence: () => Promise<void>;
}

export default function MapHeader({ mapId, title, rootClaim, busy, onRename, onDelete, onFindEvidence }: MapHeaderProps) {
  const [finding, setFinding] = useState(false);

  async function findEvidence() {
    setFinding(true);
    try {
      await onFindEvidence();
    } finally {
      setFinding(false);
    }
  }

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
      <span className="canvas-header-actions">
        <Link href="/" className="back">← Workspace</Link>
        <span className="canvas-header-buttons">
          <button className="btn small primary" onClick={() => void findEvidence()} disabled={busy} data-testid="find-evidence">
            {finding ? "Checking evidence…" : "Find evidence"}
          </button>
          <button className="btn small" onClick={startRename} disabled={busy}>Rename</button>
          <button className="btn small danger" onClick={() => void submitDelete()} disabled={busy}>
            {confirming ? "Really delete?" : "Delete map"}
          </button>
          <a className="btn small" href={`/api/v1/maps/${mapId}/export`} download>
            Export Markdown
          </a>
        </span>
      </span>
      <div className="canvas-title-block">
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
            <span className="badge root">Starting claim</span> {rootClaim.text}
          </p>
        )}
      </div>
    </header>
  );
}
