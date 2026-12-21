/**
 * A paper in the user's collection, and the rules for what Lite keeps of it.
 *
 * Retained-data rule (lite PRD L-1): Lite keeps the extracted text, claims
 * and quotes of a paper, plus the few facts needed to find the file again
 * (name, folder path, size, date). It never keeps a copy of the PDF. Every
 * write goes through `toStoredPaper` / `toStoredText`, which accept only
 * those fields and refuse binary data of any kind.
 */
import type { Failure } from "./failures";

export type PaperStatus = "waiting" | "processing" | "done" | "failed";

/** Where the file came from, so Lite can read it again without copying it. */
export type PaperOrigin =
  | { kind: "folder"; folderId: string; path: string }
  | { kind: "files" };

/** Filled by later slices (claims from abstract and introduction; quotes found word for word in the text). */
export type Claim = { id: string; text: string };
export type Quote = { id: string; text: string; claimId: string | null };

export type PaperRecord = {
  id: string;
  /**
   * File name + size: identifies the same file across picks and folder checks without reading it.
   * The modification time is left out because copies and some pickers report a new one for the same file.
   */
  fingerprint: string;
  fileName: string;
  origin: PaperOrigin;
  size: number;
  lastModified: number;
  addedAt: string;
  status: PaperStatus;
  /** How many times reading has been attempted. */
  attempts: number;
  failure: Failure | null;
  title: string | null;
  pageCount: number | null;
  /** Characters of extracted text kept for this paper (the text itself is stored separately). */
  textLength: number | null;
  claims: Claim[];
  quotes: Quote[];
  processedAt: string | null;
};

/** The only fields of a paper that are ever written to browser storage. */
export const RETAINED_PAPER_FIELDS = [
  "id",
  "fingerprint",
  "fileName",
  "origin",
  "size",
  "lastModified",
  "addedAt",
  "status",
  "attempts",
  "failure",
  "title",
  "pageCount",
  "textLength",
  "claims",
  "quotes",
  "processedAt",
] as const satisfies readonly (keyof PaperRecord)[];

export class RetentionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetentionError";
  }
}

export function fingerprintOf(file: { name: string; size: number }): string {
  return `${file.name}|${file.size}`;
}

function isBinary(value: object): boolean {
  if (typeof Blob !== "undefined" && value instanceof Blob) return true; // includes File
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return true;
  if (typeof SharedArrayBuffer !== "undefined" && value instanceof SharedArrayBuffer) return true;
  return false;
}

/** Throws if `value` holds anything but plain text, numbers, booleans, null, arrays and plain objects. */
export function assertPlainData(value: unknown, path = "paper"): void {
  if (value === null || ["string", "number", "boolean"].includes(typeof value)) return;
  if (typeof value !== "object") throw new RetentionError(`${path} is a ${typeof value}, which Lite does not store.`);
  if (isBinary(value)) throw new RetentionError(`${path} holds file contents; Lite never stores PDF data.`);
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertPlainData(item, `${path}[${i}]`));
    return;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new RetentionError(`${path} is not plain data, so Lite does not store it.`);
  }
  for (const [key, item] of Object.entries(value)) assertPlainData(item, `${path}.${key}`);
}

/** The storable form of a paper: only retained fields, only plain data. */
export function toStoredPaper(record: PaperRecord): PaperRecord {
  const stored = {} as Record<string, unknown>;
  for (const field of RETAINED_PAPER_FIELDS) stored[field] = record[field];
  assertPlainData(stored);
  return structuredClone(stored) as PaperRecord;
}

/** Extracted text is stored as a string and nothing else. */
export function toStoredText(id: string, text: unknown): { id: string; text: string } {
  if (typeof text !== "string") throw new RetentionError("Only extracted text is stored for a paper.");
  return { id, text };
}

export function newPaperRecord(input: {
  id: string;
  file: { name: string; size: number; lastModified: number };
  origin: PaperOrigin;
  now: Date;
}): PaperRecord {
  return {
    id: input.id,
    fingerprint: fingerprintOf(input.file),
    fileName: input.file.name,
    origin: input.origin,
    size: input.file.size,
    lastModified: input.file.lastModified,
    addedAt: input.now.toISOString(),
    status: "waiting",
    attempts: 0,
    failure: null,
    title: null,
    pageCount: null,
    textLength: null,
    claims: [],
    quotes: [],
    processedAt: null,
  };
}

export type Progress = { total: number; done: number; failed: number; waiting: number; processing: number };

export function progressOf(papers: readonly Pick<PaperRecord, "status">[]): Progress {
  const progress: Progress = { total: papers.length, done: 0, failed: 0, waiting: 0, processing: 0 };
  for (const paper of papers) progress[paper.status]++;
  return progress;
}

/** Plain-data check used when loading: anything that is not a well-formed record is not shown as a paper. */
export function isPaperRecord(value: unknown): value is PaperRecord {
  if (!value || typeof value !== "object") return false;
  const r = value as Record<string, unknown>;
  const origin = r.origin as Record<string, unknown> | undefined;
  return (
    typeof r.id === "string" &&
    typeof r.fingerprint === "string" &&
    typeof r.fileName === "string" &&
    !!origin &&
    (origin.kind === "files" || (origin.kind === "folder" && typeof origin.folderId === "string" && typeof origin.path === "string")) &&
    typeof r.size === "number" &&
    typeof r.lastModified === "number" &&
    typeof r.addedAt === "string" &&
    ["waiting", "processing", "done", "failed"].includes(r.status as string) &&
    typeof r.attempts === "number" &&
    Array.isArray(r.claims) &&
    Array.isArray(r.quotes)
  );
}
