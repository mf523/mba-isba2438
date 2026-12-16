import { isSamePaper, type PaperIdentity } from "./evidence";
import { LocalOllamaProvider, type EvidencePair, type EvidenceJudgement } from "./extraction/ollama";

const STOP_WORDS = new Set([
  "about", "above", "after", "again", "against", "because", "before", "below", "between", "both",
  "cannot", "could", "does", "doing", "down", "during", "each", "few", "from", "further", "had",
  "has", "have", "having", "into", "itself", "just", "more", "most", "only", "other", "over",
  "same", "should", "some", "such", "than", "that", "their", "them", "then", "there", "these",
  "they", "this", "those", "through", "under", "until", "very", "what", "when", "where", "which",
  "while", "with", "would", "your",
]);

function significantWords(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 4 && !STOP_WORDS.has(word)))];
}

export type EvidencePaper = PaperIdentity & { textNormalized: string | null; fullText: string };

export function evidenceCandidates(
  claim: { text: string; paper: PaperIdentity | null },
  papers: EvidencePaper[],
  existingPaperIds: string[] = [],
): EvidencePaper[] {
  const words = significantWords(claim.text);
  const eligible = papers.filter((paper) => !isSamePaper(claim.paper, paper));
  const ranked = eligible.map((paper) => ({
    paper,
    hits: words.filter((word) => `${paper.title} ${paper.textNormalized ?? paper.fullText}`.toLowerCase().includes(word)).length,
  })).filter(({ hits }) => hits >= 2).sort((a, b) => b.hits - a.hits).slice(0, 3).map(({ paper }) => paper);
  return [...new Map([...ranked, ...eligible.filter((paper) => existingPaperIds.includes(paper.id))].map((paper) => [paper.id, paper])).values()];
}

export type EvidenceAssessment = Omit<EvidenceJudgement, "relation"> & {
  relation: EvidenceJudgement["relation"] | "RELATED";
  judgedByModel: boolean;
};

export const KEYWORD_NOTICE = "Keyword match only. The model could not assess this link; support or contradiction has not been established.";

export async function assessEvidenceLinks(
  pairs: EvidencePair[],
  provider: Pick<LocalOllamaProvider, "judgeEvidence"> = new LocalOllamaProvider(),
): Promise<EvidenceAssessment[]> {
  if (pairs.length === 0) return [];
  let judgements: EvidenceJudgement[];
  try {
    judgements = await provider.judgeEvidence(pairs);
  } catch {
    judgements = [];
  }
  const judged = new Map(judgements.map((judgement) => [judgement.id, judgement]));
  return pairs.map((pair) => {
    const judgement = judged.get(pair.id);
    if (judgement) return { ...judgement, judgedByModel: true };
    const words = significantWords(pair.claim);
    const sentences = pair.paper.fullText.split(/(?<=[.!?])\s+/);
    const quote = sentences.find((sentence) => words.some((word) => sentence.toLowerCase().includes(word))) ?? "";
    return { id: pair.id, relation: "RELATED" as const, judgedByModel: false, quote: quote.slice(0, 500), explanation: KEYWORD_NOTICE };
  });
}
