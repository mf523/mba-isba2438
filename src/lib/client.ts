export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fieldErrors?: Record<string, string[]>,
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, cache: "no-store", headers: apiHeaders(init) });
  if (response.status === 401) {
    const body401 = await response.clone().json().catch(() => null);
    if (body401?.error?.code === "UNAUTHORIZED") {
      await fetch("/api/v1/session", { cache: "no-store" });
      const retried = await fetch(path, { ...init, cache: "no-store", headers: apiHeaders(init) });
      return finish(retried);
    }
  }
  return finish(response);
}

function apiHeaders(init?: RequestInit): HeadersInit {
  return {
    ...(init?.body && !(init.body instanceof FormData) ? { "content-type": "application/json" } : {}),
    ...init?.headers,
  };
}

async function finish<T>(response: Response): Promise<T> {
  const body = response.headers.get("content-type")?.includes("json") ? await response.json() : null;
  if (!response.ok) {
    const err = body?.error;
    throw new ApiClientError(response.status, err?.code ?? "UNKNOWN", err?.message ?? response.statusText, err?.fieldErrors);
  }
  return body as T;
}
