import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import corpusManifest from "./corpus/manifest.json";
import { normalizeText } from "../src/lib/parse/normalize";

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      "postgresql://claimatlas:claimatlas@localhost:5432/claimatlas",
  }),
});

const DEMO_EMAIL = "demo@claimatlas.local";
const ATTENTION_ARXIV_ID = "1706.03762";
const BERT_ARXIV_ID = "1810.04805";

async function seedCorpus(): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const paper of corpusManifest.papers) {
    const row = await prisma.paper.upsert({
      where: { source_arxivId: { source: "CORPUS", arxivId: paper.arxivId } },
      update: {
        title: paper.title,
        fullText: paper.abstract,
        textNormalized: normalizeText(paper.abstract),
        parseStatus: "OK",
      },
      create: {
        source: "CORPUS",
        arxivId: paper.arxivId,
        title: paper.title,
        fullText: paper.abstract,
        textNormalized: normalizeText(paper.abstract),
        parseStatus: "OK",
      },
    });
    ids.set(paper.arxivId, row.id);
  }
  return ids;
}

async function main(): Promise<void> {
  const owner = await prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    update: {},
    create: {
      email: DEMO_EMAIL,
      plan: "PRO",
      creditBalance: 5000,
      creditEntries: {
        create: {
          kind: "GRANT",
          amountCents: 5000,
          balanceAfter: 5000,
          idempotencyKey: "seed:demo-grant",
        },
      },
    },
  });

  const paperIds = await seedCorpus();

  const seedPaperId = paperIds.get(ATTENTION_ARXIV_ID);
  const bertPaperId = paperIds.get(BERT_ARXIV_ID);
  if (!seedPaperId || !bertPaperId) {
    throw new Error("corpus seed did not produce the sample-map anchor papers");
  }

  const existingMap = await prisma.map.findFirst({
    where: { ownerId: owner.id, title: "Sample map — attention mechanisms" },
  });

  if (existingMap) {
    console.log(`Corpus seeded (${corpusManifest.papers.length} papers); sample map already present, seed skipped`);
    return;
  }

  const claim = await prisma.claim.create({
    data: {
      paperId: seedPaperId,
      text: "Self-attention alone, without recurrence or convolution, is sufficient for sequence transduction.",
      strengthScore: 92,
    },
  });

  await prisma.edge.create({
    data: {
      claimId: claim.id,
      evidencePaperId: bertPaperId,
      relation: "EXTENDS",
      confidence: 0.9,
      quote:
        "We introduce a new language representation model, BERT, designed to pre-train deep bidirectional representations from unlabeled text.",
      quoteNormalized:
        "we introduce a new language representation model bert designed to pre train deep bidirectional representations from unlabeled text",
      pageRef: "1",
      gateExplanation: "Seeded sample edge; hand-authored, not LLM-produced.",
    },
  });

  const map = await prisma.map.create({
    data: {
      ownerId: owner.id,
      title: "Sample map — attention mechanisms",
      rootClaimId: claim.id,
      mapClaims: { create: { claimId: claim.id, position: 0 } },
    },
  });

  console.log(
    `Seeded demo user ${owner.email}, ${corpusManifest.papers.length}-paper corpus, map ${map.id}`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
