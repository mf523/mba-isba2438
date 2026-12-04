import { ApiError } from "@/lib/http/errors";

export const DEFAULT_PAGE_SIZE = 20;

export function cursorParams(request: Request): { cursor?: string; limit: number } {
  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor") ?? undefined;
  const rawLimit = Number(url.searchParams.get("limit") ?? DEFAULT_PAGE_SIZE);
  const limit = Number.isInteger(rawLimit) && rawLimit > 0 && rawLimit <= 100 ? rawLimit : DEFAULT_PAGE_SIZE;
  return { cursor, limit };
}

export function pageResponse<T extends { id: string }>(items: T[], limit: number) {
  const nextCursor = items.length === limit ? items[items.length - 1].id : null;
  return { items, nextCursor };
}
