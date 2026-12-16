"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiClientError } from "@/lib/client";
import {
  clearClaimDraft,
  deleteDraftFromList,
  loadClaimDraft,
  loadDraftList,
  saveClaimDraft,
  saveDraftToList,
  type SavedDraft,
} from "@/lib/claim-draft";

export default function NewClaimMapPage() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [restored, setRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<SavedDraft[]>([]);
  const [draftsReset, setDraftsReset] = useState(false);
  const [confirmingDraftId, setConfirmingDraftId] = useState<string | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      try {
        const draft = loadClaimDraft(window.localStorage);
        if (draft) {
          setText(draft);
          setRestored(true);
        }
      } catch {
        // storage unavailable — form still works without drafts
      }
      const { items, reset } = loadDraftList(window.localStorage);
      setDrafts(items);
      setDraftsReset(reset);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  function update(value: string) {
    setText(value);
    saveClaimDraft(window.localStorage, value);
  }

  function saveDraft() {
    if (!text.trim()) return;
    const { items, reset } = saveDraftToList(window.localStorage, text);
    setDrafts(items);
    if (reset) setDraftsReset(true);
  }

  function reuseDraft(draft: SavedDraft) {
    update(draft.text);
    setRestored(false);
  }

  function removeDraft(id: string) {
    if (confirmingDraftId !== id) {
      setConfirmingDraftId(id);
      return;
    }
    setConfirmingDraftId(null);
    const { items } = deleteDraftFromList(window.localStorage, id);
    setDrafts(items);
  }

  async function create() {
    if (!text.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { claim } = await api<{ claim: { id: string } }>("/api/v1/claims", {
        method: "POST",
        body: JSON.stringify({ text: text.trim() }),
      });
      const { map } = await api<{ map: { id: string } }>("/api/v1/maps", {
        method: "POST",
        body: JSON.stringify({
          title: text.trim().slice(0, 80),
          rootClaimId: claim.id,
          mapClaims: [{ claimId: claim.id, position: 0 }],
        }),
      });
      await api(`/api/v1/maps/${map.id}/expand`, { method: "POST" });
      clearClaimDraft(window.localStorage);
      router.push(`/maps/${map.id}`);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not create the map.");
      setBusy(false);
    }
  }

  return (
    <main className="workspace">
      <h1>Start from your own claim</h1>
      <p className="muted">State the claim you want evidence for — ClaimAtlas assembles a corpus map around it.</p>
      <textarea
        className="text-area"
        placeholder="e.g. Pre-training on domain-specific corpora beats fine-tuning for low-resource tasks."
        value={text}
        maxLength={500}
        onChange={(e) => update(e.target.value)}
      />
      {restored && !busy && <p className="muted" role="status">Draft restored from your last visit.</p>}
      {draftsReset && (
        <p className="error-box" role="status" data-testid="drafts-reset">
          Stored drafts were unreadable and have been reset.
          <button className="btn small" onClick={() => setDraftsReset(false)}>Dismiss</button>
        </p>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
      <div className="actions">
        <button className="btn primary" onClick={create} disabled={busy || !text.trim()}>
          {busy ? "Assembling map…" : "Create claim map"}
        </button>
        <button className="btn" onClick={saveDraft} disabled={!text.trim()} data-testid="save-draft">
          Save draft
        </button>
      </div>

      <section className="drafts" data-testid="drafts-list">
        <h2>Saved drafts</h2>
        {drafts.length === 0 ? (
          <p className="muted" data-testid="drafts-empty">
            No saved drafts yet — write a claim above and press “Save draft” to keep it here.
          </p>
        ) : (
          <ul className="map-list">
            {drafts.map((d) => (
              <li key={d.id} className="upload-row">
                <span className="draft-text">{d.text.length > 90 ? `${d.text.slice(0, 90)}…` : d.text}</span>
                <span className="muted">{new Date(d.savedAt).toLocaleString()}</span>
                <span className="canvas-header-actions">
                  <button className="btn small" onClick={() => reuseDraft(d)}>Reuse</button>
                  <button
                    className="btn small danger"
                    onClick={() => removeDraft(d.id)}
                    data-testid={`delete-draft-${d.id}`}
                  >
                    {confirmingDraftId === d.id ? "Really delete?" : "Delete"}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
