/**
 * Finding PDFs in what the user picked, and deciding which ones are new.
 *
 * Folder picking uses the File System Access API (desktop Chrome and Edge).
 * The handle types below are the small part of that API Lite uses, so the
 * unit tests can supply plain objects in place of a real folder.
 */
import { fingerprintOf, type PaperRecord } from "./records";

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

export type AdditionPlan = {
  /** PDFs to add as new papers. */
  add: FoundPdf[];
  /** Kept papers that were waiting for their file (or failed) and whose file was just picked again. */
  reattach: { paperId: string; found: FoundPdf }[];
  /** PDFs that are already in the collection, or appear twice in this pick. */
  alreadyKept: FoundPdf[];
};

/**
 * Decides what a pick or a folder check adds. A PDF is the same paper as a
 * kept one when it has the same file name and size, or, inside the same
 * remembered folder, the same path. Nothing already kept is added
 * twice, and a PDF that appears twice in one pick is added once.
 *
 * `needsFile` says whether a kept paper is waiting for its file to be picked
 * again (multi-file browsers after a reload); such papers get the file back.
 */
export function planAdditions(
  kept: readonly PaperRecord[],
  found: readonly FoundPdf[],
  folderId: string | null,
  needsFile: (paper: PaperRecord) => boolean,
): AdditionPlan {
  const byFingerprint = new Map<string, PaperRecord>();
  const byPath = new Map<string, PaperRecord>();
  for (const paper of kept) {
    byFingerprint.set(paper.fingerprint, paper);
    if (paper.origin.kind === "folder" && paper.origin.folderId === folderId) byPath.set(paper.origin.path, paper);
  }

  const plan: AdditionPlan = { add: [], reattach: [], alreadyKept: [] };
  const seen = new Set<string>();
  const reattached = new Set<string>();

  for (const pdf of found) {
    const fingerprint = pdf.file ? fingerprintOf(pdf.file) : `unreadable|${folderId ?? "files"}|${pdf.path}`;
    const match = (pdf.file && byFingerprint.get(fingerprint)) || (folderId ? byPath.get(pdf.path) : undefined);

    if (match) {
      if (pdf.file && !reattached.has(match.id) && needsFile(match)) {
        plan.reattach.push({ paperId: match.id, found: pdf });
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
    plan.add.push(pdf);
  }
  return plan;
}
