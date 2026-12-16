import { z } from "zod";
import { ApiError, type FieldErrors } from "./errors";

export async function parseJsonBody<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<z.output<S>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new ApiError("BAD_REQUEST", "request body must be valid JSON");
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    const flattened = z.flattenError(result.error);
    throw new ApiError(
      "UNPROCESSABLE_ENTITY",
      "validation failed",
      flattened.fieldErrors as FieldErrors,
    );
  }
  return result.data;
}
