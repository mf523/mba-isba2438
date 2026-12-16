import { afterEach, describe, expect, it, vi } from "vitest";
import { withLogging } from "../../src/lib/http/logger";

describe("withLogging", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the response untouched and logs a created status", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const handler = withLogging(async () => Response.json({ ok: true }, { status: 201 }));
    const res = await handler(new Request("http://localhost:3000/api/v1/maps", { method: "POST" }));
    expect(res.status).toBe(201);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[api\] POST \/api\/v1\/maps -> 201 \d+ms$/),
    );
  });

  it("logs non-2xx statuses from handled errors", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const handler = withLogging(async () => Response.json({ error: { code: "NOT_FOUND" } }, { status: 404 }));
    const res = await handler(new Request("http://localhost:3000/api/v1/maps/nope"));
    expect(res.status).toBe(404);
    expect(spy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[api\] GET \/api\/v1\/maps\/nope -> 404 \d+ms$/),
    );
  });

  it("logs 500 and rethrows when the handler throws", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const handler = withLogging(async () => {
      throw new Error("boom");
    });
    await expect(
      handler(new Request("http://localhost:3000/api/v1/health", { method: "GET" })),
    ).rejects.toThrow("boom");
    expect(spy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[api\] GET \/api\/v1\/health -> 500 \d+ms$/),
    );
  });

  it("passes the route context through for dynamic handlers", async () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => {});
    const handler = withLogging(async (_request: Request, ctx: { params: Promise<{ id: string }> }) => {
      const { id } = await ctx.params;
      return Response.json({ id });
    });
    const res = await handler(new Request("http://localhost:3000/api/v1/maps/abc"), {
      params: Promise.resolve({ id: "abc" }),
    });
    expect(await res.json()).toEqual({ id: "abc" });
    expect(spy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[api\] GET \/api\/v1\/maps\/abc -> 200 \d+ms$/),
    );
  });
});
