"use client";

interface TrayProps {
  items: { id: string; text: string; strengthScore: number | null; extractionMethod?: "MODEL" | "SENTENCE" }[];
  busy: boolean;
  onPromote: (claimId: string) => Promise<void>;
}

export default function Tray({ items, busy, onPromote }: TrayProps) {
  return (
    <section className="tray">
      <h2>Suggested claims — from the shared corpus and your papers</h2>
      {items.length === 0 ? (
        <p className="muted">No suggestions right now.</p>
      ) : (
        <ul className="tray-list">
          {items.map((c) => (
            <li key={c.id}>
              <span>{c.text}{c.extractionMethod === "SENTENCE" && <small className="muted"> · sentence candidate</small>}</span>
              <button className="btn small" onClick={() => void onPromote(c.id)} disabled={busy}>
                + Add to map
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
