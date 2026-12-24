/**
 * The user's paper collection: what was picked, what has been read, and the
 * background queue that reads the rest.
 *
 * - Papers are read one at a time in the background (in a Web Worker in the
 *   page). Each paper is waiting, processing, done or failed, and the counts
 *   are always the real ones.
 * - A paper is usable as soon as it is done; the others keep going.
 * - Failed papers keep their reason and can be retried. No picked PDF is ever
 *   dropped without a paper entry that says what happened.
 * - The PDF itself is read when needed (from the remembered folder, or from
 *   the file the user picked in this visit) and never stored. A paper from the
 *   remembered folder is opened from the folder every time it is read, so a
 *   file fixed on disk is what Retry reads.
 * - A paper is shown as done only once its record and its text are saved
 *   together; until then it stays in processing.
 * - No two papers have the same contents. Identifying a file means reading
 *   it, which takes time while other picks and retries go on, so whether a
 *   PDF is new is decided again, against the papers kept at that moment, just
 *   before it is added or given to a paper.
 * - A deleted paper is gone at once. Work that was going on for it (reading,
 *   identifying its file) finishes on its own, and nothing it brings is saved.
 * - A PDF over the size limit is never read, not even to identify it: it is
 *   kept as failed with that reason.
 */
import {
  decideAdditions,
  fileAtPath,
  identifyFound,
  pickedFiles,
  scanFolder,
  type DirectoryHandleLike,
  type FolderScan,
} from "./discovery";
import type { Extract } from "./extractor";
import { failure as makeFailure, type Failure } from "./failures";
import {
  contentFingerprint,
  isTooLarge,
  newPaperRecord,
  progressOf,
  type PaperRecord,
  type Progress,
} from "./records";
import type { PaperStore, RememberedFolder } from "./store";

export type FolderAccess = "granted" | "prompt" | "denied";

/** What a waiting or failed paper needs before it can be read: its file picked again, or folder access. */
export type PaperNeed = "file" | "folder-access" | null;
/**
 * `readsFromFolder`: the paper is read from the remembered folder each time, so fixing the file
 * there and retrying is enough. Otherwise the user can pick a corrected copy of the file.
 */
export type PaperView = PaperRecord & { needs: PaperNeed; readsFromFolder: boolean };

export type AddSummary = {
  source: "folder" | "files" | "check";
  /** PDFs found in the pick or the folder. */
  found: number;
  added: number;
  alreadyKept: number;
  /** Kept papers that got their file back from this pick. */
  reattached: number;
  /** Files that are not PDFs and were skipped. */
  otherFiles: number;
};

export type CollectionSnapshot = {
  status: "opening" | "ready";
  /** False when the browser refused storage: papers are read, but only kept until the page closes. */
  persistent: boolean;
  problem: string | null;
  papers: PaperView[];
  progress: Progress;
  folder: { name: string; access: FolderAccess } | null;
  lastAdd: AddSummary | null;
};

type PermissionHandle = DirectoryHandleLike & {
  queryPermission?: (descriptor: { mode: "read" }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: "read" }) => Promise<PermissionState>;
  isSameEntry?: (other: unknown) => Promise<boolean>;
};

async function folderPermission(handle: DirectoryHandleLike, ask: boolean): Promise<FolderAccess> {
  const h = handle as PermissionHandle;
  const call = ask ? h.requestPermission : h.queryPermission;
  if (typeof call !== "function") return "granted";
  try {
    return await call.call(h, { mode: "read" });
  } catch {
    return ask ? "denied" : "prompt";
  }
}

async function sameFolder(a: DirectoryHandleLike, b: DirectoryHandleLike): Promise<boolean> {
  const h = a as PermissionHandle;
  if (typeof h.isSameEntry !== "function") return a === b;
  try {
    return await h.isSameEntry(b);
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type CollectionDeps = {
  store: PaperStore;
  extract: Extract;
  now?: () => Date;
  newId?: () => string;
  /** Shown when the store is not the browser's persistent storage. */
  storageProblem?: string | null;
  /** Identifies a file by its contents; see `PaperRecord.fingerprint`. */
  identify?: (file: File) => Promise<string>;
};

export class PaperCollection {
  private readonly store: PaperStore;
  private readonly extract: Extract;
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly identify: (file: File) => Promise<string>;

  private papers = new Map<string, PaperRecord>();
  /**
   * Files picked in this visit for papers that are not read from the remembered folder. Held only
   * in memory, so the browser can read them; never stored.
   */
  private files = new Map<string, File>();
  private folder: RememberedFolder | null = null;
  private access: FolderAccess = "prompt";
  private status: CollectionSnapshot["status"] = "opening";
  private problem: string | null;
  private lastAdd: AddSummary | null = null;

  private running = false;
  private closed = false;
  private idle: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private snapshot: CollectionSnapshot;

  constructor(deps: CollectionDeps) {
    this.store = deps.store;
    this.extract = deps.extract;
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => crypto.randomUUID());
    this.identify = deps.identify ?? contentFingerprint;
    this.problem = deps.storageProblem ?? null;
    this.snapshot = this.buildSnapshot();
  }

  // ---- reading state -------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): CollectionSnapshot => this.snapshot;

  /** Papers that are done and can be used now, while the rest continue. */
  readyPapers(): PaperRecord[] {
    return [...this.papers.values()].filter((p) => p.status === "done").map((p) => ({ ...p }));
  }

  /** The extracted text of a done paper. */
  readText(id: string): Promise<string | null> {
    return this.store.loadText(id);
  }

  /** Resolves when the background queue has nothing left it can read. */
  whenIdle(): Promise<void> {
    return this.idle;
  }

  needs(paper: PaperRecord): PaperNeed {
    if (paper.status !== "waiting" && paper.status !== "failed") return null;
    if (this.readsFromFolder(paper)) return this.access === "granted" ? null : "folder-access";
    if (this.files.has(paper.id)) return null;
    return "file";
  }

  /** True when the paper is in the remembered folder, so it is opened from there each time it is read. */
  readsFromFolder(paper: PaperRecord): boolean {
    return paper.origin.kind === "folder" && !!this.folder && paper.origin.folderId === this.folder.id;
  }

  // ---- lifecycle -----------------------------------------------------------

  async open(): Promise<void> {
    let loaded: PaperRecord[] = [];
    try {
      loaded = await this.store.loadPapers();
      this.folder = await this.store.loadFolder();
    } catch (error) {
      this.problem = `Your saved papers could not be opened: ${errorMessage(error)}`;
    }
    loaded.sort((a, b) => a.addedAt.localeCompare(b.addedAt) || a.fileName.localeCompare(b.fileName));
    for (const paper of loaded) {
      // A paper being read when the page closed is read again.
      if (paper.status === "processing") {
        paper.status = "waiting";
        await this.persist(() => this.store.savePaper(paper));
      }
      this.papers.set(paper.id, paper);
    }
    if (this.folder) this.access = await folderPermission(this.folder.handle, false);
    this.status = "ready";
    this.emit();
    this.pump();
  }

  /** Stops the background queue (the page is resetting or going away). */
  close() {
    this.closed = true;
    this.listeners.clear();
  }

  // ---- picking -------------------------------------------------------------

  /** Multi-file picker: adds the PDFs among `files`; already-kept ones are skipped or get their file back. */
  async addFiles(files: Iterable<File>): Promise<AddSummary> {
    return this.addFound(pickedFiles(files), null, "files");
  }

  /** Folder picker: remembers the folder (where the browser allows) and adds its PDFs. */
  async useFolder(handle: DirectoryHandleLike): Promise<AddSummary | null> {
    const id = this.folder && (await sameFolder(this.folder.handle, handle)) ? this.folder.id : this.newId();
    this.folder = { id, name: handle.name, handle };
    this.access = "granted"; // the user just picked it
    await this.persist(() => this.store.saveFolder(this.folder!));
    return this.scanRememberedFolder("folder");
  }

  /**
   * Check for new papers: looks in the remembered folder again and adds PDFs
   * that are not in the collection yet. Asks for folder access if the
   * browser needs the user to confirm it again; call it from a click.
   */
  async checkForNewPapers(): Promise<AddSummary | null> {
    if (!this.folder) return null;
    if (this.access !== "granted" && !(await this.grantFolderAccess())) return null;
    return this.scanRememberedFolder("check");
  }

  /** Asks the browser to let Lite read the remembered folder again. Call it from a click. */
  async grantFolderAccess(): Promise<boolean> {
    if (!this.folder) return false;
    this.access = await folderPermission(this.folder.handle, true);
    if (this.access !== "granted") {
      this.problem = `ClaimAtlas Lite was not allowed to read the folder “${this.folder.name}”. Papers from it wait until you allow it.`;
    } else if (this.problem?.startsWith("ClaimAtlas Lite was not allowed")) {
      this.problem = null;
    }
    this.emit();
    this.pump();
    return this.access === "granted";
  }

  /**
   * Retries a failed paper, or resumes a waiting one. A paper from the
   * remembered folder is opened from the folder again, so a file fixed there
   * is read. `file` is the PDF picked again: a corrected copy, or the same
   * file when the browser could not keep it (multi-file picks after a reload).
   */
  async retry(id: string, file?: File): Promise<{ ok: true } | { ok: false; reason: string }> {
    const paper = this.papers.get(id);
    if (!paper || (paper.status !== "failed" && paper.status !== "waiting")) {
      return { ok: false, reason: "This paper is not waiting or failed." };
    }
    if (file && this.readsFromFolder(paper)) {
      return { ok: false, reason: `This paper is read from the folder “${this.folder!.name}”. Fix the file there, then retry.` };
    }
    if (file) {
      if (isTooLarge(file)) return { ok: false, reason: `That file was not used: ${makeFailure("too-large").failure.message}` };
      let fingerprint: string;
      try {
        fingerprint = await this.identify(file);
      } catch (error) {
        return { ok: false, reason: `That file could not be read: ${errorMessage(error)}` };
      }
      // Checked again now that the file is read: the paper may have been deleted or retried meanwhile.
      if (!this.isKept(paper)) return { ok: false, reason: "This paper was deleted." };
      if (paper.status !== "failed" && paper.status !== "waiting") return { ok: false, reason: "This paper is already being read." };
      const other = this.keptWith(fingerprint, id);
      if (other) {
        return { ok: false, reason: `That file is already in your collection as “${other.title ?? other.fileName}”.` };
      }
      this.files.set(id, file);
      Object.assign(paper, { fileName: file.name, size: file.size, lastModified: file.lastModified, fingerprint });
    }
    const need = this.needs(paper);
    if (need === "folder-access" && !(await this.grantFolderAccess())) {
      return { ok: false, reason: "Allow access to the folder to retry this paper." };
    }
    if (need === "file") return { ok: false, reason: "Pick this PDF again to retry it." };

    Object.assign(paper, { status: "waiting", failure: null });
    await this.savePaper(paper);
    this.emit();
    this.pump();
    return { ok: true };
  }

  /**
   * Deletes a paper: its record, its text and any file held for it. The PDF on
   * the user's computer is not touched. Its links in maps are the caller's to
   * remove (`deletePaper` in lib/map/manage.ts).
   */
  async removePaper(id: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const paper = this.papers.get(id);
    // Out of the list first: from here on nothing saves the paper again.
    this.papers.delete(id);
    this.emit();
    try {
      await this.store.deletePaper(id);
    } catch (error) {
      if (paper) {
        // It is still stored, so it is still in the list. If it was being read, that starts over.
        if (paper.status === "processing") paper.status = "waiting";
        this.papers.set(id, paper);
        this.emit();
        this.pump();
      }
      return { ok: false, reason: `This browser did not let ClaimAtlas Lite delete the paper: ${errorMessage(error)}` };
    }
    this.files.delete(id);
    return { ok: true };
  }

  /** Drops a paper that another tab deleted. */
  forget(id: string) {
    if (!this.papers.delete(id)) return;
    this.files.delete(id);
    this.emit();
  }

  // ---- internals -----------------------------------------------------------

  /** False once the paper was deleted: work that is still going on for it must not save it again. */
  private isKept(paper: PaperRecord): boolean {
    return this.papers.get(paper.id) === paper;
  }

  private async savePaper(paper: PaperRecord): Promise<boolean> {
    return this.isKept(paper) && this.persist(() => this.store.savePaper(paper));
  }

  private async scanRememberedFolder(source: AddSummary["source"]): Promise<AddSummary | null> {
    const folder = this.folder!;
    let scan: FolderScan;
    try {
      scan = await scanFolder(folder.handle);
    } catch (error) {
      this.problem = `The folder “${folder.name}” could not be read: ${errorMessage(error)}`;
      this.emit();
      return null;
    }
    return this.addFound(scan, folder.id, source);
  }

  private async addFound(scan: FolderScan, folderId: string | null, source: AddSummary["source"]) {
    const candidates = await identifyFound(this.papers.values(), scan.pdfs, folderId, this.identify);
    // Decided against the papers kept now, not before the files were read: a retry or another pick
    // may have given the same PDF to a paper meanwhile. From here to the end of the loops below
    // nothing waits, so nothing else can change the collection in between.
    const plan = decideAdditions(this.papers.values(), candidates, folderId, (p) => this.needs(p) === "file");
    const now = this.now();
    const saves: PaperRecord[] = [];

    for (const { paperId, found } of plan.reattach) {
      this.files.set(paperId, found.file!);
    }
    for (const found of plan.add) {
      const origin = folderId ? { kind: "folder" as const, folderId, path: found.path } : { kind: "files" as const };
      const fileInfo = found.file ?? { name: found.name, size: 0, lastModified: 0 };
      const paper = newPaperRecord({ id: this.newId(), file: fileInfo, fingerprint: found.fingerprint, origin, now });
      if (found.file) {
        // Folder papers are opened from the folder when they are read, so only picked files are held.
        if (!folderId) this.files.set(paper.id, found.file);
        if (isTooLarge(found.file)) {
          // Kept as failed with the reason, without reading any of it.
          paper.status = "failed";
          paper.failure = makeFailure("too-large").failure;
        }
      } else {
        // Found but could not be opened: kept as failed, with the reason.
        paper.status = "failed";
        paper.failure = makeFailure("unreadable", found.error ?? undefined).failure;
      }
      this.papers.set(paper.id, paper);
      saves.push(paper);
    }
    for (const paper of saves) await this.savePaper(paper);

    const summary: AddSummary = {
      source,
      found: scan.pdfs.length,
      added: plan.add.length,
      alreadyKept: plan.alreadyKept.length,
      reattached: plan.reattach.length,
      otherFiles: scan.otherFiles,
    };
    this.lastAdd = summary;
    this.emit();
    this.pump();
    return summary;
  }

  /** Another kept paper with this fingerprint, if any. */
  private keptWith(fingerprint: string, exceptId: string): PaperRecord | undefined {
    for (const paper of this.papers.values()) {
      if (paper.id !== exceptId && paper.fingerprint === fingerprint) return paper;
    }
    return undefined;
  }

  private nextReadable(): PaperRecord | undefined {
    for (const paper of this.papers.values()) {
      if (paper.status === "waiting" && this.needs(paper) === null) return paper;
    }
    return undefined;
  }

  private pump() {
    if (this.running || this.closed || this.status !== "ready") return;
    this.running = true;
    this.idle = (async () => {
      try {
        for (let next = this.nextReadable(); next && !this.closed; next = this.nextReadable()) {
          await this.process(next);
        }
      } finally {
        this.running = false;
      }
      if (!this.closed && this.nextReadable()) {
        this.pump();
        await this.idle;
      }
    })();
  }

  private async process(paper: PaperRecord) {
    Object.assign(paper, { status: "processing", attempts: paper.attempts + 1, failure: null });
    this.emit();
    await this.savePaper(paper);

    let file: File | undefined;
    if (this.readsFromFolder(paper) && paper.origin.kind === "folder") {
      // Always the file as it is in the folder now, so a file fixed there since the last attempt is read.
      let fingerprint: string;
      try {
        file = await fileAtPath(this.folder!.handle, paper.origin.path);
        if (isTooLarge(file)) return this.fail(paper, makeFailure("too-large").failure);
        // Identified from its contents every time: a replacement can keep the old size and
        // modification time, so those are not proof that the contents are unchanged.
        fingerprint = await this.identify(file);
      } catch (error) {
        return this.fail(paper, makeFailure("unreadable", errorMessage(error)).failure);
      }
      // The file in the folder may now be a copy of another kept paper (it was replaced since it was
      // added). It is not read twice; the paper keeps its earlier identity, so fixing the file and
      // retrying reads it again.
      const other = this.keptWith(fingerprint, paper.id);
      if (other) {
        const where = other.origin.kind === "folder" ? other.origin.path : other.fileName;
        return this.fail(paper, makeFailure("duplicate", `same contents as “${where}”`).failure);
      }
      Object.assign(paper, { size: file.size, lastModified: file.lastModified, fingerprint });
    } else {
      file = this.files.get(paper.id);
    }
    if (!file) return this.fail(paper, makeFailure("unreadable").failure);
    if (isTooLarge(file)) return this.fail(paper, makeFailure("too-large").failure);

    const outcome = await this.extract(file);
    if (this.closed || !this.isKept(paper)) return;
    if (!outcome.ok) return this.fail(paper, outcome.failure);

    // The paper stays in processing until its record and text are saved together; only then is it done.
    const done: PaperRecord = {
      ...paper,
      status: "done",
      title: outcome.title,
      pageCount: outcome.pageCount,
      textLength: outcome.text.length,
      claims: outcome.claims ?? [],
      claimsSource: outcome.claimsSource ?? null,
      processedAt: this.now().toISOString(),
    };
    const saved = await this.persist(() => this.store.savePaperWithText(done, outcome.text));
    if (!saved) return this.fail(paper, makeFailure("not-saved").failure);
    Object.assign(paper, done);
    // Done: the file is no longer needed, only its text.
    this.files.delete(paper.id);
    this.emit();
  }

  private async fail(paper: PaperRecord, failure: Failure) {
    if (!this.isKept(paper)) return;
    Object.assign(paper, { status: "failed", failure, title: null, pageCount: null, textLength: null, processedAt: null });
    await this.savePaper(paper);
    this.emit();
  }

  /** Runs a storage write. A failure is shown on the page instead of being thrown. */
  private async persist(write: () => Promise<void>): Promise<boolean> {
    try {
      await write();
      return true;
    } catch (error) {
      this.problem = `This browser did not let ClaimAtlas Lite save your papers: ${errorMessage(error)}`;
      this.emit();
      return false;
    }
  }

  private buildSnapshot(): CollectionSnapshot {
    const papers = [...this.papers.values()].map((p) => ({ ...p, needs: this.needs(p), readsFromFolder: this.readsFromFolder(p) }));
    return {
      status: this.status,
      persistent: this.store.persistent,
      problem: this.problem,
      papers,
      progress: progressOf(papers),
      folder: this.folder ? { name: this.folder.name, access: this.access } : null,
      lastAdd: this.lastAdd,
    };
  }

  private emit() {
    if (this.closed) return;
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }
}
