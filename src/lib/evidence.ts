export interface PaperIdentity {
  id: string;
  arxivId: string | null;
  title: string;
}

export const paperIdentitySelect = { id: true, arxivId: true, title: true } as const;

function arxivKey(paper: PaperIdentity): string | undefined {
  const value = paper.arxivId ?? paper.title;
  const match = value.trim().match(
    /^(?:(?:https?:\/\/)?arxiv\.org\/(?:abs|pdf)\/|arxiv:\s*)?(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z-]+)?\/\d{7})(?:v\d+)?(?:\.pdf)?$/i,
  );
  return match?.[1].toLowerCase();
}

function titleKey(title: string): string {
  return title.normalize("NFKC").trim().toLowerCase().replace(/\.pdf$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function isSamePaper(source: PaperIdentity | null, evidence: PaperIdentity): boolean {
  if (!source) return false;
  if (source.id === evidence.id) return true;
  const arxivId = arxivKey(source);
  if (arxivId && arxivId === arxivKey(evidence)) return true;
  const title = titleKey(source.title);
  return title.length > 0 && title === titleKey(evidence.title);
}

export function independentEvidence<T extends { evidencePaper: PaperIdentity }>(
  source: PaperIdentity | null,
  edges: T[],
): T[] {
  return edges.filter((edge) => !isSamePaper(source, edge.evidencePaper));
}

export function evidenceForDisplay<T extends { judgedByModel?: boolean; gateExplanation?: string | null }>(edge: T) {
  if (edge.judgedByModel) {
    return edge.gateExplanation?.startsWith("Seeded sample edge")
      ? { ...edge, gateExplanation: null }
      : edge;
  }
  return {
    ...edge,
    relation: "RELATED" as const,
    confidence: null,
    gateExplanation: "Related paper only. Support or contradiction has not been established.",
  };
}
