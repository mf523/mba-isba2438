"use client";

interface EdgeRow {
  id: string;
  relation: "SUPPORTS" | "CONTRADICTS" | "EXTENDS" | "BACKGROUND" | "RELATED";
  confidence: number | null;
  quote: string | null;
  verifyState: "UNREVIEWED" | "VERIFIED" | "REJECTED";
  gateExplanation: string | null;
  judgedByModel?: boolean;
  evidencePaper: { id: string; arxivId: string | null; title: string | null };
  verificationEvents: { action: string }[];
}

const RELATION_WORDS: Record<EdgeRow["relation"], string> = {
  SUPPORTS: "Supports",
  CONTRADICTS: "Contradicts",
  EXTENDS: "Extends",
  BACKGROUND: "Background for",
  RELATED: "Related",
};

const STATE_WORDS: Record<EdgeRow["verifyState"], string> = {
  UNREVIEWED: "not reviewed yet",
  VERIFIED: "you agreed",
  REJECTED: "you rejected",
};

interface InspectorProps {
  claim: { id: string; text: string; edges: EdgeRow[] } | null;
  busy: boolean;
  onClose: () => void;
  onVerify: (edge: EdgeRow, action: "VERIFIED" | "REJECTED") => Promise<void>;
  onRemove: (edge: EdgeRow) => Promise<void>;
}

export default function Inspector({ claim, busy, onClose, onVerify, onRemove }: InspectorProps) {
  if (!claim) return null;
  return (
    <aside className="inspector" data-testid="inspector">
      <header>
        <h2>Evidence for this claim</h2>
        <button className="icon-btn" aria-label="Close evidence panel" title="Close" onClick={onClose}>
          Close
        </button>
      </header>
      <p className="inspector-claim">{claim.text}</p>
      {claim.edges.length === 0 ? (
        <p className="muted">No evidence for this claim in the corpus yet.</p>
      ) : (
        <ul className="edge-list">
          {claim.edges.map((edge) => {
            return (
              <li key={edge.id} data-testid="edge-row" className={`edge-${edge.relation.toLowerCase()}`}>
                <p>
                  <span className={`badge ${edge.relation.toLowerCase()} ${edge.verifyState.toLowerCase()}`}>
                    {RELATION_WORDS[edge.relation]} — {STATE_WORDS[edge.verifyState]}
                  </span>
                </p>
                <p className="edge-paper">
                  {edge.evidencePaper.arxivId ? (
                    <a href={`https://arxiv.org/abs/${edge.evidencePaper.arxivId}`} target="_blank" rel="noreferrer">
                      {edge.evidencePaper.title ?? "Untitled"}
                    </a>
                  ) : (
                    (edge.evidencePaper.title ?? "Untitled")
                  )}
                </p>
                {edge.evidencePaper.arxivId && (
                  <p className="muted">arXiv:{edge.evidencePaper.arxivId}</p>
                )}
                {edge.judgedByModel && edge.confidence !== null && (
                  <p className="muted">
                    Model confidence {Math.round(edge.confidence * 100)}% — how sure the model was about this link.
                  </p>
                )}
                {edge.quote && <blockquote>{edge.quote}</blockquote>}
                {edge.gateExplanation && <p className="muted">{edge.gateExplanation}</p>}
                <div className="verify-actions">
                  <button className="btn small" onClick={() => void onVerify(edge, "VERIFIED")} disabled={busy}>
                    ✓ Agree
                  </button>
                  <button className="btn small danger" onClick={() => void onVerify(edge, "REJECTED")} disabled={busy}>
                    ✕ Disagree
                  </button>
                  <button className="btn small" onClick={() => void onRemove(edge)} disabled={busy}>
                    Remove link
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
