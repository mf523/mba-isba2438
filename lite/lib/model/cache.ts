import { MODEL_ASSETS } from "./assets.mjs";

const CACHE_LOCK = "claimatlas-lite:model";
const SCOPES = [...new Set(MODEL_ASSETS.map(({ scope }) => scope))];

async function modelCaches() {
  const handles = await Promise.all(SCOPES.map(async (scope) => [scope, await caches.open(scope)] as const));
  return new Map(handles);
}

export async function hasCachedModel(): Promise<boolean> {
  const handles = await modelCaches();
  const keys = new Map(await Promise.all(
    SCOPES.map(async (scope) => [scope, new Set((await handles.get(scope)!.keys()).map((key) => key.url))] as const),
  ));
  return MODEL_ASSETS.every(({ scope, url }) => keys.get(scope)!.has(url));
}

/** Called only after approval in Settings, under the same lock as start and removal. */
export async function downloadModel(signal: AbortSignal, progress: (saved: number) => void): Promise<void> {
  const handles = await modelCaches();
  for (const [i, { scope, url }] of MODEL_ASSETS.entries()) {
    signal.throwIfAborted();
    const cache = handles.get(scope)!;
    if (!(await cache.match(url))) {
      const response = await fetch(url, { signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" });
      if (!response.ok) throw new Error(`Model file download failed (HTTP ${response.status}).`);
      await cache.put(url, response);
    }
    progress(i + 1);
  }
}

/** Removes just this model, including partial downloads. Cache entries from other models are left alone. */
export async function removeCachedModel(): Promise<void> {
  const handles = await modelCaches();
  const results = await Promise.allSettled(MODEL_ASSETS.map(({ scope, url }) => handles.get(scope)!.delete(url)));
  if (results.some(({ status }) => status === "rejected")) throw new Error("Some model files could not be removed.");
}

export async function withModelCacheLock<T>(signal: AbortSignal, action: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(CACHE_LOCK, { signal }, action);
  return action();
}
