import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString:
      process.env.DATABASE_URL ??
      "postgresql://claimatlas:claimatlas@localhost:5432/claimatlas",
  }),
});

const DEMO_EMAIL = "demo@claimatlas.local";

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

  const seedPaper = await prisma.paper.upsert({
    where: { source_arxivId: { source: "CORPUS", arxivId: "1706.03762" } },
    update: {},
    create: {
      source: "CORPUS",
      arxivId: "1706.03762",
      title: "Attention Is All You Need",
      fullText:
        "We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence and convolutions entirely.",
      parseStatus: "OK",
    },
  });

  const bertPaper = await prisma.paper.upsert({
    where: { source_arxivId: { source: "CORPUS", arxivId: "1810.04805" } },
    update: {},
    create: {
      source: "CORPUS",
      arxivId: "1810.04805",
      title: "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding",
      fullText:
        "We introduce a new language representation model, BERT, designed to pre-train deep bidirectional representations from unlabeled text.",
      parseStatus: "OK",
    },
  });

  const existingMap = await prisma.map.findFirst({
    where: { ownerId: owner.id, title: "Sample map — attention mechanisms" },
  });

  if (existingMap) {
    console.log("Sample map already present; seed skipped");
    return;
  }

  const claim = await prisma.claim.create({
    data: {
      paperId: seedPaper.id,
      text: "Self-attention alone, without recurrence or convolution, is sufficient for sequence transduction.",
      strengthScore: 92,
    },
  });

  await prisma.edge.create({
    data: {
      claimId: claim.id,
      evidencePaperId: bertPaper.id,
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
    `Seeded demo user ${owner.email}, papers ${seedPaper.arxivId} + ${bertPaper.arxivId}, map ${map.id}`,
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
