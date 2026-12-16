"use client";

interface TrayProps {
  items: { id: string; text: string; strengthScore: number | null; extractionMethod?: "MODEL" | "SENTENCE" }[];
  busy: boolean;
  onPromote: (claimId: string) => Promise<void>;
}

export default function Tray({ items, busy, onPromote }: TrayProps) {
  return (
    <section className="tray">
      <h2>Tray — claims from the shared corpus and your papers</h2>
      {items.length === 0 ? (
        <p className="muted">Nothing to promote yet.</p>
      ) : (
        <ul className="tray-list">
          {items.map((c) => (
            <li key={c.id}>
              <span>{c.text}{c.extractionMethod === "SENTENCE" && <small className="muted"> · Sentence candidate</small>}</span>
              <button className="btn small" onClick={() => void onPromote(c.id)} disabled={busy}>
                + Promote
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
