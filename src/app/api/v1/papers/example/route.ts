import { handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { uploadContext, savePaperUpload, paperUploadResponse } from "@/lib/paper-upload";
import { fetchExamplePaper } from "@/lib/fetch-example-paper";
import { EXAMPLE_PAPER_TITLE } from "@/lib/example-paper";

export const POST = withLogging(async (request: Request) => {
  try {
    const { user, deviceId } = await uploadContext(request);
    const file = await fetchExamplePaper();
    const paper = await savePaperUpload(file, user.id, EXAMPLE_PAPER_TITLE);
    return paperUploadResponse(paper, deviceId);
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
