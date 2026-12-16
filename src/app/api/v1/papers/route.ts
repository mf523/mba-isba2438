import { getPrisma } from "@/lib/prisma";
import { deviceIdFrom, deviceCookie, getOrCreateAnonymousUser, requireUser } from "@/lib/identity";
import { ANON_UPLOAD_LIMIT_PER_HOUR, uploadsInLastHour } from "@/lib/ratelimit";
import { normalizeText, isParseable } from "@/lib/parse/normalize";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { cursorParams, pageResponse } from "@/lib/pagination";
import { visiblePapersWhere } from "@/lib/papers";

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export const GET = withLogging(async (request: Request) => {
  try {
    const user = await requireUser(request);
    const { cursor, limit } = cursorParams(request);
    const prisma = getPrisma();
    const source = new URL(request.url).searchParams.get("source");
    const papers = await prisma.paper.findMany({
      where: {
        ...visiblePapersWhere(user.id),
        ...(source === "UPLOAD" ? {} : { parseStatus: "OK" }),
        ...(source === "UPLOAD" || source === "CORPUS" ? { source } : {}),
      },
      orderBy: { id: "asc" },
      take: limit,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, arxivId: true, title: true, source: true, parseStatus: true, createdAt: true },
    });
    return Response.json(pageResponse(papers, limit), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

async function extractPdfText(file: File): Promise<string> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const buffer = new Uint8Array(await file.arrayBuffer());
  const pdf = await getDocumentProxy(buffer);
  const { text } = await extractText(pdf, { mergePages: true });
  return text;
}

export const POST = withLogging(async (request: Request) => {
  try {
    let deviceId = deviceIdFrom(request);
    if (!deviceId) {
      deviceId = crypto.randomUUID();
    }
    const user = await requireUser(request).catch((error: unknown) => {
      if (error instanceof ApiError && error.code === "UNAUTHORIZED") {
        return getOrCreateAnonymousUser(deviceId);
      }
      throw error;
    });

    if (user.isAnonymous && (await uploadsInLastHour(user.id)) >= ANON_UPLOAD_LIMIT_PER_HOUR) {
      throw new ApiError(
        "FORBIDDEN",
        `anonymous upload limit reached (${ANON_UPLOAD_LIMIT_PER_HOUR}/hour) — register to continue`,
      );
    }

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError("BAD_REQUEST", "request body must be multipart/form-data");
    }

    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError("UNPROCESSABLE_ENTITY", "file field is required", {
        file: ["attach a PDF file"],
      });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new ApiError("PAYLOAD_TOO_LARGE", "file exceeds 50 MB limit");
    }

    const prisma = getPrisma();
    const title =
      (form.get("title") as string | null)?.trim() ||
      file.name.replace(/\.pdf$/i, "") ||
      "Untitled upload";

    let text = "";
    let parseReason: string | null = null;
    try {
      text = await extractPdfText(file);
      if (!isParseable(text)) {
        parseReason = "extracted text is too short — is this a text PDF (not a scan)?";
      }
    } catch (error) {
      parseReason = `could not parse PDF: ${error instanceof Error ? error.message : "unknown error"}`;
      console.error(`[papers] parse failed for ${title}: ${parseReason}`);
    }

    const paper = await prisma.paper.create({
      data: {
        source: "UPLOAD",
        ownerId: user.id,
        title,
        fullText: text,
        textNormalized: parseReason ? null : normalizeText(text),
        parseStatus: parseReason ? "FAILED" : "OK",
        parseReason,
      },
    });

    if (!parseReason) {
      await prisma.extractionJob.create({ data: { paperId: paper.id } });
    }

    return Response.json(
      {
        paper: {
          id: paper.id,
          title: paper.title,
          parseStatus: paper.parseStatus,
          parseReason: paper.parseReason,
          extractionQueued: !parseReason,
        },
      },
      { status: 201, headers: { "set-cookie": deviceCookie(deviceId) } },
    );
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
