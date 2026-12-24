/**
 * Where the collection is kept in this browser.
 *
 * Paper records and their extracted text live in IndexedDB (localStorage holds
 * only a few MB, too little for the text of about 30 papers). The database is
 * named with Lite's prefix, so it never mixes with anything else on the origin.
 * Every write goes through the retained-data rules in records.ts.
 */
import type { DirectoryHandleLike } from "./discovery";
import { isPaperRecord, toStoredPaper, toStoredText, type PaperRecord } from "./records";

export const PAPER_DATABASE = "claimatlas-lite";
const DATABASE_VERSION = 1;
const PAPERS = "papers";
const TEXTS = "paperText";
const FOLDERS = "folders";
const CURRENT_FOLDER = "current";

/** The folder the user allowed Lite to read. The handle is the browser's permission, not a copy of any file. */
export type RememberedFolder = { id: string; name: string; handle: DirectoryHandleLike };

export interface PaperStore {
  readonly persistent: boolean;
  loadPapers(): Promise<PaperRecord[]>;
  savePaper(paper: PaperRecord): Promise<void>;
  /** Saves a finished paper and its text together. */
  savePaperWithText(paper: PaperRecord, text: string): Promise<void>;
  /** Deletes a paper's record and its text together. */
  deletePaper(id: string): Promise<void>;
  loadText(id: string): Promise<string | null>;
  loadFolder(): Promise<RememberedFolder | null>;
  saveFolder(folder: RememberedFolder): Promise<void>;
}

/** Keeps everything in memory. Used by the tests, and when the browser refuses IndexedDB. */
export class MemoryPaperStore implements PaperStore {
  readonly persistent = false;
  readonly papers = new Map<string, PaperRecord>();
  readonly texts = new Map<string, string>();
  folder: RememberedFolder | null = null;

  async loadPapers() {
    return [...this.papers.values()].map((p) => structuredClone(p));
  }
  async savePaper(paper: PaperRecord) {
    this.papers.set(paper.id, toStoredPaper(paper));
  }
  async savePaperWithText(paper: PaperRecord, text: string) {
    const stored = toStoredText(paper.id, text);
    this.papers.set(paper.id, toStoredPaper(paper));
    this.texts.set(stored.id, stored.text);
  }
  async deletePaper(id: string) {
    this.papers.delete(id);
    this.texts.delete(id);
  }
  async loadText(id: string) {
    return this.texts.get(id) ?? null;
  }
  async loadFolder() {
    return this.folder;
  }
  async saveFolder(folder: RememberedFolder) {
    this.folder = folder;
  }
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("The browser cancelled the save."));
  });
}

export function openPaperDatabase(factory: IDBFactory = indexedDB): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(PAPER_DATABASE, DATABASE_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PAPERS)) db.createObjectStore(PAPERS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(TEXTS)) db.createObjectStore(TEXTS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(FOLDERS)) db.createObjectStore(FOLDERS, { keyPath: "key" });
    };
    req.onsuccess = () => {
      const db = req.result;
      // Let "Reset Lite data" (here or in another tab) delete the database instead of waiting on us.
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("Another ClaimAtlas Lite tab is holding the collection open."));
  });
}

export class IndexedDbPaperStore implements PaperStore {
  readonly persistent = true;
  constructor(private readonly db: IDBDatabase) {}

  static async open(): Promise<IndexedDbPaperStore> {
    return new IndexedDbPaperStore(await openPaperDatabase());
  }

  async loadPapers() {
    const tx = this.db.transaction(PAPERS, "readonly");
    const all = await request(tx.objectStore(PAPERS).getAll());
    return all.filter(isPaperRecord);
  }

  async savePaper(paper: PaperRecord) {
    const tx = this.db.transaction(PAPERS, "readwrite");
    tx.objectStore(PAPERS).put(toStoredPaper(paper));
    await done(tx);
  }

  async savePaperWithText(paper: PaperRecord, text: string) {
    const storedText = toStoredText(paper.id, text);
    const storedPaper = toStoredPaper(paper);
    const tx = this.db.transaction([PAPERS, TEXTS], "readwrite");
    tx.objectStore(TEXTS).put(storedText);
    tx.objectStore(PAPERS).put(storedPaper);
    await done(tx);
  }

  async deletePaper(id: string) {
    const tx = this.db.transaction([PAPERS, TEXTS], "readwrite");
    tx.objectStore(PAPERS).delete(id);
    tx.objectStore(TEXTS).delete(id);
    await done(tx);
  }

  async loadText(id: string) {
    const tx = this.db.transaction(TEXTS, "readonly");
    const row = (await request(tx.objectStore(TEXTS).get(id))) as { text?: unknown } | undefined;
    return typeof row?.text === "string" ? row.text : null;
  }

  async loadFolder() {
    const tx = this.db.transaction(FOLDERS, "readonly");
    const row = (await request(tx.objectStore(FOLDERS).get(CURRENT_FOLDER))) as
      | { id?: unknown; name?: unknown; handle?: unknown }
      | undefined;
    if (!row || typeof row.id !== "string" || typeof row.name !== "string" || !row.handle) return null;
    return { id: row.id, name: row.name, handle: row.handle as DirectoryHandleLike };
  }

  async saveFolder(folder: RememberedFolder) {
    const tx = this.db.transaction(FOLDERS, "readwrite");
    // The browser stores the folder handle itself (a permission token), never the files in it.
    tx.objectStore(FOLDERS).put({ key: CURRENT_FOLDER, id: folder.id, name: folder.name, handle: folder.handle });
    await done(tx);
  }

  close() {
    this.db.close();
  }
}

/** How long a deletion waits for another tab that is still using the database. */
const DELETE_WAIT_MS = 10_000;

/**
 * Deletes the whole Lite collection database: papers, their text and the
 * remembered folder. Every Lite tab closes its connection when it is asked to,
 * so waiting is short. Rejects when the database is still there afterwards,
 * so nobody is told that papers were deleted when they were not.
 */
export function deletePaperDatabase(
  factory: IDBFactory | undefined = globalThis.indexedDB,
  waitMs: number = DELETE_WAIT_MS,
): Promise<void> {
  if (!factory) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Another tab is still using the papers. Close the other ClaimAtlas Lite tabs, then try again.")),
      waitMs,
    );
    const req = factory.deleteDatabase(PAPER_DATABASE);
    req.onsuccess = () => {
      clearTimeout(timer);
      resolve();
    };
    req.onerror = () => {
      clearTimeout(timer);
      reject(req.error);
    };
  });
}
