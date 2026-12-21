/**
 * Finding PDFs in what the user picked, and deciding which ones are new.
 *
 * Folder picking uses the File System Access API (desktop Chrome and Edge).
 * The handle types below are the small part of that API Lite uses, so the
 * unit tests can supply plain objects in place of a real folder.
 */
import {
  contentFingerprint,
  isTooLarge,
  oversizedFingerprint,
  unreadableFingerprint,
  type PaperRecord,
} from "./records";

export type FileHandleLike = { kind: "file"; name: string; getFile(): Promise<File> };
export type DirectoryHandleLike = {
  kind: "directory";
  name: string;
  values(): AsyncIterable<FileHandleLike | DirectoryHandleLike>;
  getDirectoryHandle(name: string): Promise<DirectoryHandleLike>;
  getFileHandle(name: string): Promise<FileHandleLike>;
};

/** A PDF found in a folder or picked as a file. `file` is null when it was found but could not be opened. */
export type FoundPdf = { path: string; name: string; file: File | null; error: string | null };

export type FolderScan = {
  pdfs: FoundPdf[];
  /** Files that are not PDFs. They are counted so the page can say they were skipped. */
  otherFiles: number;
};

/** Nested folders are followed this deep; papers are rarely more than a few levels down. */
export const MAX_FOLDER_DEPTH = 8;

export function isPdfName(name: string): boolean {
  return /\.pdf$/i.test(name);
}

function isHidden(name: string): boolean {
  return name.startsWith(".");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Lists every PDF in a folder and its subfolders, in a stable order.
 * Hidden files and folders (names starting with ".") are left out, like the system file browser does.
 */
export async function scanFolder(root: DirectoryHandleLike, maxDepth: number = MAX_FOLDER_DEPTH): Promise<FolderScan> {
  const scan: FolderScan = { pdfs: [], otherFiles: 0 };

  async function walk(dir: DirectoryHandleLike, prefix: string, depth: number) {
    const entries: (FileHandleLike | DirectoryHandleLike)[] = [];
    for await (const entry of dir.values()) entries.push(entry);
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (isHidden(entry.name)) continue;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === "directory") {
        if (depth < maxDepth) await walk(entry, path, depth + 1);
        continue;
      }
      if (!isPdfName(entry.name)) {
        scan.otherFiles++;
        continue;
      }
      try {
        scan.pdfs.push({ path, name: entry.name, file: await entry.getFile(), error: null });
      } catch (error) {
        scan.pdfs.push({ path, name: entry.name, file: null, error: errorMessage(error) });
      }
    }
  }

  await walk(root, "", 0);
  return scan;
}

/** Files from the multi-file picker. Non-PDFs are counted, not added. */
export function pickedFiles(files: Iterable<File>): FolderScan {
  const scan: FolderScan = { pdfs: [], otherFiles: 0 };
  for (const file of files) {
    if (isPdfName(file.name) || file.type === "application/pdf") {
      scan.pdfs.push({ path: file.name, name: file.name, file, error: null });
    } else {
      scan.otherFiles++;
    }
  }
  return scan;
}

/** Opens a file by its path inside the remembered folder. */
export async function fileAtPath(root: DirectoryHandleLike, path: string): Promise<File> {
  const parts = path.split("/");
  let dir = root;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
  const handle = await dir.getFileHandle(parts[parts.length - 1]);
  return handle.getFile();
}

/** A found PDF with its fingerprint (see `PaperRecord.fingerprint`). */
export type IdentifiedPdf = FoundPdf & { fingerprint: string };
/** A found PDF after identification. `fingerprint` is null when it was not read because a kept paper is at its path. */
export type CandidatePdf = FoundPdf & { fingerprint: string | null };

export type AdditionPlan = {
  /** PDFs to add as new papers. */
  add: IdentifiedPdf[];
  /** Kept papers that were waiting for their file (or failed) and whose file was just picked again. */
  reattach: { paperId: string; found: IdentifiedPdf }[];
  /** PDFs that are already in the collection, or appear twice in this pick. */
  alreadyKept: FoundPdf[];
};

function keptAtPath(kept: Iterable<PaperRecord>, folderId: string | null): Map<string, PaperRecord> {
  const byPath = new Map<string, PaperRecord>();
  if (!folderId) return byPath;
  for (const paper of kept) {
    if (paper.origin.kind === "folder" && paper.origin.folderId === folderId) byPath.set(paper.origin.path, paper);
  }
  return byPath;
}

/**
 * Reads each found PDF once to identify it by its contents (`identify`).
 *
 * Not read: PDFs at the path of a kept paper in the same remembered folder (so checking a folder
 * whose papers are all kept does not read every file again), and PDFs over `MAX_PDF_BYTES`, which
 * are identified by `oversizedFingerprint(...)` from their size alone.
 */
export async function identifyFound(
  kept: Iterable<PaperRecord>,
  found: readonly FoundPdf[],
  folderId: string | null,
  identify: (file: File) => Promise<string> = contentFingerprint,
): Promise<CandidatePdf[]> {
  const byPath = keptAtPath(kept, folderId);
  const candidates: CandidatePdf[] = [];
  for (const pdf of found) {
    if (folderId && byPath.has(pdf.path)) {
      candidates.push({ ...pdf, fingerprint: null });
    } else if (!pdf.file) {
      candidates.push({ ...pdf, fingerprint: unreadableFingerprint(folderId, pdf.path) });
    } else if (isTooLarge(pdf.file)) {
      candidates.push({ ...pdf, fingerprint: oversizedFingerprint(folderId, pdf.path, pdf.file) });
    } else {
      try {
        candidates.push({ ...pdf, fingerprint: await identify(pdf.file) });
      } catch (error) {
        // The file went away or changed while it was being read: kept as unreadable, with the reason.
        candidates.push({ ...pdf, file: null, error: errorMessage(error), fingerprint: unreadableFingerprint(folderId, pdf.path) });
      }
    }
  }
  return candidates;
}

/**
 * Decides what identified PDFs add, against the papers kept right now. A PDF is the same paper as a
 * kept one when, inside the same remembered folder, it is at the same path, or otherwise when it has
 * the same fingerprint. Nothing already kept is added twice, a PDF that appears twice in one pick is
 * added once, and different PDFs are never merged because their names and sizes match.
 *
 * Synchronous on purpose: the caller applies the plan before anything else can change the
 * collection, so a PDF added or given to a paper by a retry while the files were being read is
 * recognised as kept instead of being added again.
 *
 * `needsFile` says whether a kept paper is waiting for its file to be picked again (multi-file
 * browsers after a reload); such papers get the file back.
 */
export function decideAdditions(
  kept: Iterable<PaperRecord>,
  candidates: readonly CandidatePdf[],
  folderId: string | null,
  needsFile: (paper: PaperRecord) => boolean,
): AdditionPlan {
  const papers = [...kept];
  const byPath = keptAtPath(papers, folderId);
  const byFingerprint = new Map<string, PaperRecord>();
  for (const paper of papers) byFingerprint.set(paper.fingerprint, paper);

  const plan: AdditionPlan = { add: [], reattach: [], alreadyKept: [] };
  const seen = new Set<string>();
  const reattached = new Set<string>();

  for (const pdf of candidates) {
    const { fingerprint } = pdf;
    if ((folderId && byPath.has(pdf.path)) || fingerprint === null) {
      plan.alreadyKept.push(pdf);
      continue;
    }
    const match = pdf.file ? byFingerprint.get(fingerprint) : undefined;
    if (match) {
      if (!reattached.has(match.id) && needsFile(match)) {
        plan.reattach.push({ paperId: match.id, found: { ...pdf, fingerprint } });
        reattached.add(match.id);
      } else {
        plan.alreadyKept.push(pdf);
      }
      continue;
    }
    if (seen.has(fingerprint)) {
      plan.alreadyKept.push(pdf);
      continue;
    }
    seen.add(fingerprint);
    plan.add.push({ ...pdf, fingerprint });
  }
  return plan;
}

/** `identifyFound` then `decideAdditions` against the same kept papers. */
export async function planAdditions(
  kept: readonly PaperRecord[],
  found: readonly FoundPdf[],
  folderId: string | null,
  needsFile: (paper: PaperRecord) => boolean,
  identify: (file: File) => Promise<string> = contentFingerprint,
): Promise<AdditionPlan> {
  return decideAdditions(kept, await identifyFound(kept, found, folderId, identify), folderId, needsFile);
}
