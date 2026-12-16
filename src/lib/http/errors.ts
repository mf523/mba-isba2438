import { z } from "zod";

export type ApiErrorCode =
  | "BAD_REQUEST"
  | "BAD_GATEWAY"
  | "UNAUTHORIZED"
  | "PAYMENT_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "REQUEST_TIMEOUT"
  | "CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "UNPROCESSABLE_ENTITY"
  | "NOT_IMPLEMENTED"
  | "INTERNAL";

export type FieldErrors = Record<string, string[]>;

const STATUS_BY_CODE: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  BAD_GATEWAY: 502,
  UNAUTHORIZED: 401,
  PAYMENT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  REQUEST_TIMEOUT: 408,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  UNPROCESSABLE_ENTITY: 422,
  NOT_IMPLEMENTED: 501,
  INTERNAL: 500,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly fieldErrors?: FieldErrors;

  constructor(code: ApiErrorCode, message: string, fieldErrors?: FieldErrors) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.fieldErrors = fieldErrors;
  }

  get status(): number {
    return STATUS_BY_CODE[this.code];
  }

  toResponse(): Response {
    return Response.json(
      { error: { code: this.code, message: this.message, fieldErrors: this.fieldErrors } },
      { status: this.status },
    );
  }
}

export function handleApiError(error: unknown): Response {
  if (error instanceof ApiError) {
    return error.toResponse();
  }
  if (error instanceof z.ZodError) {
    const flattened = z.flattenError(error);
    return new ApiError(
      "UNPROCESSABLE_ENTITY",
      "validation failed",
      flattened.fieldErrors as FieldErrors,
    ).toResponse();
  }
  const name = (error as { name?: string } | null)?.name;
  if (name === "PrismaClientKnownRequestError") {
    const code = (error as { code?: string }).code;
    if (code === "P2002") {
      return new ApiError("CONFLICT", "resource already exists").toResponse();
    }
    if (code === "P2003") {
      return new ApiError(
        "UNPROCESSABLE_ENTITY",
        "referenced record does not exist",
      ).toResponse();
    }
    if (code === "P2025") {
      return new ApiError("NOT_FOUND", "resource not found").toResponse();
    }
  }
  console.error(error);
  return Response.json(
    { error: { code: "INTERNAL", message: "internal error" } },
    { status: 500 },
  );
}
