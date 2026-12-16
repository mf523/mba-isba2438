import { mapWithEvidence } from "@/lib/maps";
import { requireUser } from "@/lib/identity";
import { handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";

type Params = { params: Promise<{ id: string }> };

export const GET = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const map = await mapWithEvidence(id, user.id);

    const lines: string[] = [
      `# ${map.title}`,
      "",
      ...(map.rootClaim ? [`**Root claim:** ${map.rootClaim.text}`, ""] : []),
      "## Literature review scaffold",
      "",
    ];
    for (const mc of map.mapClaims) {
      lines.push(`### ${mc.claim.text}`);
      if (!mc.claim.isUserAuthored && mc.claim.extractionMethod === "SENTENCE") {
        lines.push("*Sentence candidate; not extracted by the model.*");
      }
      if (mc.claim.strengthScore !== null) {
        lines.push(`*Strength: ${mc.claim.strengthScore}/100*`);
      }
      lines.push("");
      if (mc.claim.edges.length === 0) {
        lines.push("_No evidence linked yet._", "");
        continue;
      }
      for (const edge of mc.claim.edges) {
        const ref = edge.evidencePaper.arxivId ? ` (arXiv:${edge.evidencePaper.arxivId})` : "";
        const state = edge.verifyState;
        lines.push(`- **${edge.relation}** — [${state}] ${edge.evidencePaper.title ?? "Untitled"}${ref}`);
        lines.push(`  > ${edge.quote}`);
        if (edge.gateExplanation) lines.push(`  ${edge.gateExplanation}`);
      }
      lines.push("");
    }

    return new Response(lines.join("\n"), {
      status: 200,
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="map-${id}.md"`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
