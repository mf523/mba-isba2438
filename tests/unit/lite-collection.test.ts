import { describe, expect, it } from "vitest";
import { PaperCollection } from "../../lite/lib/collection/collection";
import {
  decideAdditions,
  identifyFound,
  pickedFiles,
  planAdditions,
  scanFolder,
  type DirectoryHandleLike,
  type FileHandleLike,
} from "../../lite/lib/collection/discovery";
import { classifyOpenError, extractPdf, MAX_PDF_BYTES } from "../../lite/lib/collection/extract";
import { createWorkerExtractor, type Extract } from "../../lite/lib/collection/extractor";
import { claimId } from "../../lite/lib/collection/claims";
import { typesetPdf, type TypesetLineSpec } from "../../lite/test-support/pdfs";
import { failure, FAILURE_MESSAGES, type ExtractionOutcome } from "../../lite/lib/collection/failures";
import {
  RETAINED_PAPER_FIELDS,
  RetentionError,
  assertPlainData,
  contentFingerprint,
  newPaperRecord,
  toStoredPaper,
  toStoredText,
  type PaperRecord,
} from "../../lite/lib/collection/records";
import { MemoryPaperStore, type PaperStore } from "../../lite/lib/collection/store";
import { blankPdf, brokenPdf, scannedPdf, textPdf } from "../../lite/test-support/pdfs";

const NOW = new Date("2026-12-21T12:00:00.000Z");

function pdfFile(name: string, bytes: Uint8Array<ArrayBuffer> = textPdf(name.replace(/\.pdf$/, "")), lastModified = 1_700_000_000_000) {
  return new File([bytes], name, { type: "application/pdf", lastModified });
}

type Tree = { [name: string]: File | Error | Tree };

/** A folder made of plain objects, shaped like the browser's FileSystemDirectoryHandle. */
function folder(name: string, tree: Tree): DirectoryHandleLike {
  const entry = (childName: string, value: File | Error | Tree): FileHandleLike | DirectoryHandleLike => {
    if (value instanceof File || value instanceof Error) {
      return {
        kind: "file",
        name: childName,
        getFile: async () => {
          if (value instanceof Error) throw value;
          return value;
        },
      };
    }
    return folder(childName, value);
  };
  return {
    kind: "directory",
    name,
    async *values() {
      for (const [childName, value] of Object.entries(tree)) yield entry(childName, value);
    },
    async getDirectoryHandle(child: string) {
      const value = tree[child];
      if (!value || value instanceof File || value instanceof Error) throw new Error(`NotFoundError: ${child}`);
      return folder(child, value);
    },
    async getFileHandle(child: string) {
      const value = tree[child];
      if (!value || !(value instanceof File || value instanceof Error)) throw new Error(`NotFoundError: ${child}`);
      return entry(child, value) as FileHandleLike;
    },
  };
}

/** An extractor the test controls: each call waits until the test releases it. */
function controlledExtractor() {
  const pending: { file: File; resolve: (o: ExtractionOutcome) => void }[] = [];
  const waiters: (() => void)[] = [];
  const extract: Extract = (file) =>
    new Promise((resolve) => {
      pending.push({ file, resolve });
      waiters.splice(0).forEach((w) => w());
    });
  return {
    extract,
    pending,
    async next() {
      while (pending.length === 0) await new Promise<void>((r) => waiters.push(r));
      return pending.shift()!;
    },
  };
}

const okOutcome = (file: File): ExtractionOutcome => ({
  ok: true,
  title: `Title of ${file.name}`,
  text: `Extracted text of ${file.name}. `.repeat(20),
  pageCount: 3,
});

/** Reads real PDFs, in process, the way the worker does. */
const realExtract: Extract = async (file) => extractPdf(new Uint8Array(await file.arrayBuffer()), file.name);

function makeCollection(store = new MemoryPaperStore(), extract: Extract = realExtract, identify?: (file: File) => Promise<string>) {
  let n = 0;
  return new PaperCollection({ store, extract, now: () => NOW, newId: () => `paper-${++n}`, identify });
}

/**
 * A PDF just over the size limit. Its contents cannot be read: every read is recorded and refused,
 * the way a very large file can fail to load into the tab.
 */
function oversizedFile(name: string) {
  const reads: string[] = [];
  const file = pdfFile(name);
  Object.defineProperty(file, "size", { value: MAX_PDF_BYTES + 1 });
  for (const method of ["arrayBuffer", "bytes", "text", "stream", "slice"]) {
    Object.defineProperty(file, method, {
      value: () => {
        reads.push(method);
        throw new Error("NotReadableError: read refused");
      },
    });
  }
  return { file, reads };
}

/** Identifies files by their contents, except that the test can hold the next call until it releases it. */
function holdableIdentify() {
  let hold: { arrived: Promise<void>; arrive: () => void; release: () => void; released: Promise<void> } | null = null;
  const identify = async (file: File) => {
    const current = hold;
    hold = null;
    if (current) {
      current.arrive();
      await current.released;
    }
    return contentFingerprint(file);
  };
  return {
    identify,
    /** Holds the next identification. `arrived` resolves when it starts; `release` lets it finish. */
    holdNext() {
      let arrive!: () => void;
      let release!: () => void;
      const arrived = new Promise<void>((r) => (arrive = r));
      const released = new Promise<void>((r) => (release = r));
      hold = { arrived, arrive, release, released };
      return { arrived, release };
    },
  };
}

function expectNoDuplicateContents(papers: readonly PaperRecord[]) {
  const fingerprints = papers.map((p) => p.fingerprint);
  expect(new Set(fingerprints).size).toBe(fingerprints.length);
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("discovery", () => {
  it("finds PDFs in a folder and its subfolders in a stable order, skipping hidden entries and counting other files", async () => {
    const root = folder("Papers", {
      "b.pdf": pdfFile("b.pdf"),
      "A.PDF": pdfFile("A.PDF"),
      "notes.txt": new File(["x"], "notes.txt"),
      ".hidden.pdf": pdfFile(".hidden.pdf"),
      ".git": { "c.pdf": pdfFile("c.pdf") },
      "2024": { "deep.pdf": pdfFile("deep.pdf"), "figure.png": new File(["x"], "figure.png") },
    });
    const scan = await scanFolder(root);
    expect(scan.pdfs.map((p) => p.path)).toEqual(["2024/deep.pdf", "A.PDF", "b.pdf"]);
    expect(scan.otherFiles).toBe(2);
    expect(scan.pdfs.every((p) => p.file instanceof File && p.error === null)).toBe(true);
  });

  it("reports a PDF that cannot be opened instead of leaving it out", async () => {
    const scan = await scanFolder(folder("Papers", { "gone.pdf": new Error("NotFoundError: moved") }));
    expect(scan.pdfs).toEqual([{ path: "gone.pdf", name: "gone.pdf", file: null, error: "NotFoundError: moved" }]);
  });

  it("stops following nested folders past the depth limit", async () => {
    const scan = await scanFolder(folder("r", { a: { b: { "x.pdf": pdfFile("x.pdf") } }, "y.pdf": pdfFile("y.pdf") }), 1);
    expect(scan.pdfs.map((p) => p.path)).toEqual(["y.pdf"]);
  });

  it("takes only PDFs from the multi-file picker", () => {
    const scan = pickedFiles([pdfFile("one.pdf"), new File(["x"], "slides.key"), new File(["%PDF"], "noext", { type: "application/pdf" })]);
    expect(scan.pdfs.map((p) => p.name)).toEqual(["one.pdf", "noext"]);
    expect(scan.otherFiles).toBe(1);
  });
});

describe("deduplication", () => {
  const kept = async (file: File, extra: Partial<PaperRecord> = {}): Promise<PaperRecord> => ({
    ...newPaperRecord({
      id: `id-${file.name}`,
      file,
      fingerprint: await contentFingerprint(file),
      origin: { kind: "files" },
      now: NOW,
    }),
    status: "done",
    ...extra,
  });
  const found = (file: File, path = file.name) => ({ path, name: file.name, file, error: null });

  /** Two different PDFs with the same name and the same size. */
  function sameNameAndSize(name: string) {
    const a = pdfFile(name, textPdf("Paper A"));
    const b = pdfFile(name, textPdf("Paper B"));
    expect(a.size).toBe(b.size);
    return [a, b] as const;
  }

  it("identifies a file by its contents", async () => {
    const [a, b] = sameNameAndSize("paper.pdf");
    expect(await contentFingerprint(a)).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(await contentFingerprint(a)).toBe(await contentFingerprint(pdfFile("renamed.pdf", textPdf("Paper A"), 1)));
    expect(await contentFingerprint(a)).not.toBe(await contentFingerprint(b));
  });

  it("does not add a PDF that is already kept, even with a new modification time", async () => {
    const repicked = pdfFile("a.pdf", undefined, 1_900_000_000_000);
    const plan = await planAdditions([await kept(pdfFile("a.pdf"))], [found(repicked), found(pdfFile("b.pdf"))], null, () => false);
    expect(plan.add.map((p) => p.name)).toEqual(["b.pdf"]);
    expect(plan.alreadyKept.map((p) => p.name)).toEqual(["a.pdf"]);
  });

  it("adds a different PDF with the same name and size as a kept one (multi-file picks)", async () => {
    const [a, b] = sameNameAndSize("paper.pdf");
    const plan = await planAdditions([await kept(a)], [found(b), found(a)], null, () => false);
    expect(plan.add).toEqual([expect.objectContaining({ file: b, fingerprint: await contentFingerprint(b) })]);
    expect(plan.alreadyKept.map((p) => p.file)).toEqual([a]);
  });

  it("adds a different PDF with the same name and size as a kept one at another path (folder checks)", async () => {
    const [a, b] = sameNameAndSize("paper.pdf");
    const record = await kept(a, { origin: { kind: "folder", folderId: "F", path: "paper.pdf" } });
    const plan = await planAdditions([record], [found(a, "paper.pdf"), found(b, "new/paper.pdf")], "F", () => false);
    expect(plan.add.map((p) => p.path)).toEqual(["new/paper.pdf"]);
    expect(plan.alreadyKept.map((p) => p.path)).toEqual(["paper.pdf"]);
  });

  it("treats a changed file as new, unless it is at a known path in the same folder", async () => {
    const record = await kept(pdfFile("a.pdf"), { origin: { kind: "folder", folderId: "F", path: "sub/a.pdf" } });
    const changed = pdfFile("a.pdf", textPdf("a, revised"), 1_800_000_000_000);
    expect((await planAdditions([record], [found(changed, "sub/a.pdf")], "F", () => false)).add).toEqual([]);
    expect((await planAdditions([record], [found(changed, "sub/a.pdf")], "OTHER", () => false)).add).toHaveLength(1);
  });

  it("does not read files that are matched by their folder path", async () => {
    const record = await kept(pdfFile("a.pdf"), { origin: { kind: "folder", folderId: "F", path: "a.pdf" } });
    const read: string[] = [];
    const identify = async (file: File) => (read.push(file.name), contentFingerprint(file));
    await planAdditions([record], [found(pdfFile("a.pdf")), found(pdfFile("b.pdf"))], "F", () => false, identify);
    expect(read).toEqual(["b.pdf"]);
  });

  it("adds a PDF that appears twice in one pick only once, but keeps both of two different same-named PDFs", async () => {
    const plan = await planAdditions([], [found(pdfFile("a.pdf"), "x/a.pdf"), found(pdfFile("a.pdf"), "y/a.pdf")], "F", () => false);
    expect(plan.add.map((p) => p.path)).toEqual(["x/a.pdf"]);
    expect(plan.alreadyKept.map((p) => p.path)).toEqual(["y/a.pdf"]);

    const [a, b] = sameNameAndSize("paper.pdf");
    const both = await planAdditions([], [found(a, "x/paper.pdf"), found(b, "y/paper.pdf")], "F", () => false);
    expect(both.add.map((p) => p.path)).toEqual(["x/paper.pdf", "y/paper.pdf"]);
  });

  it("gives a kept paper its file back when it was waiting for it", async () => {
    const waiting = await kept(pdfFile("a.pdf"), { status: "waiting" });
    const plan = await planAdditions([waiting], [found(pdfFile("a.pdf"))], null, (p) => p.id === waiting.id);
    expect(plan.reattach).toEqual([{ paperId: waiting.id, found: expect.objectContaining({ name: "a.pdf" }) }]);
    expect(plan.add).toEqual([]);
  });

  it("decides again against the papers kept now: a PDF given to a paper while it was being identified is not added", async () => {
    const pdf = pdfFile("a.pdf");
    const candidates = await identifyFound([], [found(pdf)], null);
    expect(decideAdditions([], candidates, null, () => false).add).toHaveLength(1);
    // Meanwhile a retry gave the same PDF to a kept paper.
    const retried = await kept(pdf, { status: "waiting" });
    const plan = decideAdditions([retried], candidates, null, () => false);
    expect(plan.add).toEqual([]);
    expect(plan.alreadyKept.map((p) => p.name)).toEqual(["a.pdf"]);
  });

  it("does not read a PDF over the size limit; the same one picked again is recognised by name, size and date", async () => {
    const { file, reads } = oversizedFile("huge.pdf");
    const identify = async (f: File) => contentFingerprint(f);
    const plan = await planAdditions([], [found(file), found(pdfFile("b.pdf"))], null, () => false, identify);
    expect(reads).toEqual([]);
    expect(plan.add.map((p) => [p.name, p.fingerprint.split("|")[0]])).toEqual([
      ["huge.pdf", "oversized"],
      ["b.pdf", expect.stringMatching(/^sha256:/)],
    ]);
    const record = await kept(pdfFile("b.pdf"));
    const again = await planAdditions([{ ...record, id: "huge", fingerprint: plan.add[0].fingerprint }], [found(file)], null, () => false);
    expect(again.alreadyKept.map((p) => p.name)).toEqual(["huge.pdf"]);
    expect(reads).toEqual([]);
    await expect(contentFingerprint(file)).rejects.toThrow(RangeError);
    expect(reads).toEqual([]);
  });

  it("keeps a PDF that could not be read while identifying it, as unreadable", async () => {
    const identify = async () => {
      throw new Error("NotReadableError: changed");
    };
    const plan = await planAdditions([], [found(pdfFile("a.pdf"))], "F", () => false, identify);
    expect(plan.add).toEqual([
      expect.objectContaining({ path: "a.pdf", file: null, error: "NotReadableError: changed", fingerprint: "unreadable|F|a.pdf" }),
    ]);
  });
});

describe("Check for new papers and picks with same-named PDFs", () => {
  it("folder: a different PDF with the same name and size in another subfolder is added", async () => {
    const tree: Tree = { "paper.pdf": pdfFile("paper.pdf", textPdf("Paper A")) };
    const collection = makeCollection();
    await collection.open();
    await collection.useFolder(folder("Papers", tree));
    await collection.whenIdle();

    tree["new"] = { "paper.pdf": pdfFile("paper.pdf", textPdf("Paper B")) };
    expect(await collection.checkForNewPapers()).toMatchObject({ found: 2, added: 1, alreadyKept: 1 });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.map((p) => [p.origin.kind === "folder" && p.origin.path, p.title])).toEqual([
      ["paper.pdf", "Paper A"],
      ["new/paper.pdf", "Paper B"],
    ]);
    expect(await collection.checkForNewPapers()).toMatchObject({ found: 2, added: 0, alreadyKept: 2 });
  });

  it("multi-file: a different PDF with the same name and size is added; the same PDF picked again is not", async () => {
    const collection = makeCollection();
    await collection.open();
    const a = pdfFile("paper.pdf", textPdf("Paper A"));
    await collection.addFiles([a]);
    await collection.whenIdle();

    expect(await collection.addFiles([pdfFile("paper.pdf", textPdf("Paper B")), a])).toMatchObject({
      found: 2,
      added: 1,
      alreadyKept: 1,
    });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.map((p) => p.title)).toEqual(["Paper A", "Paper B"]);
    expect(await collection.addFiles([pdfFile("paper.pdf", textPdf("Paper B"), 1)])).toMatchObject({ added: 0, alreadyKept: 1 });
  });
});

describe("retained-data rules", () => {
  it("stores only the retained fields of a paper", () => {
    const record = newPaperRecord({ id: "p1", file: pdfFile("a.pdf"), fingerprint: "sha256:x", origin: { kind: "files" }, now: NOW });
    const sneaky = { ...record, file: pdfFile("a.pdf"), bytes: new Uint8Array([1, 2]), extra: "x" } as PaperRecord;
    const stored = toStoredPaper(sneaky);
    expect(Object.keys(stored).sort()).toEqual([...RETAINED_PAPER_FIELDS].sort());
    expect(stored).not.toHaveProperty("file");
    expect(stored).not.toHaveProperty("bytes");
  });

  it("refuses file contents anywhere in a stored paper", () => {
    for (const binary of [new Blob(["%PDF"]), pdfFile("a.pdf"), new ArrayBuffer(4), new Uint8Array(4), new DataView(new ArrayBuffer(2))]) {
      expect(() => assertPlainData({ claims: [{ id: "c", text: binary }] })).toThrow(RetentionError);
    }
    const record = newPaperRecord({ id: "p1", file: pdfFile("a.pdf"), fingerprint: "sha256:x", origin: { kind: "files" }, now: NOW });
    expect(() => toStoredPaper({ ...record, quotes: [{ id: "q", text: new Uint8Array(1) as never, claimId: null }] })).toThrow(
      /never stores PDF data/,
    );
  });

  it("keeps only text as a paper's extracted text", () => {
    expect(toStoredText("p1", "hello")).toEqual({ id: "p1", text: "hello" });
    expect(() => toStoredText("p1", new Uint8Array(3))).toThrow(RetentionError);
  });

  it("after processing, the store holds text and records but no PDF bytes", async () => {
    const store = new MemoryPaperStore();
    const collection = makeCollection(store);
    await collection.open();
    await collection.addFiles([pdfFile("Evidence Grounding.pdf")]);
    await collection.whenIdle();

    const [paper] = await store.loadPapers();
    expect(paper.status).toBe("done");
    expect(Object.keys(paper).sort()).toEqual([...RETAINED_PAPER_FIELDS].sort());
    expect(paper.claims).toEqual([]);
    expect(paper.claimsSource).toBe("text"); // read by the text rules: no abstract in the generated body
    expect(paper.quotes).toEqual([]);
    expect(() => assertPlainData(paper)).not.toThrow();
    const text = await store.loadText(paper.id);
    expect(text).toContain("grounding each statement in a verbatim");
    expect(text).not.toContain("%PDF");
    expect(paper.textLength).toBe(text!.length);
  });

  it("stores the claims an extraction outcome carries, with how they were read", async () => {
    const control = controlledExtractor();
    const collection = makeCollection(new MemoryPaperStore(), control.extract);
    await collection.open();
    await collection.addFiles([pdfFile("typeset.pdf")]);
    const pick = await control.next();
    pick.resolve({
      ok: true,
      title: "A Typeset Paper",
      text: `Extracted text of ${pick.file.name}. `.repeat(20),
      pageCount: 3,
      claims: [{ id: "claim-stored", text: "Restored marshes accumulate carbon within a few years of rewetting." }],
      claimsSource: "typeset",
    });
    await collection.whenIdle();

    const [paper] = collection.getSnapshot().papers;
    expect(paper.status).toBe("done");
    expect(paper.claims).toEqual([{ id: "claim-stored", text: "Restored marshes accumulate carbon within a few years of rewetting." }]);
    expect(paper.claimsSource).toBe("typeset");
    expect(() => assertPlainData(paper)).not.toThrow();
  });

  it("reads and stores the typeset claims through the real extractor", async () => {
    const store = new MemoryPaperStore();
    const collection = makeCollection(store, realExtract);
    await collection.open();
    const pdf = typesetPdf([
      { pieces: [{ text: "Abstract", font: "bold", size: 12 }] },
      { pieces: [{ text: "Restored marshes accumulate carbon in their soils within a few years of rewetting, which our ten marshes show.", size: 10 }] },
      { pieces: [{ text: "2. Methods", font: "bold", size: 12 }] },
      { pieces: [{ text: "Cores were taken at three depths and measured by dry combustion on each site, with a shared drying protocol.", size: 10 }] },
    ], { title: "Marsh Soil Carbon" });
    await collection.addFiles([pdfFile("marsh.pdf", pdf)]);
    await collection.whenIdle();

    const [paper] = await store.loadPapers();
    expect(paper.status).toBe("done");
    const claimText = "Restored marshes accumulate carbon in their soils within a few years of rewetting, which our ten marshes show.";
    expect(paper.claims).toEqual([{ id: claimId(claimText), text: claimText }]);
    expect(paper.claimsSource).toBe("typeset");
  });
});

describe("failure reasons", () => {
  const extract = (bytes: Uint8Array) => extractPdf(bytes, "paper.pdf");

  it("reads a text PDF: title from metadata, text from every page", async () => {
    const result = await extract(textPdf("Verbatim Quotes Reduce Hallucinated Citations", { pages: 3 }));
    expect(result).toMatchObject({ ok: true, title: "Verbatim Quotes Reduce Hallucinated Citations", pageCount: 3 });
  });

  it("falls back to the first text line, then the file name, for the title", async () => {
    const result = await extract(textPdf("A Study of Claim Maps", { metadataTitle: false }));
    expect(result).toMatchObject({ ok: true, title: "A Study of Claim Maps" });
  });

  /** Ten 10pt body lines, like the first page's prose; nothing set larger on its own. */
  const body: TypesetLineSpec[] = Array.from({ length: 10 }, (_, i) => ({
    pieces: [{ text: `We study claim ${i}: grounding a statement in a verbatim quotation from its source reduces error.` }],
  }));

  it.each([
    [
      "a larger notice above the title",
      [
        { pieces: [{ text: "Provided proper attribution is provided, Google hereby grants permission", size: 12 }] },
        { pieces: [{ text: "to reproduce the tables and figures in this paper", size: 12 }] },
        { pieces: [{ text: "scholarly works.", size: 12 }] },
        { pieces: [{ text: "Attention Is All You Need", font: "timesBold", size: 17.2 }] },
      ],
      "Attention Is All You Need",
    ],
    [
      "a conference line above a two-line title",
      [
        { pieces: [{ text: "Published as a conference paper at ICLR 2021" }] },
        { pieces: [{ text: "AN IMAGE IS WORTH 16X16 WORDS:", font: "timesBold", size: 13.8 }] },
        { pieces: [{ text: "TRANSFORMERS FOR IMAGE RECOGNITION AT SCALE", font: "timesBold", size: 13.8 }] },
      ],
      "AN IMAGE IS WORTH 16X16 WORDS: TRANSFORMERS FOR IMAGE RECOGNITION AT SCALE",
    ],
    [
      "a two-line title",
      [
        { pieces: [{ text: "BERT: Pre-training of Deep Bidirectional", font: "timesBold", size: 14.3 }] },
        { pieces: [{ text: "Transformers for Language Understanding", font: "timesBold", size: 14.3 }] },
      ],
      "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding",
    ],
    [
      "a title with footnote marks on its own baseline",
      [
        { pieces: [{ text: "Language Models are Few-Shot Learners", font: "timesBold", size: 17.2 }] },
        { pieces: [{ text: "*", size: 7 }] },
      ],
      "Language Models are Few-Shot Learners",
    ],
    [
      "a repository header set larger than the title",
      [
        { pieces: [{ text: "Published as a conference paper at ICLR 2015", size: 20 }] },
        { pieces: [{ text: "NEURAL MACHINE TRANSLATION BY JOINTLY", font: "timesBold", size: 13.8 }] },
        { pieces: [{ text: "LEARNING TO ALIGN AND TRANSLATE", font: "timesBold", size: 13.8 }] },
      ],
      "NEURAL MACHINE TRANSLATION BY JOINTLY LEARNING TO ALIGN AND TRANSLATE",
    ],
  ])("the title is kept whole above %s", async (_label, titleLines, expected) => {
    const result = await extract(typesetPdf([...(titleLines as TypesetLineSpec[]), ...body]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe(expected);
  });

  /** The four review cases for this commit, as generated papers read by `extractPdf`. */
  it.each([
    [
      "an oversized Accepted-as banner above an 18pt title",
      [
        { pieces: [{ text: "Accepted as a conference paper at ICML 2026", size: 20 }] },
        { pieces: [{ text: "Learning to Map the Claims of a Research Paper", font: "timesBold", size: 18 }] },
      ],
      "Learning to Map the Claims of a Research Paper",
    ],
    [
      "a Published-as banner above a title set like the body (read from the filtered lines)",
      [
        { pieces: [{ text: "Published as a conference paper at ICLR 2026" }] },
        { pieces: [{ text: "A Study of Evidence Blocks in Claim Maps" }] },
      ],
      "A Study of Evidence Blocks in Claim Maps",
    ],
    [
      "a title set over four lines",
      [
        { pieces: [{ text: "Mapping the Evidence of Science, the Claims of", font: "timesBold", size: 18 }] },
        { pieces: [{ text: "Its Papers and the Sources Behind Them, a", font: "timesBold", size: 18 }] },
        { pieces: [{ text: "Reading Kept Whole Across the Whole Layout", font: "timesBold", size: 18 }] },
        { pieces: [{ text: "Block and Its Writers and Research Communities", font: "timesBold", size: 18 }] },
      ],
      "Mapping the Evidence of Science, the Claims of Its Papers and the Sources Behind Them, a Reading Kept Whole Across the Whole Layout Block and Its Writers and Research Communities",
    ],
    [
      "a same-size byline set in another font",
      [
        { pieces: [{ text: "A Study of Research Evidence", font: "timesBold", size: 16 }] },
        { pieces: [{ text: "Jane Smith and Sam Lee", size: 16 }] },
      ],
      "A Study of Research Evidence",
    ],
    [
      "a title that begins with “Copyright”",
      [
        { pieces: [{ text: "Copyright and the Cost of Scientific Discovery", font: "timesBold", size: 18 }] },
        { pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Copyright and the Cost of Scientific Discovery",
    ],
  ])("a review case passes: %s", async (_label, titleLines, expected) => {
    const result = await extract(typesetPdf([...(titleLines as TypesetLineSpec[]), ...body]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe(expected);
  });

  /** Ten 10pt body lines with explicit baselines, so a title's layout can place them. */
  const placedBody = (fromY: number): TypesetLineSpec[] =>
    Array.from({ length: 10 }, (_, i) => ({
      y: fromY - i * 16,
      pieces: [{ text: `We study claim ${i}: grounding a statement in a verbatim quotation from its source reduces error.` }],
    }));
  const placed = (titleLines: TypesetLineSpec[], fromY: number): TypesetLineSpec[] => [...titleLines, ...placedBody(fromY)];

  /** The second review's cases for this commit, as generated papers read by `extractPdf`. */
  it.each([
    [
      "an ordinary title beginning with “Accepted”",
      [
        { pieces: [{ text: "Accepted Wisdom and the Limits of Evidence", font: "bold", size: 18 }] },
        { pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Accepted Wisdom and the Limits of Evidence",
    ],
    [
      "an ordinary title beginning with “Published” (read from the filtered lines)",
      [
        { pieces: [{ text: "Published Research and the Replication Crisis" }] },
        { pieces: [{ text: "Jane Smith and Sam Lee" }] },
      ],
      "Published Research and the Replication Crisis",
    ],
    [
      "an oversized permission notice above the title",
      [
        { pieces: [{ text: "Provided proper attribution is provided,", size: 20 }] },
        { pieces: [{ text: "Google hereby grants permission to reproduce this paper.", size: 20 }] },
        { pieces: [{ text: "A Study of Research Evidence", font: "bold", size: 18 }] },
      ],
      "A Study of Research Evidence",
    ],
    [
      "a subtitle in another weight on the title’s leading",
      [
        { y: 740, pieces: [{ text: "Measuring Evidence in Science", font: "bold", size: 18 }] },
        { y: 720, pieces: [{ text: "A Study of Replication Across Disciplines", size: 18 }] },
      ],
      "Measuring Evidence in Science A Study of Replication Across Disciplines",
    ],
    [
      "a body-sized bold title over two lines",
      [
        { y: 740, pieces: [{ text: "Measuring Evidence in Science, a Study", font: "bold" }] },
        { y: 724, pieces: [{ text: "of Replication Across Disciplines", font: "bold" }] },
      ],
      "Measuring Evidence in Science, a Study of Replication Across Disciplines",
    ],
    [
      "a same-font byline below a larger gap",
      [
        { y: 740, pieces: [{ text: "Measuring Evidence in Science and", font: "bold", size: 16 }] },
        { y: 720, pieces: [{ text: "Replication Across Disciplines", font: "bold", size: 16 }] },
        { y: 670, pieces: [{ text: "Jane Smith and Sam Lee", font: "bold", size: 16 }] },
      ],
      "Measuring Evidence in Science and Replication Across Disciplines",
      654,
    ],
  ])("a second review case passes: %s", async (_label, titleLines, expected, fromY = 700) => {
    const result = await extract(typesetPdf(placed(titleLines as TypesetLineSpec[], fromY)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe(expected);
  });

  /** The nine SDM cases for this commit that reuse the round-three layout, at the SDM's baselines. */
  it.each([
    [
      "a wrapped permission block over an 18pt title",
      [
        { y: 750, pieces: [{ text: "Provided proper attribution is provided, Google hereby grants permission", size: 20 }] },
        { y: 728, pieces: [{ text: "to reproduce this paper for personal or classroom use.", size: 20 }] },
        { y: 706, pieces: [{ text: "Use is limited to scholarly works.", size: 20 }] },
        { y: 670, pieces: [{ text: "A Study of Research Evidence", font: "bold", size: 18 }] },
      ],
      "A Study of Research Evidence",
    ],
    [
      "a wrapped conference header over an 18pt title",
      [
        { y: 750, pieces: [{ text: "Published as a conference paper at", size: 20 }] },
        { y: 728, pieces: [{ text: "the International Conference on Learning", size: 20 }] },
        { y: 670, pieces: [{ text: "A Study of Research Evidence", font: "bold", size: 18 }] },
      ],
      "A Study of Research Evidence",
    ],
    [
      "an ordinary title beginning with “Published in”",
      [
        { y: 740, pieces: [{ text: "Published in Translation: The Editing of Scientific Literature", font: "bold", size: 16 }] },
        { y: 715, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Published in Translation: The Editing of Scientific Literature",
    ],
    [
      "an ordinary title beginning with “Published Research in” a year",
      [
        { y: 740, pieces: [{ text: "Published Research in 2024: A Study of Citation Bias", font: "bold", size: 16 }] },
        { y: 715, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Published Research in 2024: A Study of Citation Bias",
    ],
    [
      "an ordinary title beginning with “Published Research in” a year, naming a journal after the colon",
      [
        { y: 740, pieces: [{ text: "Published Research in 2024: A Study of Journal Retractions", font: "bold", size: 16 }] },
        { y: 715, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Published Research in 2024: A Study of Journal Retractions",
    ],
    [
      "an ordinary title that begins with “Permission to”",
      [
        { y: 740, pieces: [{ text: "Permission to Use Public Data: A Study of Research Ethics", font: "bold", size: 16 }] },
        { y: 715, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Permission to Use Public Data: A Study of Research Ethics",
    ],
    [
      "a subtitle set smaller in the title's font, above a byline",
      [
        { y: 748, pieces: [{ text: "Measuring Evidence in Science", font: "bold", size: 18 }] },
        { y: 727, pieces: [{ text: "A Study of Replication Across Fields", font: "bold", size: 14 }] },
        { y: 696, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Measuring Evidence in Science A Study of Replication Across Fields",
    ],
    [
      "a centred two-line title set like the body, above a byline",
      [
        { x: 210, y: 748, pieces: [{ text: "A Study of Evidence in Claim Maps" }] },
        { x: 225, y: 734, pieces: [{ text: "Checked Line by Line in Detail" }] },
        { x: 210, y: 696, pieces: [{ text: "Jane Smith and Sam Lee" }] },
      ],
      "A Study of Evidence in Claim Maps Checked Line by Line in Detail",
    ],
    [
      "a two-line title whose byline is set in its own font at its own size",
      [
        { y: 748, pieces: [{ text: "Mapping Claim Sources with Care", font: "bold", size: 16 }] },
        { y: 730, pieces: [{ text: "in a Large Archive of Papers", font: "bold", size: 16 }] },
        { y: 704, pieces: [{ text: "Jane Smith and Sam Lee", font: "bold", size: 16 }] },
      ],
      "Mapping Claim Sources with Care in a Large Archive of Papers",
    ],
    [
      "a wrapped permission block set like the body, above a centred title",
      [
        { y: 750, pieces: [{ text: "Provided proper attribution is provided," }] },
        { y: 738, pieces: [{ text: "Google hereby grants permission to reproduce" }] },
        { y: 726, pieces: [{ text: "this paper. Use is limited to scholarly works." }] },
        { x: 210, y: 690, pieces: [{ text: "A Study of Evidence in Claim Maps" }] },
      ],
      "A Study of Evidence in Claim Maps",
    ],
    [
      "a wrapped permission block set like the body, above a body-aligned title",
      [
        { y: 750, pieces: [{ text: "Provided proper attribution is provided," }] },
        { y: 738, pieces: [{ text: "Google hereby grants permission to reproduce" }] },
        { y: 726, pieces: [{ text: "this paper. Use is limited to scholarly works." }] },
        { y: 690, pieces: [{ text: "A Study of Evidence in Claim Maps" }] },
      ],
      "A Study of Evidence in Claim Maps",
    ],
    [
      "a wrapped conference header set like the body, above a centred title",
      [
        { y: 750, pieces: [{ text: "Published as a conference paper at" }] },
        { y: 738, pieces: [{ text: "the International Conference on Learning" }] },
        { x: 210, y: 700, pieces: [{ text: "A Study of Evidence in Claim Maps" }] },
      ],
      "A Study of Evidence in Claim Maps",
    ],
    [
      "an astronomy page: two notice lines above a centred two-line title",
      [
        { y: 739, pieces: [{ text: "Draft version October 15, 2018", size: 8 }] },
        { y: 731, pieces: [{ text: "Preprint typeset using LATEX style emulateapj v. 5/2/11", size: 7 }] },
        { x: 210, y: 684, pieces: [{ text: "Measuring Evidence in Science, a Full" }] },
        { x: 225, y: 673, pieces: [{ text: "Reading of Its Claim Maps" }] },
        { x: 210, y: 657, pieces: [{ text: "Jane Smith and Sam Lee", size: 9 }] },
      ],
      "Measuring Evidence in Science, a Full Reading of Its Claim Maps",
    ],
    [
      "a footnote mark on its own baseline between two title lines",
      [
        { y: 740, pieces: [{ text: "Mapping the Claims of a Paper and", font: "timesBold", size: 14.3 }] },
        { y: 727, pieces: [{ text: "*", size: 10 }] },
        { y: 722, pieces: [{ text: "Its Sources, Checked Line by Line", font: "timesBold", size: 14.3 }] },
        { y: 692, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Mapping the Claims of a Paper and Its Sources, Checked Line by Line",
    ],
    [
      "an author line far below a title set in the body's own font",
      [
        { y: 740, pieces: [{ text: "A Deep Study of the Claim", size: 24 }] },
        { y: 712, pieces: [{ text: "Maps of Science, Read Across", size: 24 }] },
        { y: 684, pieces: [{ text: "Jane Smith and Sam Lee", size: 11 }] },
      ],
      "A Deep Study of the Claim Maps of Science, Read Across",
    ],
    [
      "a journal header with a volume number, above a bold title",
      [
        { y: 740, pieces: [{ text: "Publications of the nLab, Volume 2, no.1 (2012), pp. 1-13" }] },
        { y: 690, pieces: [{ text: "Mapping Evidence with Confidence", font: "bold" }] },
      ],
      "Mapping Evidence with Confidence",
    ],
  ])("an SDM case passes: %s", async (_label, titleLines, expected) => {
    const result = await extract(typesetPdf(placed(titleLines as TypesetLineSpec[], 640)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe(expected);
  });

  /** The four SDM titles whose notices only match a first word or a part of one, at ordinary size. */
  it.each([
    [
      "Submitted Manuscripts and the Speed of Review",
      "an ordinary title beginning with “Submitted”",
      "Submitted Manuscripts and the Speed of Review",
    ],
    [
      "Under Review: How Referees Read a Paper",
      "an ordinary title beginning with “Under Review:”",
      "Under Review: How Referees Read a Paper",
    ],
    [
      "Proceedings Papers and Their Later Citations",
      "an ordinary title beginning with “Proceedings”",
      "Proceedings Papers and Their Later Citations",
    ],
    [
      "Preprint Servers and the Speed of Science",
      "an ordinary title beginning with “Preprint”",
      "Preprint Servers and the Speed of Science",
    ],
  ])("%s keeps %s", async (_title, _label, expected) => {
    const result = await extract(
      typesetPdf(
        placed(
          [
            { y: 740, pieces: [{ text: expected, font: "bold", size: 16 }] },
            { y: 715, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
          ],
          640,
        ),
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe(expected);
  });

  /** Two SDM cases at plain body size, where the centred title is told from the body by place alone. */
  it.each([
    [
      "an ordinary “Published in” title set like the body",
      [
        { x: 210, y: 740, pieces: [{ text: "Published in Translation: The Editing of Scientific Literature" }] },
        { x: 210, y: 715, pieces: [{ text: "Jane Smith and Sam Lee" }] },
      ],
      "Published in Translation: The Editing of Scientific Literature",
    ],
    [
      "an ordinary “Permission to” title set like the body",
      [
        { x: 210, y: 740, pieces: [{ text: "Permission to Use Public Data: A Study of Research Ethics" }] },
        { x: 210, y: 715, pieces: [{ text: "Jane Smith and Sam Lee" }] },
      ],
      "Permission to Use Public Data: A Study of Research Ethics",
    ],
  ])("an SDM body-size case passes: %s", async (_label, titleLines, expected) => {
    const result = await extract(typesetPdf(placed(titleLines as TypesetLineSpec[], 640)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe(expected);
  });

  /** Two more SDM layouts, on their own baselines. */
  it.each([
    [
      "a byline set smaller, in the title's own font",
      [
        { y: 740, pieces: [{ text: "Measuring Evidence in Science at Scale", size: 16 }] },
        { y: 720, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
      ],
      "Measuring Evidence in Science at Scale",
    ],
    [
      "a wide centred line with one word set on its second",
      [
        { x: 135, y: 748, pieces: [{ text: "Measuring Evidence in Science, a Study of the" }] },
        { x: 280, y: 734, pieces: [{ text: "Archives" }] },
        { x: 210, y: 696, pieces: [{ text: "Jane Smith and Sam Lee" }] },
      ],
      "Measuring Evidence in Science, a Study of the Archives",
    ],
  ])("a last SDM case passes: %s", async (_label, titleLines, expected) => {
    const result = await extract(typesetPdf(placed(titleLines as TypesetLineSpec[], 640)));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe(expected);
  });

  it("a notice in the PDF's title field does not become the title", async () => {
    const result = await extract(
      typesetPdf(
        placed(
          [
            { y: 740, pieces: [{ text: "Mapping the Claims of Research Papers", font: "bold", size: 16 }] },
            { y: 716, pieces: [{ text: "Jane Smith and Sam Lee", size: 12 }] },
          ],
          640,
        ),
        { metadataTitle: "arXiv:1508.07909v5 [cs.CL] 10 Jun 2016" },
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.title).toBe("Mapping the Claims of Research Papers");
  });

  it.each([
    ["scanned (pictures, no text layer)", scannedPdf(), "scanned"],
    ["textless (blank pages)", blankPdf(2), "no-text"],
    ["broken", brokenPdf(), "damaged"],
    ["not a PDF", new TextEncoder().encode("<html>a web page saved as .pdf</html>"), "not-pdf"],
    ["empty", new Uint8Array(0), "empty-file"],
  ])("%s PDF fails with a specific reason", async (_label, bytes, code) => {
    const result = await extract(bytes as Uint8Array);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.code).toBe(code);
    expect(result.failure.message.startsWith(FAILURE_MESSAGES[code as keyof typeof FAILURE_MESSAGES])).toBe(true);
  });

  it("refuses files over the size limit without reading them", async () => {
    const huge = { byteLength: MAX_PDF_BYTES + 1 } as Uint8Array;
    expect(await extract(huge)).toEqual(failure("too-large"));
  });

  it("the page's reader refuses files over the size limit from their size, without reading them", async () => {
    const { file, reads } = oversizedFile("huge.pdf");
    expect(await createWorkerExtractor()(file)).toEqual(failure("too-large"));
    expect(reads).toEqual([]);
  });

  it("names password-protected PDFs", () => {
    expect(classifyOpenError(Object.assign(new Error("No password given"), { name: "PasswordException" }))).toEqual({ code: "password" });
    expect(classifyOpenError(Object.assign(new Error("Invalid PDF structure."), { name: "InvalidPDFException" }))).toEqual({
      code: "damaged",
      detail: "Invalid PDF structure.",
    });
  });
});

describe("background processing and progress", () => {
  it("makes the first papers usable while the rest are still waiting", async () => {
    const control = controlledExtractor();
    const collection = makeCollection(new MemoryPaperStore(), control.extract);
    await collection.open();
    await collection.addFiles([pdfFile("1.pdf"), pdfFile("2.pdf"), pdfFile("3.pdf")]);

    expect(collection.getSnapshot().progress).toEqual({ total: 3, done: 0, failed: 0, waiting: 2, processing: 1 });
    const first = await control.next();
    first.resolve(okOutcome(first.file));
    await control.next(); // the second paper is now being read

    const snapshot = collection.getSnapshot();
    expect(snapshot.progress).toEqual({ total: 3, done: 1, failed: 0, waiting: 1, processing: 1 });
    expect(snapshot.papers.map((p) => p.status)).toEqual(["done", "processing", "waiting"]);
    expect(collection.readyPapers().map((p) => p.fileName)).toEqual(["1.pdf"]);
    expect(await collection.readText(collection.readyPapers()[0].id)).toContain("Extracted text of 1.pdf");
  });

  it("notifies subscribers on every state change", async () => {
    const collection = makeCollection();
    await collection.open();
    const seen: string[] = [];
    collection.subscribe(() => seen.push(collection.getSnapshot().papers.map((p) => p.status).join(",")));
    await collection.addFiles([pdfFile("a.pdf")]);
    await collection.whenIdle();
    expect(seen).toEqual(expect.arrayContaining(["processing", "done"]));
    expect(seen.at(-1)).toBe("done");
  });

  it("keeps a failed paper with its reason; Retry reads it again", async () => {
    const control = controlledExtractor();
    const collection = makeCollection(new MemoryPaperStore(), control.extract);
    await collection.open();
    await collection.addFiles([pdfFile("scan.pdf")]);
    (await control.next()).resolve(failure("scanned"));
    await collection.whenIdle();

    let [paper] = collection.getSnapshot().papers;
    expect(paper).toMatchObject({ status: "failed", failure: { code: "scanned" }, attempts: 1, needs: null });
    expect(collection.getSnapshot().progress).toMatchObject({ total: 1, done: 0, failed: 1 });

    expect(await collection.retry(paper.id)).toEqual({ ok: true });
    const again = await control.next();
    again.resolve(okOutcome(again.file));
    await collection.whenIdle();
    [paper] = collection.getSnapshot().papers;
    expect(paper).toMatchObject({ status: "done", failure: null, attempts: 2 });
  });

  it("never drops a PDF that could not be opened: it is kept as failed and can be retried later", async () => {
    const tree: Tree = { "ok.pdf": pdfFile("ok.pdf"), "locked.pdf": new Error("NotReadableError: busy") };
    const collection = makeCollection();
    await collection.open();
    const summary = await collection.useFolder(folder("Papers", tree));
    await collection.whenIdle();
    expect(summary).toMatchObject({ found: 2, added: 2 });

    const locked = collection.getSnapshot().papers.find((p) => p.fileName === "locked.pdf")!;
    expect(locked).toMatchObject({ status: "failed", failure: { code: "unreadable" } });
    expect(locked.failure!.message).toContain("NotReadableError: busy");

    tree["locked.pdf"] = pdfFile("locked.pdf");
    expect(await collection.retry(locked.id)).toEqual({ ok: true });
    await collection.whenIdle();
    expect(collection.getSnapshot().progress).toMatchObject({ total: 2, done: 2, failed: 0 });
  });

  it("reads a scanned, a broken and a good PDF: one done, two failed with different reasons", async () => {
    const collection = makeCollection();
    await collection.open();
    await collection.addFiles([pdfFile("good.pdf"), pdfFile("scan.pdf", scannedPdf()), pdfFile("broken.pdf", brokenPdf())]);
    await collection.whenIdle();
    const byName = Object.fromEntries(collection.getSnapshot().papers.map((p) => [p.fileName, p]));
    expect(byName["good.pdf"].status).toBe("done");
    expect(byName["scan.pdf"].failure?.code).toBe("scanned");
    expect(byName["broken.pdf"].failure?.code).toBe("damaged");
  });
});

describe("remembered folder and Check for new papers", () => {
  it("adds only PDFs that appeared since the last check, without duplicates", async () => {
    const store = new MemoryPaperStore();
    const tree: Tree = { "a.pdf": pdfFile("a.pdf"), "b.pdf": pdfFile("b.pdf") };
    const collection = makeCollection(store);
    await collection.open();
    expect(await collection.useFolder(folder("Papers", tree))).toMatchObject({ found: 2, added: 2, alreadyKept: 0 });
    await collection.whenIdle();

    tree["c.pdf"] = pdfFile("c.pdf");
    tree["new"] = { "d.pdf": pdfFile("d.pdf") };
    expect(await collection.checkForNewPapers()).toMatchObject({ source: "check", found: 4, added: 2, alreadyKept: 2 });
    await collection.whenIdle();
    expect(await collection.checkForNewPapers()).toMatchObject({ found: 4, added: 0, alreadyKept: 4 });

    const papers = await store.loadPapers();
    expect(papers.map((p) => (p.origin.kind === "folder" ? p.origin.path : "")).sort()).toEqual(["a.pdf", "b.pdf", "c.pdf", "new/d.pdf"]);
    expect(papers.every((p) => p.status === "done")).toBe(true);
  });

  it("remembers the folder across a reload and resumes papers that were waiting", async () => {
    const store = new MemoryPaperStore();
    const tree: Tree = { "a.pdf": pdfFile("a.pdf"), "b.pdf": pdfFile("b.pdf") };
    const control = controlledExtractor();
    const first = makeCollection(store, control.extract);
    await first.open();
    await first.useFolder(folder("Papers", tree));
    const a = await control.next();
    a.resolve(okOutcome(a.file));
    await control.next(); // b is being read when the page closes
    first.close();

    const second = makeCollection(store);
    await second.open();
    expect(second.getSnapshot().folder).toEqual({ name: "Papers", access: "granted" });
    expect(second.getSnapshot().papers.map((p) => p.status)).toEqual(["done", "processing"]);
    await second.whenIdle();
    expect(second.getSnapshot().progress).toMatchObject({ total: 2, done: 2 });
  });

  it("waits for folder access after a reload when the browser asks again, then continues", async () => {
    const store = new MemoryPaperStore();
    let permission: PermissionState = "granted";
    const handle = Object.assign(folder("Papers", { "a.pdf": pdfFile("a.pdf") }), {
      queryPermission: async () => permission,
      requestPermission: async () => (permission = "granted"),
    });
    const control = controlledExtractor();
    const first = makeCollection(store, control.extract);
    await first.open();
    await first.useFolder(handle);
    await control.next();
    first.close();

    permission = "prompt";
    const second = makeCollection(store);
    await second.open();
    expect(second.getSnapshot().folder).toEqual({ name: "Papers", access: "prompt" });
    expect(second.getSnapshot().papers[0]).toMatchObject({ status: "waiting", needs: "folder-access" });

    expect(await second.grantFolderAccess()).toBe(true);
    await second.whenIdle();
    expect(second.getSnapshot().papers[0]).toMatchObject({ status: "done", needs: null });
  });
});

describe("multi-file fallback", () => {
  it("asks for files again after a reload, and matches them to the waiting papers instead of duplicating", async () => {
    const store = new MemoryPaperStore();
    const files = [pdfFile("a.pdf"), pdfFile("b.pdf")];
    const control = controlledExtractor();
    const first = makeCollection(store, control.extract);
    await first.open();
    await first.addFiles(files);
    const a = await control.next();
    a.resolve(okOutcome(a.file));
    await control.next();
    first.close();

    const second = makeCollection(store);
    await second.open();
    await flush();
    const waiting = second.getSnapshot().papers.find((p) => p.fileName === "b.pdf")!;
    expect(waiting).toMatchObject({ status: "waiting", needs: "file" });

    const summary = await second.addFiles(files);
    expect(summary).toMatchObject({ found: 2, added: 0, reattached: 1, alreadyKept: 1 });
    await second.whenIdle();
    expect(second.getSnapshot().papers.map((p) => [p.fileName, p.status])).toEqual([
      ["a.pdf", "done"],
      ["b.pdf", "done"],
    ]);
  });

  it("retries a failed paper from an earlier visit once its file is picked again", async () => {
    const store = new MemoryPaperStore();
    const first = makeCollection(store);
    await first.open();
    await first.addFiles([pdfFile("scan.pdf", scannedPdf())]);
    await first.whenIdle();
    first.close();

    const second = makeCollection(store);
    await second.open();
    const [failed] = second.getSnapshot().papers;
    expect(failed).toMatchObject({ status: "failed", needs: "file" });
    expect(await second.retry(failed.id)).toEqual({ ok: false, reason: "Pick this PDF again to retry it." });

    // The user ran OCR on it: same name, new contents.
    const fixed = pdfFile("scan.pdf", textPdf("Scanned Then Recognised"), 1_800_000_000_000);
    expect(await second.retry(failed.id, fixed)).toEqual({ ok: true });
    await second.whenIdle();
    expect(second.getSnapshot().papers[0]).toMatchObject({ status: "done", fingerprint: await contentFingerprint(fixed), attempts: 2 });
  });

  it("refuses a retry file that is already another paper in the collection", async () => {
    const collection = makeCollection();
    await collection.open();
    const good = pdfFile("good.pdf");
    await collection.addFiles([good, pdfFile("broken.pdf", brokenPdf())]);
    await collection.whenIdle();
    const broken = collection.getSnapshot().papers.find((p) => p.fileName === "broken.pdf")!;
    const result = await collection.retry(broken.id, good);
    expect(result).toEqual({ ok: false, reason: "That file is already in your collection as “good”." });
  });
});

describe("retry after fixing the file, in the same visit", () => {
  it("folder: Retry reads the file as it is in the folder now, not the copy read before", async () => {
    const tree: Tree = { "scan.pdf": pdfFile("scan.pdf", scannedPdf()) };
    const collection = makeCollection();
    await collection.open();
    await collection.useFolder(folder("Papers", tree));
    await collection.whenIdle();
    const [failed] = collection.getSnapshot().papers;
    expect(failed).toMatchObject({ status: "failed", failure: { code: "scanned" }, needs: null, readsFromFolder: true });

    // The user replaces the scan with a recognised copy in the folder and retries without reloading.
    const fixed = pdfFile("scan.pdf", textPdf("Scan After Recognition"), 1_800_000_000_000);
    tree["scan.pdf"] = fixed;
    expect(await collection.retry(failed.id)).toEqual({ ok: true });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers[0]).toMatchObject({
      status: "done",
      title: "Scan After Recognition",
      fingerprint: await contentFingerprint(fixed),
      size: fixed.size,
      attempts: 2,
    });
  });

  it("folder: a picked copy is refused for a paper read from the folder", async () => {
    const collection = makeCollection();
    await collection.open();
    await collection.useFolder(folder("Papers", { "scan.pdf": pdfFile("scan.pdf", scannedPdf()) }));
    await collection.whenIdle();
    const [failed] = collection.getSnapshot().papers;
    expect(await collection.retry(failed.id, pdfFile("scan.pdf", textPdf("Fixed")))).toEqual({
      ok: false,
      reason: "This paper is read from the folder “Papers”. Fix the file there, then retry.",
    });
  });

  it("multi-file: a corrected copy picked for a failed paper is read instead of the file picked before", async () => {
    const collection = makeCollection();
    await collection.open();
    await collection.addFiles([pdfFile("scan.pdf", scannedPdf())]);
    await collection.whenIdle();
    const [failed] = collection.getSnapshot().papers;
    expect(failed).toMatchObject({ status: "failed", needs: null, readsFromFolder: false });

    const fixed = pdfFile("scan.pdf", textPdf("Scan After Recognition"));
    expect(await collection.retry(failed.id, fixed)).toEqual({ ok: true });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers).toHaveLength(1);
    expect(collection.getSnapshot().papers[0]).toMatchObject({
      status: "done",
      title: "Scan After Recognition",
      fingerprint: await contentFingerprint(fixed),
      attempts: 2,
    });
  });
});

/** A store whose combined record-and-text write waits until the test settles it. */
function heldSaveStore() {
  const store = new MemoryPaperStore();
  const original = store.savePaperWithText.bind(store);
  const held: { release: () => Promise<void>; reject: (error: Error) => void }[] = [];
  let arrived: (() => void) | null = null;
  store.savePaperWithText = (paper, text) =>
    new Promise<void>((resolve, reject) => {
      held.push({
        release: async () => {
          await original(paper, text);
          resolve();
        },
        reject,
      });
      arrived?.();
    });
  return {
    store: store as PaperStore,
    async nextSave() {
      while (held.length === 0) await new Promise<void>((r) => (arrived = r));
      return held.shift()!;
    },
  };
}

describe("a paper is ready only once its text is saved", () => {
  it("stays in processing while the save is pending, and is ready with its text after it succeeds", async () => {
    const { store, nextSave } = heldSaveStore();
    const collection = makeCollection(store as MemoryPaperStore);
    await collection.open();
    await collection.addFiles([pdfFile("a.pdf"), pdfFile("b.pdf")]);

    const save = await nextSave();
    const [a] = collection.getSnapshot().papers;
    expect(a).toMatchObject({ status: "processing", title: null, textLength: null });
    expect(collection.getSnapshot().progress).toMatchObject({ done: 0, processing: 1, waiting: 1 });
    expect(collection.readyPapers()).toEqual([]);
    expect(await collection.readText(a.id)).toBeNull();

    // Another change while the save is pending still reports nothing ready.
    await collection.addFiles([pdfFile("c.pdf")]);
    expect(collection.getSnapshot().progress).toMatchObject({ total: 3, done: 0, processing: 1 });

    await save.release();
    await nextSave(); // b's save: a is done by now
    expect(collection.getSnapshot().papers[0]).toMatchObject({ status: "done", title: expect.any(String) });
    expect(collection.readyPapers().map((p) => p.fileName)).toEqual(["a.pdf"]);
    expect(await collection.readText(a.id)).toContain("grounding each statement");
  });

  it("is failed, never ready, when the save is refused", async () => {
    const { store, nextSave } = heldSaveStore();
    const collection = makeCollection(store as MemoryPaperStore);
    await collection.open();
    const statuses: string[] = [];
    collection.subscribe(() => statuses.push(collection.getSnapshot().papers[0]?.status ?? ""));
    await collection.addFiles([pdfFile("a.pdf")]);

    (await nextSave()).reject(new Error("QuotaExceededError"));
    await collection.whenIdle();
    expect(statuses).not.toContain("done");
    const [paper] = collection.getSnapshot().papers;
    expect(paper).toMatchObject({ status: "failed", failure: { code: "not-saved" }, title: null });
    expect(collection.readyPapers()).toEqual([]);
    expect(await collection.readText(paper.id)).toBeNull();
  });
});

describe("storage problems", () => {
  it("shows a failed save as a paper failure and a page problem instead of throwing", async () => {
    const store = new MemoryPaperStore();
    store.savePaperWithText = async () => {
      throw new Error("QuotaExceededError");
    };
    const collection = makeCollection(store);
    await collection.open();
    await collection.addFiles([pdfFile("a.pdf")]);
    await collection.whenIdle();
    const snapshot = collection.getSnapshot();
    expect(snapshot.papers[0]).toMatchObject({ status: "failed", failure: { code: "not-saved" } });
    expect(snapshot.problem).toContain("QuotaExceededError");
  });
});

describe("no two papers with the same contents", () => {
  it("folder check: a PDF given to a failed paper by Retry while the check was identifying it is not added again", async () => {
    const ids = holdableIdentify();
    const collection = makeCollection(new MemoryPaperStore(), realExtract, ids.identify);
    await collection.open();
    await collection.addFiles([pdfFile("broken.pdf", brokenPdf())]);
    await collection.whenIdle();
    const [failed] = collection.getSnapshot().papers;
    expect(failed).toMatchObject({ status: "failed", failure: { code: "damaged" } });

    const tree: Tree = {};
    await collection.useFolder(folder("Papers", tree));
    const discovered = pdfFile("paper.pdf");
    tree["paper.pdf"] = discovered;

    const held = ids.holdNext();
    const check = collection.checkForNewPapers();
    await held.arrived; // the check is identifying paper.pdf
    expect(await collection.retry(failed.id, discovered)).toEqual({ ok: true });
    held.release();

    expect(await check).toMatchObject({ found: 1, added: 0, alreadyKept: 1 });
    await collection.whenIdle();
    const papers = collection.getSnapshot().papers;
    expect(papers.map((p) => [p.id, p.status])).toEqual([[failed.id, "done"]]);
    expectNoDuplicateContents(papers);
    expect(collection.readyPapers()).toHaveLength(1);
  });

  it("multi-file: a PDF given to a failed paper by Retry while the pick was identifying it is not added again", async () => {
    const ids = holdableIdentify();
    const store = new MemoryPaperStore();
    const collection = makeCollection(store, realExtract, ids.identify);
    await collection.open();
    await collection.addFiles([pdfFile("broken.pdf", brokenPdf())]);
    await collection.whenIdle();
    const [failed] = collection.getSnapshot().papers;

    const picked = pdfFile("paper.pdf");
    const held = ids.holdNext();
    const pick = collection.addFiles([picked]);
    await held.arrived;
    expect(await collection.retry(failed.id, picked)).toEqual({ ok: true });
    held.release();

    expect(await pick).toMatchObject({ found: 1, added: 0, alreadyKept: 1 });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.map((p) => p.status)).toEqual(["done"]);
    expectNoDuplicateContents(await store.loadPapers());
  });

  it("two picks of the same PDF at once add it once", async () => {
    const ids = holdableIdentify();
    const collection = makeCollection(new MemoryPaperStore(), realExtract, ids.identify);
    await collection.open();
    const held = ids.holdNext();
    const first = collection.addFiles([pdfFile("a.pdf")]);
    await held.arrived;
    const second = await collection.addFiles([pdfFile("a.pdf", undefined, 1_900_000_000_000)]);
    held.release();
    expect(second).toMatchObject({ added: 1 });
    expect(await first).toMatchObject({ added: 0, alreadyKept: 1 });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers).toHaveLength(1);
  });

  it("folder: Retry of a paper whose file was replaced by a copy of another kept paper fails as a duplicate and stays retryable", async () => {
    const store = new MemoryPaperStore();
    const original = pdfFile("a.pdf");
    const tree: Tree = { "a.pdf": original, "b.pdf": pdfFile("b.pdf", scannedPdf()) };
    const collection = makeCollection(store);
    await collection.open();
    await collection.useFolder(folder("Papers", tree));
    await collection.whenIdle();
    const b = collection.getSnapshot().papers.find((p) => p.fileName === "b.pdf")!;
    expect(b).toMatchObject({ status: "failed", failure: { code: "scanned" } });

    // The user replaces b.pdf with a byte-for-byte copy of a.pdf and retries.
    tree["b.pdf"] = pdfFile("b.pdf", new Uint8Array(await original.arrayBuffer()), 1_800_000_000_000);
    expect(await collection.retry(b.id)).toEqual({ ok: true });
    await collection.whenIdle();
    let papers = collection.getSnapshot().papers;
    const afterCopy = papers.find((p) => p.id === b.id)!;
    expect(afterCopy).toMatchObject({ status: "failed", failure: { code: "duplicate" }, fingerprint: b.fingerprint, needs: null });
    expect(afterCopy.failure!.message).toContain("(same contents as “a.pdf”)");
    expect(collection.readyPapers().map((p) => p.fileName)).toEqual(["a.pdf"]);
    expectNoDuplicateContents(await store.loadPapers());

    // Then puts the right paper there and retries again.
    const right = pdfFile("b.pdf", textPdf("The Right Paper B"), 1_900_000_000_000);
    tree["b.pdf"] = right;
    expect(await collection.retry(b.id)).toEqual({ ok: true });
    await collection.whenIdle();
    papers = collection.getSnapshot().papers;
    expect(papers.find((p) => p.id === b.id)).toMatchObject({ status: "done", fingerprint: await contentFingerprint(right) });
    expectNoDuplicateContents(papers);
  });

  it("folder: Retry re-identifies the file from its contents even when its size and modification time are unchanged", async () => {
    const store = new MemoryPaperStore();
    const original = pdfFile("a.pdf");
    const bytes = new Uint8Array(await original.arrayBuffer());
    // b.pdf fails, and has exactly the size and modification time of a.pdf.
    const tree: Tree = { "a.pdf": original, "b.pdf": pdfFile("b.pdf", new Uint8Array(bytes.length).fill(0x20)) };
    const collection = makeCollection(store);
    await collection.open();
    await collection.useFolder(folder("Papers", tree));
    await collection.whenIdle();
    const b = collection.getSnapshot().papers.find((p) => p.fileName === "b.pdf")!;
    expect(b.status).toBe("failed");
    expect([b.size, b.lastModified]).toEqual([original.size, original.lastModified]);

    // The user replaces b.pdf with a copy of a.pdf that keeps the same size and modification time, and retries.
    tree["b.pdf"] = pdfFile("b.pdf", bytes.slice());
    expect(await collection.retry(b.id)).toEqual({ ok: true });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.find((p) => p.id === b.id)).toMatchObject({
      status: "failed",
      failure: { code: "duplicate" },
    });
    expect(collection.readyPapers().map((p) => p.fileName)).toEqual(["a.pdf"]);
    expectNoDuplicateContents(await store.loadPapers());
  });

  it("folder: a failed, unreadable PDF that comes back as a copy of a kept paper is not read twice", async () => {
    const original = pdfFile("a.pdf");
    const tree: Tree = { "a.pdf": original, "locked.pdf": new Error("NotReadableError: busy") };
    const collection = makeCollection();
    await collection.open();
    await collection.useFolder(folder("Papers", tree));
    await collection.whenIdle();
    const locked = collection.getSnapshot().papers.find((p) => p.fileName === "locked.pdf")!;
    tree["locked.pdf"] = pdfFile("locked.pdf", new Uint8Array(await original.arrayBuffer()));
    await collection.retry(locked.id);
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.find((p) => p.id === locked.id)).toMatchObject({ status: "failed", failure: { code: "duplicate" } });
    expect(collection.readyPapers()).toHaveLength(1);
  });
});

describe("files over the size limit", () => {
  it("multi-file: kept as failed (too large) without reading it; the other papers continue", async () => {
    const { file, reads } = oversizedFile("huge.pdf");
    const store = new MemoryPaperStore();
    const collection = makeCollection(store);
    await collection.open();
    expect(await collection.addFiles([file, pdfFile("a.pdf"), pdfFile("b.pdf")])).toMatchObject({ found: 3, added: 3 });
    await collection.whenIdle();

    const byName = Object.fromEntries(collection.getSnapshot().papers.map((p) => [p.fileName, p]));
    expect(byName["huge.pdf"]).toMatchObject({ status: "failed", failure: { code: "too-large" } });
    expect(byName["a.pdf"].status).toBe("done");
    expect(byName["b.pdf"].status).toBe("done");
    expect(reads).toEqual([]);

    // Retry does not read it either, and the same file picked again is not added twice.
    expect(await collection.retry(byName["huge.pdf"].id)).toEqual({ ok: true });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.find((p) => p.fileName === "huge.pdf")).toMatchObject({ failure: { code: "too-large" } });
    expect(await collection.addFiles([file])).toMatchObject({ added: 0, alreadyKept: 1 });
    expect(reads).toEqual([]);
    expect((await store.loadPapers()).find((p) => p.fileName === "huge.pdf")).toMatchObject({ failure: { code: "too-large" } });
  });

  it("multi-file: a corrected copy over the size limit is refused without reading it; a smaller one is read", async () => {
    const collection = makeCollection();
    await collection.open();
    await collection.addFiles([pdfFile("scan.pdf", scannedPdf())]);
    await collection.whenIdle();
    const [failed] = collection.getSnapshot().papers;

    const { file, reads } = oversizedFile("scan.pdf");
    const result = await collection.retry(failed.id, file);
    expect(result).toEqual({ ok: false, reason: `That file was not used: ${FAILURE_MESSAGES["too-large"]}` });
    expect(reads).toEqual([]);
    expect(collection.getSnapshot().papers[0]).toMatchObject({ status: "failed", failure: { code: "scanned" }, needs: null });

    expect(await collection.retry(failed.id, pdfFile("scan.pdf", textPdf("Smaller Copy")))).toEqual({ ok: true });
    await collection.whenIdle();
    expect(collection.getSnapshot().papers[0]).toMatchObject({ status: "done", title: "Smaller Copy" });
  });

  it("folder: kept as failed (too large) without reading it; Retry reads a smaller replacement", async () => {
    const { file, reads } = oversizedFile("huge.pdf");
    const tree: Tree = { "a.pdf": pdfFile("a.pdf"), "huge.pdf": file, "z.pdf": pdfFile("z.pdf") };
    const collection = makeCollection();
    await collection.open();
    await collection.useFolder(folder("Papers", tree));
    await collection.whenIdle();

    let huge = collection.getSnapshot().papers.find((p) => p.fileName === "huge.pdf")!;
    expect(huge).toMatchObject({ status: "failed", failure: { code: "too-large" }, readsFromFolder: true });
    expect(collection.getSnapshot().progress).toMatchObject({ total: 3, done: 2, failed: 1 });
    expect(reads).toEqual([]);

    // Retry while it is still too large does not read it.
    await collection.retry(huge.id);
    await collection.whenIdle();
    expect(collection.getSnapshot().papers.find((p) => p.id === huge.id)).toMatchObject({ failure: { code: "too-large" } });
    expect(await collection.checkForNewPapers()).toMatchObject({ added: 0, alreadyKept: 3 });
    expect(reads).toEqual([]);

    tree["huge.pdf"] = pdfFile("huge.pdf", textPdf("Compressed Copy"), 1_800_000_000_000);
    expect(await collection.retry(huge.id)).toEqual({ ok: true });
    await collection.whenIdle();
    huge = collection.getSnapshot().papers.find((p) => p.id === huge.id)!;
    expect(huge).toMatchObject({ status: "done", title: "Compressed Copy", fingerprint: expect.stringMatching(/^sha256:/) });
  });
});
