"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiClientError } from "@/lib/client";
import { clearClaimDraft, loadClaimDraft, saveClaimDraft } from "@/lib/claim-draft";

export default function NewClaimMapPage() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [restored, setRestored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const storage = useRef<Storage | null>(null);

  useEffect(() => {
    try {
      storage.current = window.localStorage;
      const draft = loadClaimDraft(window.localStorage);
      if (draft) {
        const frame = requestAnimationFrame(() => {
          setText(draft);
          setRestored(true);
        });
        return () => cancelAnimationFrame(frame);
      }
    } catch {
      // storage unavailable — form still works without drafts
    }
  }, []);

  function update(value: string) {
    setText(value);
    if (storage.current) saveClaimDraft(storage.current, value);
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
      if (storage.current) clearClaimDraft(storage.current);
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
      {error && <p className="error-box" role="alert">{error}</p>}
      <button className="btn primary" onClick={create} disabled={busy || !text.trim()}>
        {busy ? "Assembling map…" : "Create claim map"}
      </button>
    </main>
  );
}
