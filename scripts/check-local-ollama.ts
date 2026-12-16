import { strict as assert } from "node:assert";
import { LocalOllamaProvider, ollamaConfigFromEnv, OLLAMA_MODEL, OLLAMA_THINKING } from "../src/lib/extraction/ollama";
import corpus from "../prisma/corpus/manifest.json";

async function main() {
  const fixture = corpus.papers.find((paper) => paper.arxivId === "1810.04805")!;
  const paper = { id: fixture.arxivId, arxivId: fixture.arxivId, title: fixture.title, fullText: fixture.abstract };
  const provider = new LocalOllamaProvider();
  const extracted = await provider.extract(paper);
  assert.equal(extracted.method, "MODEL");
  assert.ok(extracted.claims.length > 0, "The real model must extract at least one grounded claim");
  console.log(JSON.stringify({ step: "extraction", endpoint: ollamaConfigFromEnv().baseUrl, model: OLLAMA_MODEL, thinking: OLLAMA_THINKING, claims: extracted.claims.map((claim) => claim.text) }));
  const judgements = await provider.judgeEvidence([
    { id: "support", claim: "BERT pre-trains bidirectional representations by jointly conditioning on left and right context.", paper },
    { id: "contradict", claim: "BERT pre-training only conditions on left context and never on right context.", paper },
    { id: "unrelated", claim: "A clinical trial found that a new antibiotic cures pneumonia.", paper },
  ]);
  const relations = Object.fromEntries(judgements.map((judgement) => [judgement.id, judgement.relation]));
  assert.deepEqual(relations, { support: "SUPPORTS", contradict: "CONTRADICTS", unrelated: "UNRELATED" });
  console.log(JSON.stringify({ step: "judgement", relations, keptLinks: judgements.filter((judgement) => judgement.relation !== "UNRELATED").length, droppedLinks: judgements.filter((judgement) => judgement.relation === "UNRELATED").length }));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Local model check failed");
  process.exitCode = 1;
});
