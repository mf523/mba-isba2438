import { createHash } from "crypto";
import { requireUser } from "@/lib/identity";
import { ApiError, handleApiError } from "@/lib/http/errors";
import { withLogging } from "@/lib/http/logger";
import { getPrisma } from "@/lib/prisma";
import { mapDetailPayload } from "@/lib/maps";

type Params = { params: Promise<{ id: string }> };

const POLL_INTERVAL_MS = 2000;
const HEARTBEAT_INTERVAL_MS = 15000;

export const GET = withLogging(async (request: Request, { params }: Params) => {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    const owned = await getPrisma().map.findFirst({
      where: { id, ownerId: user.id },
      select: { id: true },
    });
    if (!owned) throw new ApiError("NOT_FOUND", "map not found");

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        let signature: string | null = null;
        const poll: ReturnType<typeof setInterval> = setInterval(() => void tick(), POLL_INTERVAL_MS);
        const heartbeat: ReturnType<typeof setInterval> = setInterval(() => {
          if (!closed) controller.enqueue(encoder.encode(": ping\n\n"));
        }, HEARTBEAT_INTERVAL_MS);

        const finish = () => {
          if (closed) return;
          closed = true;
          if (poll) clearInterval(poll);
          if (heartbeat) clearInterval(heartbeat);
          try {
            controller.close();
          } catch {
            // already closed
          }
        };

        const tick = async () => {
          if (closed) return;
          try {
            const payload = await mapDetailPayload(id, user.id);
            // The client can disconnect while the query is in flight.
            if (closed) return;
            const next = createHash("sha1")
              .update(JSON.stringify(payload.map))
              .digest("hex");
            if (next !== signature) {
              signature = next;
              controller.enqueue(
                encoder.encode(`event: map\ndata: ${JSON.stringify(payload)}\n\n`),
              );
            } else {
              controller.enqueue(encoder.encode(": keepalive\n\n"));
            }
          } catch {
            if (closed) return;
            try {
              controller.enqueue(encoder.encode("event: deleted\ndata: {}\n\n"));
            } catch {
              // stream already closed by the client
            }
            finish();
          }
        };

        request.signal.addEventListener("abort", finish);
        void tick();
      },
    });

    return new Response(stream, {
      headers: {
        "content-type": "text/event-stream",
        "cache-control": "no-store, no-transform",
        connection: "keep-alive",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
});

export const dynamic = "force-dynamic";
