"use client";

interface EdgeRow {
  id: string;
  relation: "SUPPORTS" | "CONTRADICTS" | "EXTENDS" | "BACKGROUND" | "RELATED";
  confidence: number | null;
  quote: string | null;
  verifyState: "UNREVIEWED" | "VERIFIED" | "REJECTED";
  gateExplanation: string | null;
  evidencePaper: { id: string; arxivId: string | null; title: string | null };
  verificationEvents: { action: string }[];
}

interface InspectorProps {
  claim: { id: string; text: string; edges: EdgeRow[] } | null;
  busy: boolean;
  onClose: () => void;
  onVerify: (edge: EdgeRow, action: "VERIFIED" | "REJECTED") => Promise<void>;
}

export default function Inspector({ claim, busy, onClose, onVerify }: InspectorProps) {
  if (!claim) return null;
  return (
    <aside className="inspector" data-testid="inspector">
      <header>
        <h2>Inspector</h2>
        <button className="icon-btn" onClick={onClose}>✕</button>
      </header>
      <p className="inspector-claim">{claim.text}</p>
      {claim.edges.length === 0 ? (
        <p className="muted">No evidence for this claim in the corpus yet.</p>
      ) : (
        <ul className="edge-list">
          {claim.edges.map((edge) => {
            const state = edge.verifyState;
            return (
              <li key={edge.id} data-testid="edge-row">
                <p>
                  <span className={`badge ${edge.relation.toLowerCase()} ${state.toLowerCase()}`}>
                    {edge.relation} · {state}
                  </span>
                </p>
                <p className="edge-paper">{edge.evidencePaper.title ?? "Untitled"}</p>
                {edge.evidencePaper.arxivId && (
                  <p className="muted">arXiv:{edge.evidencePaper.arxivId}</p>
                )}
                {edge.confidence !== null && (
                  <p className="muted">confidence {(edge.confidence * 100).toFixed(0)}%</p>
                )}
                {edge.quote && <blockquote>{edge.quote}</blockquote>}
                {edge.gateExplanation && <p className="muted">{edge.gateExplanation}</p>}
                <div className="verify-actions">
                  <button className="btn small" onClick={() => void onVerify(edge, "VERIFIED")} disabled={busy}>
                    ✓ Verify
                  </button>
                  <button className="btn small danger" onClick={() => void onVerify(edge, "REJECTED")} disabled={busy}>
                    ✕ Reject
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
