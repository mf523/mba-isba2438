const DRAFT_KEY = "claimatlas.claimDraft.v1";
const DRAFT_MAX = 500;

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

type DraftPayload = { text: string };

function parseDraft(raw: string | null): DraftPayload | null {
  if (raw === null || raw === "") return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return null;
    const { text } = parsed as { text?: unknown };
    if (typeof text !== "string") return null;
    return { text };
  } catch {
    return null;
  }
}

export function saveClaimDraft(storage: DraftStorage, text: string): void {
  try {
    const trimmed = text.trim();
    if (!trimmed) {
      storage.removeItem(DRAFT_KEY);
      return;
    }
    storage.setItem(DRAFT_KEY, JSON.stringify({ text: trimmed.slice(0, DRAFT_MAX) } satisfies DraftPayload));
  } catch {
    // quota exceeded or storage unavailable — drafts are best-effort
  }
}

export function loadClaimDraft(storage: DraftStorage): string {
  let raw: string | null;
  try {
    raw = storage.getItem(DRAFT_KEY);
  } catch {
    return "";
  }
  const draft = parseDraft(raw);
  if (draft === null) {
    if (raw !== null) {
      try {
        storage.removeItem(DRAFT_KEY);
      } catch {
        // ignore
      }
    }
    return "";
  }
  return draft.text.slice(0, DRAFT_MAX);
}

export function clearClaimDraft(storage: DraftStorage): void {
  try {
    storage.removeItem(DRAFT_KEY);
  } catch {
    // ignore
  }
}

const DRAFT_LIST_KEY = "claimatlas.draftList.v1";
const DRAFT_LIST_MAX = 10;

export type SavedDraft = { id: string; text: string; savedAt: number };

export type DraftListResult = { items: SavedDraft[]; reset: boolean };

function parseDraftList(raw: string | null): SavedDraft[] | null {
  if (raw === null || raw === "") return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const items: SavedDraft[] = [];
    for (const entry of parsed) {
      if (entry === null || typeof entry !== "object") return null;
      const { id, text, savedAt } = entry as { id?: unknown; text?: unknown; savedAt?: unknown };
      if (typeof id !== "string" || id === "" || typeof text !== "string" || typeof savedAt !== "number") {
        return null;
      }
      items.push({ id, text: text.slice(0, DRAFT_MAX), savedAt });
    }
    return items;
  } catch {
    return null;
  }
}

export function loadDraftList(storage: DraftStorage): DraftListResult {
  let raw: string | null = null;
  try {
    raw = storage.getItem(DRAFT_LIST_KEY);
  } catch {
    return { items: [], reset: false };
  }
  const items = parseDraftList(raw);
  if (items === null) {
    try {
      storage.removeItem(DRAFT_LIST_KEY);
    } catch {
      // ignore
    }
    return { items: [], reset: true };
  }
  return { items, reset: false };
}

function writeDraftList(storage: DraftStorage, items: SavedDraft[]): void {
  storage.setItem(DRAFT_LIST_KEY, JSON.stringify(items));
}

export function saveDraftToList(storage: DraftStorage, text: string, id?: string): DraftListResult {
  const trimmed = text.trim();
  if (!trimmed) return loadDraftList(storage);
  const { items } = loadDraftList(storage);
  const next = [{ id: id ?? `d${Date.now()}${Math.random().toString(36).slice(2, 8)}`, text: trimmed.slice(0, DRAFT_MAX), savedAt: Date.now() }, ...items].slice(0, DRAFT_LIST_MAX);
  try {
    writeDraftList(storage, next);
  } catch {
    // quota exceeded or storage unavailable — drafts are best-effort
  }
  return { items: next, reset: false };
}

export function deleteDraftFromList(storage: DraftStorage, id: string): DraftListResult {
  const { items } = loadDraftList(storage);
  const next = items.filter((d) => d.id !== id);
  try {
    writeDraftList(storage, next);
  } catch {
    // ignore
  }
  return { items: next, reset: false };
}
