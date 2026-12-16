import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "../../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const d = TEST_DATABASE_URL ? describe : describe.skip;

function buildPdf(lines: string[]): Uint8Array {
  const content = lines
    .map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 16} Td (${line}) Tj ET`)
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let pdf = "%PDF-1.4\n";
  objects.forEach((body, i) => {
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

let prisma: PrismaClient;

beforeAll(() => {
  if (!TEST_DATABASE_URL) return;
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: TEST_DATABASE_URL }) });
});

afterAll(async () => {
  if (prisma) await prisma.$disconnect();
});

async function callUpload(bytes: Uint8Array, filename: string, deviceId: string) {
  const { POST } = await import("../../src/app/api/v1/papers/route");
  const form = new FormData();
  form.append("file", new File([bytes as BlobPart], filename, { type: "application/pdf" }));
  return POST(
    new Request("http://localhost:3000/api/v1/papers", {
      method: "POST",
      headers: { cookie: `claimatlas_device=${deviceId}` },
      body: form,
    }),
  );
}

d("POST /api/v1/papers", () => {
  afterEach(async () => {
    await prisma.verificationEvent.deleteMany();
    await prisma.edge.deleteMany();
    await prisma.mapClaim.deleteMany();
    await prisma.crawlJob.deleteMany();
    await prisma.map.deleteMany();
    await prisma.claim.deleteMany();
    await prisma.extractionJob.deleteMany();
    await prisma.paper.deleteMany();
    await prisma.creditEntry.deleteMany();
    await prisma.idempotencyRecord.deleteMany();
    await prisma.user.deleteMany();
  });

  it("bootstraps a device cookie when uploading without one", async () => {
    const { POST } = await import("../../src/app/api/v1/papers/route");
    const form = new FormData();
    form.append("file", new File([new Uint8Array(250)], "boot.pdf", { type: "application/pdf" }));
    const response = await POST(new Request("http://x/", { method: "POST", body: form }));
    expect([201, 422]).toContain(response.status);
    expect(response.headers.get("set-cookie")).toContain("claimatlas_device=");
  });

  it("rejects a form without a file with 422 and a field error", async () => {
    const { POST } = await import("../../src/app/api/v1/papers/route");
    const form = new FormData();
    const response = await POST(
      new Request("http://x/", {
        method: "POST",
        headers: { cookie: "claimatlas_device=dev-nofile" },
        body: form,
      }),
    );
    expect(response.status).toBe(422);
    const body = await response.json();
    expect(body.error.code).toBe("UNPROCESSABLE_ENTITY");
    expect(body.error.fieldErrors.file).toBeTruthy();
  });

  it("rejects an oversized upload with 413", async () => {
    const big = new Uint8Array(50 * 1024 * 1024 + 1);
    const response = await callUpload(big, "big.pdf", "dev-big");
    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("stores an uploaded PDF with normalized text and queues extraction", async () => {
    const bytes = buildPdf([
      "Attention mechanisms replace recurrence in modern models.",
      "Attention layers focus on relevant positions in sequences.",
      "Transformer training is faster than recurrent baselines.",
      "Experiments show state of the art translation quality.",
      "Long documents benefit from improved context handling.",
    ]);
    const response = await callUpload(bytes, "attention-study.pdf", "dev-happy");
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.paper.parseStatus).toBe("OK");
    expect(body.paper.extractionQueued).toBe(true);

    const paper = await prisma.paper.findUnique({ where: { id: body.paper.id } });
    expect(paper?.source).toBe("UPLOAD");
    expect(paper?.textNormalized).toBeTruthy();
    expect(paper?.textNormalized).not.toContain("\n");
    expect((paper?.textNormalized ?? "").toLowerCase()).toContain("transformer");

    const job = await prisma.extractionJob.findFirst({ where: { paperId: paper!.id } });
    expect(job?.status).toBe("QUEUED");
  });

  it("keeps a corrupt PDF as an honest FAILED parse with a user-visible reason (FR-8)", async () => {
    const response = await callUpload(new TextEncoder().encode("not a pdf at all"), "broken.pdf", "dev-fail");
    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.paper.parseStatus).toBe("FAILED");
    expect(body.paper.parseReason).toBeTruthy();
    expect(body.paper.extractionQueued).toBe(false);

    const paper = await prisma.paper.findUnique({ where: { id: body.paper.id } });
    expect(paper?.parseStatus).toBe("FAILED");
  });

  it("blocks the 4th upload within an hour from the same anonymous device (NFR-9)", async () => {
    const bytes = buildPdf([
      "A sufficiently long sentence about attention in models.",
      "Another sufficiently long sentence for this fixture.",
      "A third sentence keeping the parse gate satisfied.",
      "A fourth sentence about attention and context here.",
      "A fifth sentence padding the extracted text length.",
    ]);
    const deviceId = "dev-ratelimit";
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const response = await callUpload(bytes, `paper-${i}.pdf`, deviceId);
      statuses.push(response.status);
    }
    expect(statuses).toEqual([201, 201, 201, 403]);
    const fourth = await (async () => {
      const { POST } = await import("../../src/app/api/v1/papers/route");
      const form = new FormData();
      form.append("file", new File([bytes as BlobPart], "x.pdf", { type: "application/pdf" }));
      return POST(
        new Request("http://x/", { method: "POST", headers: { cookie: `claimatlas_device=${deviceId}` }, body: form }),
      );
    })();
    const body = await fourth.json();
    expect(body.error.code).toBe("FORBIDDEN");
    expect(body.error.message).toContain("register");
  });
});
