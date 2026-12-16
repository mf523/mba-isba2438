export function withLogging<C>(
  handler: (request: Request, context: C) => Promise<Response>,
): (request: Request, context?: C) => Promise<Response> {
  return async (request: Request, context?: C): Promise<Response> => {
    const start = Date.now();
    let response: Response | undefined;
    try {
      response = await handler(request, context as C);
    } finally {
      const path = new URL(request.url).pathname;
      const status = response?.status ?? 500;
      console.log(`[api] ${request.method} ${path} -> ${status} ${Date.now() - start}ms`);
    }
    return response;
  };
}
