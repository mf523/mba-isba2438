import { getPrisma } from "@/lib/prisma";
import { deviceIdFrom, deviceCookie, getOrCreateAnonymousUser, requireUser } from "@/lib/identity";
import { ANON_UPLOAD_LIMIT_PER_HOUR, uploadsInLastHour } from "@/lib/ratelimit";
import { normalizeText, isParseable } from "@/lib/parse/normalize";
import { ApiError } from "@/lib/http/errors";
import { titleFromPdf } from "@/lib/parse/paper-title";

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export async function uploadContext(request: Request) {
  const deviceId = deviceIdFrom(request) ?? crypto.randomUUID();
  const user = await requireUser(request).catch((error: unknown) => {
    if (error instanceof ApiError && error.code === "UNAUTHORIZED") return getOrCreateAnonymousUser(deviceId);
    throw error;
  });
  if (user.isAnonymous && (await uploadsInLastHour(user.id)) >= ANON_UPLOAD_LIMIT_PER_HOUR) {
    throw new ApiError("FORBIDDEN", `anonymous upload limit reached (${ANON_UPLOAD_LIMIT_PER_HOUR}/hour) — register to continue`);
  }
  return { user, deviceId };
}

export async function savePaperUpload(file: File, ownerId: string, suppliedTitle?: string) {
  if (file.size > MAX_UPLOAD_BYTES) throw new ApiError("PAYLOAD_TOO_LARGE", "file exceeds 50 MB limit");
  let title = suppliedTitle?.trim() || file.name.replace(/\.pdf$/i, "") || "Untitled upload";
  let text = "";
  let parseReason: string | null = null;
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
    const extracted = await extractText(pdf, { mergePages: true });
    text = extracted.text;
    title = (await titleFromPdf(pdf, text)) ?? title;
    if (!isParseable(text)) parseReason = "extracted text is too short — is this a text PDF (not a scan)?";
  } catch (error) {
    parseReason = `could not parse PDF: ${error instanceof Error ? error.message : "unknown error"}`;
    console.error(`[papers] parse failed for ${title}: ${parseReason}`);
  }
  const prisma = getPrisma();
  const paper = await prisma.paper.create({
    data: {
      source: "UPLOAD", ownerId, title, fullText: text,
      textNormalized: parseReason ? null : normalizeText(text),
      parseStatus: parseReason ? "FAILED" : "OK", parseReason,
    },
  });
  if (!parseReason) await prisma.extractionJob.create({ data: { paperId: paper.id } });
  return {
    id: paper.id, title: paper.title, parseStatus: paper.parseStatus,
    parseReason: paper.parseReason, extractionQueued: !parseReason,
  };
}

export function paperUploadResponse(paper: Awaited<ReturnType<typeof savePaperUpload>>, deviceId: string) {
  return Response.json({ paper }, { status: 201, headers: { "set-cookie": deviceCookie(deviceId), "cache-control": "no-store" } });
}
