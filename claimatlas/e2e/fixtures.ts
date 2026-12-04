export function buildPdf(lines: string[]): Buffer {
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
  return Buffer.from(pdf, "utf8");
}

export const VALID_PDF = buildPdf([
  "Attention mechanisms replace recurrence in modern models.",
  "Attention layers focus on relevant positions in sequences.",
  "Transformer training is faster than recurrent baselines.",
  "Experiments show state of the art translation quality.",
  "Long documents benefit from improved context handling.",
  "Attention improves reasoning across long input documents.",
]);

export const CORRUPT_PDF = Buffer.from("this is definitely not a valid pdf structure", "utf8");
