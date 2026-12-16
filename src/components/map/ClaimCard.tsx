"use client";

import { useState } from "react";

interface ClaimCardProps {
  claim: {
    id: string;
    text: string;
    strengthScore: number | null;
    isUserAuthored: boolean;
    extractionMethod?: "MODEL" | "SENTENCE";
    edges: unknown[];
  };
  isRoot: boolean;
  open: boolean;
  owned: boolean;
  busy: boolean;
  onInspect: () => void;
  onPrune: () => void;
  onEdit: (text: string) => Promise<void>;
  onDelete: () => Promise<void>;
}

export default function ClaimCard({ claim, isRoot, open, owned, busy, onInspect, onPrune, onEdit, onDelete }: ClaimCardProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(claim.text);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  function startEdit() {
    setDraft(claim.text);
    setEditing(true);
  }

  async function submitEdit() {
    const next = draft.trim();
    setEditing(false);
    if (next && next !== claim.text) await onEdit(next);
  }

  async function submitDelete() {
    if (!confirmingDelete) {
      setConfirmingDelete(true);
      return;
    }
    await onDelete();
  }

  return (
    <li
      className={`claim-card ${open ? "open" : ""} ${isRoot ? "root" : ""}`}
      data-testid="claim-card"
    >
      <div className="claim-card-head">
        {editing ? (
          <span className="claim-edit-row">
            <textarea
              aria-label="Claim text"
              value={draft}
              maxLength={500}
              rows={3}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button className="btn small" onClick={() => void submitEdit()} disabled={busy}>Save</button>
            <button className="btn small" onClick={() => setEditing(false)}>Cancel</button>
          </span>
        ) : (
          <button className="claim-text" onClick={onInspect}>
            {claim.text}
          </button>
        )}
        <button className="icon-btn" title="Remove from map" onClick={onPrune} disabled={busy}>
          Remove
        </button>
        {owned && !editing && (
          <>
            <button className="icon-btn" title="Edit claim" onClick={startEdit} disabled={busy}>Edit</button>
            <button
              className="icon-btn"
              title={confirmingDelete ? "Click again to delete" : "Delete claim"}
              onClick={() => void submitDelete()}
              disabled={busy}
            >
              {confirmingDelete ? "Sure?" : "Delete"}
            </button>
          </>
        )}
      </div>
      <p className="muted">
        {!claim.isUserAuthored && claim.extractionMethod === "SENTENCE" ? "Sentence candidate · " : ""}
        {claim.edges.length === 0
          ? "no evidence linked"
          : `${claim.edges.length} evidence link${claim.edges.length === 1 ? "" : "s"}`}
        {claim.extractionMethod === "MODEL" && claim.strengthScore !== null
          ? ` · model strength ${claim.strengthScore}/100 — how strongly the source backs this claim`
          : ""}
      </p>
    </li>
  );
}
