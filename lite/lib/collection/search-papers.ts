import type { Claim } from "./records";
import type { SearchPaper } from "../model/discovery";

// Read the retained collection from the PDF-processing slice. Discovery has no
// writer and can run before there is a collection to open.
const PAPER_DATABASE = "claimatlas-lite";
const PAPERS = "papers";
const TEXTS = "paperText";

function openExistingCollection(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PAPER_DATABASE);
    let absent = false;
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction?.abort();
    };
    request.onerror = () => absent ? resolve(null) : reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
  });
}

function collect<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function hasFields<Key extends string>(value: unknown, fields: readonly Key[]): value is Record<Key, unknown> {
  return !!value && typeof value === "object" && fields.every((field) => field in value);
}

/** The stored claims of a paper row: only plain {id, text} entries are accepted. */
function claimsOf(row: Record<string, unknown>): Claim[] {
  if (!Array.isArray(row.claims)) return [];
  return row.claims.flatMap((entry) => {
    const claim = entry as Record<string, unknown> | null;
    return claim && typeof claim.id === "string" && typeof claim.text === "string" ? [{ id: claim.id, text: claim.text }] : [];
  });
}

export async function readSearchPapers(): Promise<SearchPaper[]> {
  const database = await openExistingCollection();
  if (!database) return [];

  try {
    const transaction = database.transaction([PAPERS, TEXTS], "readonly");
    const [papers, texts]: [unknown[], unknown[]] = await Promise.all([
      collect(transaction.objectStore(PAPERS).getAll()),
      collect(transaction.objectStore(TEXTS).getAll()),
    ]);
    const textById = new Map<string, string>();
    for (const row of texts) {
      if (hasFields(row, ["id", "text"]) && typeof row.id === "string" && typeof row.text === "string") {
        textById.set(row.id, row.text);
      }
    }

    return papers.flatMap((row) => {
      if (!hasFields(row, ["id", "status", "title", "fileName"]) || typeof row.id !== "string" || row.status !== "done") {
        return [];
      }
      const text = textById.get(row.id);
      const title = typeof row.title === "string" && row.title.trim() ? row.title : row.fileName;
      if (!text?.trim() || typeof title !== "string") return [];
      const plain = row as unknown as Record<string, unknown>;
      const source = plain.claimsSource;
      return [
        {
          id: row.id,
          title,
          text,
          claims: claimsOf(plain),
          claimsSource: source === "typeset" || source === "text" ? source : null,
          fingerprint: typeof plain.fingerprint === "string" ? plain.fingerprint : null,
        },
      ];
    });
  } finally {
    database.close();
  }
}

/** The ids of every paper record that is kept now, whatever its state. */
export async function readPaperIds(): Promise<Set<string>> {
  const database = await openExistingCollection();
  if (!database) return new Set();
  try {
    const keys = await collect(database.transaction(PAPERS, "readonly").objectStore(PAPERS).getAllKeys());
    return new Set(keys.map(String));
  } finally {
    database.close();
  }
}
