import { getPrisma } from "@/lib/prisma";
import { ApiError } from "@/lib/http/errors";

const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function withIdempotency(
  request: Request,
  userId: string,
  run: () => Promise<{ status: number; body: unknown }>,
): Promise<Response> {
  const key = request.headers.get("idempotency-key");
  if (!key) {
    const { status, body } = await run();
    return Response.json(body, { status });
  }

  const prisma = getPrisma();
  const path = new URL(request.url).pathname;
  const method = request.method;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_WINDOW_MS);

  const existing = await prisma.idempotencyRecord.findUnique({
    where: { key },
    select: { userId: true, method: true, path: true, status: true, responseBody: true, expiresAt: true },
  });
  if (existing) {
    if (existing.userId !== userId || existing.method !== method || existing.path !== path) {
      throw new ApiError("CONFLICT", "Idempotency-Key already used for a different request");
    }
    if (existing.expiresAt > now) {
      return new Response(existing.responseBody, {
        status: existing.status,
        headers: { "content-type": "application/json", "idempotent-replay": "true" },
      });
    }
  }

  try {
    const { status, body } = await run();
    const responseBody = JSON.stringify(body);
    await prisma.idempotencyRecord.create({
      data: { key, userId, method, path, status, responseBody, expiresAt },
    });
    return Response.json(body, { status });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // A parallel same-key request may not have written its record yet when
    // this one fails — poll briefly so the loser replays instead of 409ing.
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const race = await prisma.idempotencyRecord.findUnique({ where: { key } });
      if (race) {
        if (race.userId !== userId || race.method !== method || race.path !== path) {
          throw new ApiError("CONFLICT", "Idempotency-Key already used for a different request");
        }
        if (race.expiresAt > new Date()) {
          return new Response(race.responseBody, {
            status: race.status,
            headers: { "content-type": "application/json", "idempotent-replay": "true" },
          });
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw error;
  }
}
