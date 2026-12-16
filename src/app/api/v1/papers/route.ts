import { paperTitleForDisplay } from "@/lib/parse/paper-title";
import { getPrisma } from "@/lib/prisma";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { cursorParams, pageResponse } from "@/lib/pagination";
import { visiblePapersWhere } from "@/lib/papers";
import { uploadContext, savePaperUpload, paperUploadResponse } from "@/lib/paper-upload";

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
      select: { id: true, arxivId: true, title: true, source: true, parseStatus: true, createdAt: true, fullText: true },
    });
    return Response.json(pageResponse(papers.map(({ fullText, ...paper }) => ({
      ...paper, title: paper.source === "UPLOAD" ? paperTitleForDisplay(paper.title, fullText) : paper.title,
    })), limit), { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return handleApiError(error);
  }
});

export const POST = withLogging(async (request: Request) => {
  try {
    const { user, deviceId } = await uploadContext(request);
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new ApiError("BAD_REQUEST", "request body must be multipart/form-data");
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError("UNPROCESSABLE_ENTITY", "file field is required", { file: ["attach a PDF file"] });
    }
    const title = form.get("title");
    const paper = await savePaperUpload(file, user.id, typeof title === "string" ? title.trim() || undefined : undefined);
    return paperUploadResponse(paper, deviceId);
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
