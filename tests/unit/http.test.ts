import { describe, expect, it } from "vitest";
import { ApiError, handleApiError } from "../../src/lib/http/errors";
import { parseJsonBody } from "../../src/lib/http/validate";
import { z } from "zod";

describe("error envelope", () => {
  it("maps ApiError codes to the TDD s6 status set", () => {
    const cases: [ApiError["code"], number][] = [
      ["BAD_REQUEST", 400],
      ["UNAUTHORIZED", 401],
      ["PAYMENT_REQUIRED", 402],
      ["FORBIDDEN", 403],
      ["NOT_FOUND", 404],
      ["CONFLICT", 409],
      ["UNPROCESSABLE_ENTITY", 422],
      ["INTERNAL", 500],
      ["BAD_GATEWAY", 502],
    ];
    for (const [code, status] of cases) {
      const response = handleApiError(new ApiError(code, "boom"));
      expect(response.status).toBe(status);
    }
  });

  it("shapes the envelope as { error: { code, message, fieldErrors? } }", async () => {
    const response = new ApiError("NOT_FOUND", "map not found").toResponse();
    const body = await response.json();
    expect(body).toEqual({ error: { code: "NOT_FOUND", message: "map not found" } });
  });

  it("does not leak internals for unknown errors", async () => {
    const response = handleApiError(new Error("secret-password=hunter2"));
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("hunter2");
  });
});

describe("parseJsonBody", () => {
  const schema = z.object({ title: z.string().min(1), budget: z.number().int().min(1) });

  it("returns parsed data for a valid body", async () => {
    const request = new Request("http://x/", {
      method: "POST",
      body: JSON.stringify({ title: "t", budget: 3 }),
    });
    await expect(parseJsonBody(request, schema)).resolves.toEqual({ title: "t", budget: 3 });
  });

  it("rejects malformed JSON with 400", async () => {
    const request = new Request("http://x/", { method: "POST", body: "{nope" });
    const error = await parseJsonBody(request, schema).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
  });

  it("rejects schema violations with 422 and field errors", async () => {
    const request = new Request("http://x/", {
      method: "POST",
      body: JSON.stringify({ title: "", budget: 0 }),
    });
    const error = await parseJsonBody(request, schema).catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(422);
    expect(apiError.fieldErrors?.title).toBeTruthy();
    expect(apiError.fieldErrors?.budget).toBeTruthy();
  });
});
