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
