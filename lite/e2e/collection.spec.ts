import { expect, test, type Page, type Request } from "@playwright/test";
import { STATE_KEY } from "../lib/local-state";
import { blankPdf, brokenPdf, scannedPdf, textPdf } from "../test-support/pdfs";

// Browser tests for picking and processing a private PDF collection (Linear LRR-3).
//
// Folder path: the test cannot click through the browser's own folder dialog, so it replaces
// window.showDirectoryPicker with one that returns a real FileSystemDirectoryHandle from the
// origin-private file system, filled with the test's PDFs. Lite then reads, remembers and
// re-checks that folder through the same API calls it uses for a folder on the user's disk.
//
// Multi-file path: window.showDirectoryPicker is removed, as in browsers without folder access.

type Watch = { requests: Request[]; pageErrors: Error[] };

function watch(page: Page): Watch {
  const w: Watch = { requests: [], pageErrors: [] };
  page.on("request", (r) => w.requests.push(r));
  page.on("pageerror", (e) => w.pageErrors.push(e));
  return w;
}

/** Processing papers makes no network call: only same-origin GETs for the page and its static files (including the PDF-reader worker). */
function expectNoPaperTraffic(w: Watch, baseURL: string) {
  const origin = new URL(baseURL).origin;
  // The site may be served below a base path (GitHub Pages: /<repository>).
  const basePath = new URL(baseURL).pathname.replace(/\/$/, "");
  const offenders = w.requests
    .map((r) => ({ method: r.method(), url: new URL(r.url()), type: r.resourceType() }))
    .filter(
      ({ method, url, type }) =>
        url.origin !== origin ||
        method !== "GET" ||
        !(
          url.pathname === `${basePath}/` ||
          url.pathname === `${basePath}/favicon.ico` ||
          url.pathname.startsWith(`${basePath}/_next/static/`)
        ) ||
        ["fetch", "xhr", "websocket", "eventsource", "ping"].includes(type),
    )
    .map(({ method, url, type }) => `${method} ${url.href} (${type})`);
  expect(offenders, "network calls beyond loading the page and its scripts").toEqual([]);
}

const pdf = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });

async function removeFolderPicker(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showDirectoryPicker", { value: undefined, configurable: true, writable: true });
  });
}

const FOLDER = "My Papers";

/** Makes the folder button open a real directory handle (origin-private file system) named FOLDER. */
async function useTestFolderPicker(page: Page) {
  await page.addInitScript((folderName) => {
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      writable: true,
      value: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folderName, { create: true }),
    });
  }, FOLDER);
}

async function writeToTestFolder(page: Page, files: { path: string; bytes: Uint8Array }[]) {
  for (const file of files) {
    await page.evaluate(
      async ({ folderName, path, base64 }) => {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folderName, { create: true });
        const parts = path.split("/");
        let dir = root;
        for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
        const writable = await (await dir.getFileHandle(parts[parts.length - 1], { create: true })).createWritable();
        await writable.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
        await writable.close();
      },
      { folderName: FOLDER, path: file.path, base64: Buffer.from(file.bytes).toString("base64") },
    );
  }
}

/** Everything Lite stored in IndexedDB, plus any binary values found anywhere in it. */
async function readCollectionDatabase(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("claimatlas-lite");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const all = (store: string) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = db.transaction(store, "readonly").objectStore(store).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const [papers, texts, folders] = [await all("papers"), await all("paperText"), await all("folders")];
    db.close();

    const binaryPaths: string[] = [];
    const scan = (value: unknown, path: string) => {
      if (value instanceof Blob || value instanceof ArrayBuffer || ArrayBuffer.isView(value)) binaryPaths.push(path);
      else if (Array.isArray(value)) value.forEach((v, i) => scan(v, `${path}[${i}]`));
      else if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
        for (const [k, v] of Object.entries(value)) scan(v, `${path}.${k}`);
      }
    };
    scan(papers, "papers");
    scan(texts, "paperText");
    // A folder row holds the browser's directory handle (a permission token, not file contents).
    scan(
      (folders as { handle?: unknown }[]).map(({ handle, ...rest }) => ({ ...rest, handleIsDirectory: (handle as FileSystemHandle)?.kind })),
      "folders",
    );

    return {
      stores: Array.from(db.objectStoreNames).sort(),
      papers: papers as { fileName: string; status: string; claims: unknown[]; quotes: unknown[]; [k: string]: unknown }[],
      texts: (texts as { id: string; text: unknown }[]).map((t) => ({ id: t.id, type: typeof t.text, text: String(t.text) })),
      folders: (folders as { name: string; handle?: FileSystemHandle }[]).map((f) => ({ name: f.name, kind: f.handle?.kind })),
      binaryPaths,
    };
  });
}

function paper(page: Page, fileName: string) {
  return page.locator(`[data-testid="paper"][data-file="${fileName}"]`);
}

test.beforeEach(async ({ context }) => {
  await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort("blockedbyclient"));
});

test("multi-file fallback: reads papers, shows reasons for bad PDFs, keeps only text, and asks again for files after a reload", async ({
  page,
  baseURL,
}) => {
  await removeFolderPicker(page);
  const w = watch(page);
  await page.goto(".");

  await expect(page.getByRole("button", { name: "Pick a folder of PDFs" })).toHaveCount(0);
  await expect(page.getByTestId("folder-fallback-note")).toContainText("cannot open or remember a folder");

  const goodTitles = ["Evidence Maps for Literature Reviews", "Verbatim Quotes as a Check", "Claims Across Thirty Papers"];
  await page.getByTestId("pick-files-input").setInputFiles([
    ...goodTitles.map((t, i) => pdf(`good-${i + 1}.pdf`, textPdf(t, { pages: 2 }))),
    pdf("scan.pdf", scannedPdf()),
    pdf("broken.pdf", brokenPdf()),
    pdf("blank.pdf", blankPdf()),
  ]);

  await expect(page.getByTestId("progress-count")).toHaveText("3 of 6 papers ready");
  await expect(page.getByTestId("collection-progress")).toContainText("3 failed");
  await expect(page.getByTestId("collection-notice")).toHaveText("Found 6 PDFs in your selection: 6 new.");

  for (const [i, title] of goodTitles.entries()) {
    const row = paper(page, `good-${i + 1}.pdf`);
    await expect(row).toHaveAttribute("data-status", "done");
    await expect(row.getByTestId("paper-status")).toHaveText("Ready");
    await expect(row).toContainText(title);
  }
  const reasons = { "scan.pdf": "scanned", "broken.pdf": "damaged", "blank.pdf": "no-text" };
  for (const [file, code] of Object.entries(reasons)) {
    const row = paper(page, file);
    await expect(row.getByTestId("paper-status")).toHaveText("Failed");
    await expect(row.getByTestId("paper-failure")).toHaveAttribute("data-code", code);
    await expect(row.getByRole("button", { name: "Retry" })).toBeVisible();
  }
  await expect(paper(page, "scan.pdf").getByTestId("paper-failure")).toContainText("looks like a scanned document");

  // The text of a ready paper can be used right away.
  await paper(page, "good-1.pdf").getByText("Show the extracted text").click();
  await expect(paper(page, "good-1.pdf").getByTestId("paper-text-preview")).toContainText("grounding each statement in a verbatim");

  // Retained data: records and extracted text only. No PDF bytes anywhere Lite can write.
  const db = await readCollectionDatabase(page);
  expect(db.stores).toEqual(["folders", "paperText", "papers"]);
  expect(db.binaryPaths).toEqual([]);
  expect(db.papers).toHaveLength(6);
  expect(db.texts).toHaveLength(3);
  expect(db.texts.every((t) => t.type === "string" && !t.text.includes("%PDF"))).toBe(true);
  expect(db.papers.every((p) => Array.isArray(p.claims) && Array.isArray(p.quotes))).toBe(true);
  const elsewhere = await page.evaluate(async () => {
    const opfs: string[] = [];
    for await (const key of (await navigator.storage.getDirectory() as unknown as { keys(): AsyncIterable<string> }).keys()) opfs.push(key);
    return { caches: await caches.keys(), opfs, localStorage: Object.keys(localStorage) };
  });
  expect(elsewhere).toEqual({ caches: [], opfs: [], localStorage: [STATE_KEY] });

  // After a reload the papers are still there. This browser cannot keep the picked files,
  // so a failed paper asks for its file again before it can be retried.
  await page.reload();
  await expect(page.getByTestId("progress-count")).toHaveText("3 of 6 papers ready");
  const scanRow = paper(page, "scan.pdf");
  await expect(scanRow.getByRole("button", { name: "Pick this PDF again to retry" })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await scanRow.getByRole("button", { name: "Pick this PDF again to retry" }).click();
  // The user ran text recognition on the scan and picks the fixed file.
  await (await chooser).setFiles(pdf("scan.pdf", textPdf("Recognised After Scanning")));
  await expect(scanRow).toHaveAttribute("data-status", "done");
  await expect(scanRow).toContainText("Recognised After Scanning");
  await expect(page.getByTestId("progress-count")).toHaveText("4 of 6 papers ready");

  // Picking the same files again adds nothing twice.
  await page.getByTestId("pick-files-input").setInputFiles(goodTitles.map((t, i) => pdf(`good-${i + 1}.pdf`, textPdf(t, { pages: 2 }))));
  await expect(page.getByTestId("collection-notice")).toHaveText("Found 3 PDFs in your selection: 3 already in your collection.");
  await expect(page.getByTestId("paper")).toHaveCount(6);

  expectNoPaperTraffic(w, baseURL!);
  expect(w.pageErrors).toEqual([]);
});

test("multi-file fallback: papers left waiting when the page closed ask for their files, then continue", async ({ page }) => {
  await removeFolderPicker(page);
  await page.goto(".");
  await expect(page.getByText("No papers yet.")).toBeVisible();

  const files = [pdf("a.pdf", textPdf("Paper A")), pdf("b.pdf", textPdf("Paper B"))];
  await page.getByTestId("pick-files-input").setInputFiles(files);
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 2 papers ready");

  // Simulate a visit that ended while b.pdf was still waiting.
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open("claimatlas-lite");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const store = db.transaction("papers", "readwrite").objectStore("papers");
    const all = await new Promise<{ fileName: string }[]>((resolve) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
    });
    const b = all.find((p) => p.fileName === "b.pdf")!;
    await new Promise((resolve) => {
      store.put({ ...b, status: "waiting", title: null, pageCount: null, textLength: null, processedAt: null }).onsuccess = resolve;
    });
    db.close();
  });
  await page.reload();

  const banner = page.getByTestId("files-needed");
  await expect(banner).toContainText("1 paper is waiting for its file.");
  await expect(paper(page, "b.pdf")).toContainText("Waiting for you to pick this file again.");
  await expect(page.getByTestId("progress-count")).toHaveText("1 of 2 papers ready");

  const chooser = page.waitForEvent("filechooser");
  await banner.getByRole("button", { name: "Pick the files again" }).click();
  await (await chooser).setFiles(files);
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 2 papers ready");
  await expect(page.getByTestId("collection-notice")).toHaveText(
    "Found 2 PDFs in your selection: 1 picked again to continue, 1 already in your collection.",
  );
  await expect(banner).toHaveCount(0);
  await expect(page.getByTestId("paper")).toHaveCount(2);
});

test("folder: picks and remembers a folder; Check for new papers adds only new PDFs", async ({ page, baseURL }) => {
  await useTestFolderPicker(page);
  const w = watch(page);
  await page.goto(".");
  await writeToTestFolder(page, [
    { path: "attention.pdf", bytes: textPdf("Attention Over Evidence", { pages: 2 }) },
    { path: "2024/replication.pdf", bytes: textPdf("A Replication of Evidence Attention") },
    { path: "notes.txt", bytes: new TextEncoder().encode("not a paper") },
    { path: "scan.pdf", bytes: scannedPdf() },
  ]);

  await expect(page.getByRole("button", { name: "Or pick PDF files" })).toBeVisible();
  await page.getByRole("button", { name: "Pick a folder of PDFs" }).click();

  await expect(page.getByTestId("collection-notice")).toHaveText(
    "Found 3 PDFs in the folder: 3 new. 1 file that is not a PDF was skipped.",
  );
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 3 papers ready");
  await expect(paper(page, "scan.pdf").getByTestId("paper-failure")).toHaveAttribute("data-code", "scanned");
  await expect(paper(page, "replication.pdf")).toContainText("2024/replication.pdf");
  await expect(page.getByTestId("remembered-folder")).toContainText(`Folder: ${FOLDER} (remembered in this browser)`);

  // The folder is remembered across a reload; nothing is read again.
  await page.reload();
  await expect(page.getByTestId("remembered-folder")).toContainText(FOLDER);
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 3 papers ready");

  // New papers appear in the folder (one in a new subfolder); the scan is fixed in place.
  await writeToTestFolder(page, [
    { path: "new-results.pdf", bytes: textPdf("New Results Contradict Attention") },
    { path: "2025/extension.pdf", bytes: textPdf("Extending Evidence Attention") },
    { path: "scan.pdf", bytes: textPdf("The Scan After Text Recognition") },
  ]);
  await page.getByRole("button", { name: "Check for new papers" }).click();
  await expect(page.getByTestId("collection-notice")).toHaveText(
    "Found 5 PDFs in the folder: 2 new, 3 already in your collection. 1 file that is not a PDF was skipped.",
  );
  await expect(page.getByTestId("progress-count")).toHaveText("4 of 5 papers ready");
  await expect(page.getByTestId("paper")).toHaveCount(5);

  // Retry reads the file again from the remembered folder.
  await paper(page, "scan.pdf").getByRole("button", { name: "Retry" }).click();
  await expect(paper(page, "scan.pdf")).toHaveAttribute("data-status", "done");
  await expect(paper(page, "scan.pdf")).toContainText("The Scan After Text Recognition");
  await expect(page.getByTestId("progress-count")).toHaveText("5 of 5 papers ready");

  await page.getByRole("button", { name: "Check for new papers" }).click();
  await expect(page.getByTestId("collection-notice")).toHaveText(
    "Found 5 PDFs in the folder: 0 new, 5 already in your collection. 1 file that is not a PDF was skipped.",
  );

  const db = await readCollectionDatabase(page);
  expect(db.folders).toEqual([{ name: FOLDER, kind: "directory" }]);
  expect(db.binaryPaths).toEqual([]);
  expect(db.papers).toHaveLength(5);
  expect(db.texts).toHaveLength(5);

  expectNoPaperTraffic(w, baseURL!);
  expect(w.pageErrors).toEqual([]);
});

test("folder: same-named PDFs are distinct papers, and Retry reads a file fixed in the folder without a reload", async ({ page }) => {
  await useTestFolderPicker(page);
  const w = watch(page);
  await page.goto(".");
  const [paperA, paperB] = [textPdf("Paper A"), textPdf("Paper B")];
  expect(paperA.length).toBe(paperB.length);
  await writeToTestFolder(page, [
    { path: "paper.pdf", bytes: paperA },
    { path: "scan.pdf", bytes: scannedPdf() },
  ]);

  await page.getByRole("button", { name: "Pick a folder of PDFs" }).click();
  await expect(page.getByTestId("progress-count")).toHaveText("1 of 2 papers ready");
  await expect(paper(page, "scan.pdf").getByTestId("paper-failure")).toHaveAttribute("data-code", "scanned");
  await expect(paper(page, "scan.pdf").getByRole("button", { name: "Pick a corrected copy" })).toHaveCount(0);

  // A different paper with the same name and size, in a subfolder: it is new.
  await writeToTestFolder(page, [{ path: "new/paper.pdf", bytes: paperB }]);
  await page.getByRole("button", { name: "Check for new papers" }).click();
  await expect(page.getByTestId("collection-notice")).toHaveText("Found 3 PDFs in the folder: 1 new, 2 already in your collection.");
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 3 papers ready");
  await expect(paper(page, "paper.pdf")).toHaveCount(2);
  await expect(page.getByTestId("paper-list")).toContainText("Paper A");
  await expect(page.getByTestId("paper-list")).toContainText("Paper B");

  // The scan is replaced in the folder during this visit; Retry reads the new file.
  await writeToTestFolder(page, [{ path: "scan.pdf", bytes: textPdf("The Scan After Text Recognition") }]);
  await paper(page, "scan.pdf").getByRole("button", { name: "Retry" }).click();
  await expect(paper(page, "scan.pdf")).toHaveAttribute("data-status", "done");
  await expect(paper(page, "scan.pdf")).toContainText("The Scan After Text Recognition");
  await expect(page.getByTestId("progress-count")).toHaveText("3 of 3 papers ready");

  const db = await readCollectionDatabase(page);
  expect(db.papers).toHaveLength(3);
  expect(db.texts).toHaveLength(3);
  expect(db.binaryPaths).toEqual([]);
  expect(w.pageErrors).toEqual([]);
});

test("multi-file fallback: same-named PDFs are distinct papers, and a corrected copy can be picked without a reload", async ({ page }) => {
  await removeFolderPicker(page);
  const w = watch(page);
  await page.goto(".");
  const [paperA, paperB] = [textPdf("Paper A"), textPdf("Paper B")];
  expect(paperA.length).toBe(paperB.length);

  await page.getByTestId("pick-files-input").setInputFiles([pdf("paper.pdf", paperA), pdf("scan.pdf", scannedPdf())]);
  await expect(page.getByTestId("progress-count")).toHaveText("1 of 2 papers ready");

  // A different paper with the same name and size is added; the same paper picked again is not.
  await page.getByTestId("pick-files-input").setInputFiles([pdf("paper.pdf", paperB)]);
  await expect(page.getByTestId("collection-notice")).toHaveText("Found 1 PDF in your selection: 1 new.");
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 3 papers ready");
  await page.getByTestId("pick-files-input").setInputFiles([pdf("paper.pdf", paperA)]);
  await expect(page.getByTestId("collection-notice")).toHaveText("Found 1 PDF in your selection: 1 already in your collection.");
  await expect(paper(page, "paper.pdf")).toHaveCount(2);

  // The user fixes the scan and picks the corrected copy for the failed paper, in the same visit.
  const scanRow = paper(page, "scan.pdf");
  await expect(scanRow.getByRole("button", { name: "Retry" })).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await scanRow.getByRole("button", { name: "Pick a corrected copy" }).click();
  await (await chooser).setFiles(pdf("scan.pdf", textPdf("Recognised In The Same Visit")));
  await expect(scanRow).toHaveAttribute("data-status", "done");
  await expect(scanRow).toContainText("Recognised In The Same Visit");
  await expect(page.getByTestId("progress-count")).toHaveText("3 of 3 papers ready");
  await expect(page.getByTestId("paper")).toHaveCount(3);
  expect(w.pageErrors).toEqual([]);
});

test("Reset Lite data also deletes the collection and clears the claim and results under Find related papers", async ({ page }) => {
  await removeFolderPicker(page);
  await page.goto(".");
  await page.getByTestId("pick-files-input").setInputFiles([pdf("a.pdf", textPdf("Paper A"))]);
  await expect(page.getByTestId("progress-count")).toHaveText("1 of 1 paper ready");

  await page.evaluate((key) => localStorage.setItem(key, "{damaged"), STATE_KEY);
  await page.reload();

  // The saved papers can still be searched while the workspace cannot be opened.
  const discovery = page.getByRole("region", { name: "Find related papers" });
  const claim = discovery.getByLabel("Claim or keywords");
  await expect(page.getByTestId("local-state-problem")).toBeVisible();
  await claim.fill("Paper A");
  await discovery.getByRole("button", { name: "Search collection" }).click();
  await expect(discovery.getByRole("listitem")).toContainText("Paper A");

  await page.getByRole("button", { name: "Reset Lite data in this browser" }).click();
  await expect(page.getByTestId("local-state-ok")).toBeVisible();
  await expect(page.getByText("No papers yet.")).toBeVisible();
  await expect(claim).toHaveValue("");
  await expect(discovery.getByRole("listitem")).toHaveCount(0);
  await expect(discovery).not.toContainText("Paper A");

  // Discovery works again, on the now empty collection.
  await claim.fill("Paper A");
  await discovery.getByRole("button", { name: "Search collection" }).click();
  await expect(discovery.getByRole("alert")).toHaveText("No processed papers are saved in this browser yet.");

  await page.reload();
  await expect(page.getByText("No papers yet.")).toBeVisible();
});

for (const via of ["folder", "files"] as const) {
  test(`about 30 PDFs (${via}): the first papers are usable while the rest are read, and the page stays responsive`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const COUNT = 30;
    const PAGES = 20;
    await useTestFolderPicker(page);
    // Measured in the page: the longest extra delay of a 50 ms timer (event-loop delay),
    // main-thread long tasks, and every change of the progress line.
    await page.addInitScript(() => {
      const m = { maxTimerGapMs: 0, longTasks: [] as number[], progress: [] as { at: number; text: string }[] };
      (window as unknown as { __lite: typeof m }).__lite = m;
      let last = performance.now();
      setInterval(() => {
        const now = performance.now();
        m.maxTimerGapMs = Math.max(m.maxTimerGapMs, now - last - 50);
        last = now;
      }, 50);
      new PerformanceObserver((list) => list.getEntries().forEach((e) => m.longTasks.push(e.duration))).observe({
        entryTypes: ["longtask"],
      });
      new MutationObserver(() => {
        const text = document.querySelector('[data-testid="progress-count"]')?.textContent ?? "";
        if (text && m.progress.at(-1)?.text !== text) m.progress.push({ at: performance.now(), text });
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(".");
    await expect(page.getByText("No papers yet.")).toBeVisible();

    // Set-up, not measured: 30 papers about the size of real ones with figures
    // (20 pages of text plus ~1 MB of other data each), placed in a real folder.
    const files = Array.from({ length: COUNT }, (_, i) => ({
      path: `paper-${String(i + 1).padStart(2, "0")}.pdf`,
      bytes: textPdf(`Collected Paper Number ${i + 1}`, { pages: PAGES, paddingBytes: 1_000_000 }),
    }));
    await writeToTestFolder(page, files);
    const totalMb = files.reduce((n, f) => n + f.bytes.length, 0) / 1e6;
    await page.evaluate(() => {
      const m = (window as unknown as { __lite: { maxTimerGapMs: number; longTasks: number[] } }).__lite;
      m.maxTimerGapMs = 0;
      m.longTasks.length = 0;
    });

    // Downstream use while the rest continue, observed in the page so the result does not
    // depend on how often Playwright polls: the moment the first paper is ready, open its
    // text (what the user does), and count the papers ready when that text appears.
    await page.evaluate(() => {
      const use = { startAt: performance.now(), firstReadyAt: 0, previewAt: 0, doneWhenPreviewShown: 0 };
      (window as unknown as { __firstUse: typeof use }).__firstUse = use;
      const doneCount = () => document.querySelectorAll('[data-testid="paper"][data-status="done"]').length;
      const watcher = new MutationObserver(() => {
        const row = document.querySelector('[data-testid="paper"][data-file="paper-01.pdf"]');
        if (!row) return;
        if (!use.firstReadyAt && row.getAttribute("data-status") === "done") {
          use.firstReadyAt = performance.now();
          row.querySelector("summary")?.click();
        }
        const preview = row.querySelector('[data-testid="paper-text-preview"]')?.textContent ?? "";
        if (use.firstReadyAt && preview.includes("Collected Paper Number 1")) {
          use.previewAt = performance.now();
          use.doneWhenPreviewShown = doneCount();
          watcher.disconnect();
        }
      });
      watcher.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    });

    const start = Date.now();
    if (via === "folder") {
      await page.getByRole("button", { name: "Pick a folder of PDFs" }).click();
    } else {
      // What the browser does when the user selects the 30 files in the file dialog.
      await page.evaluate(async (folderName) => {
        const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folderName);
        const picked: File[] = [];
        for await (const handle of (dir as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values()) {
          picked.push(await handle.getFile());
        }
        const transfer = new DataTransfer();
        for (const file of picked.sort((a, b) => a.name.localeCompare(b.name))) transfer.items.add(file);
        const input = document.querySelector<HTMLInputElement>('[data-testid="pick-files-input"]')!;
        input.files = transfer.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }, FOLDER);
    }

    // The first ready paper's text was shown before the collection was done.
    const use = (await (
      await page.waitForFunction(
        () => {
          const u = (window as unknown as { __firstUse: { previewAt: number } }).__firstUse;
          return u.previewAt ? u : null;
        },
        undefined,
        { timeout: 30_000 },
      )
    ).jsonValue()) as { startAt: number; firstReadyAt: number; previewAt: number; doneWhenPreviewShown: number };
    const first = paper(page, "paper-01.pdf");
    await expect(first.getByTestId("paper-text-preview")).toBeVisible();
    await expect(first.getByTestId("paper-text-preview")).toContainText("Collected Paper Number 1");
    const firstReadyMs = Math.round(use.firstReadyAt - use.startAt);
    const previewMs = Math.round(use.previewAt - use.firstReadyAt);
    const doneWhenPreviewShown = use.doneWhenPreviewShown;
    expect(doneWhenPreviewShown, "the first paper was usable before the whole collection was read").toBeLessThan(COUNT);

    await expect(page.getByTestId("progress-count")).toHaveText(`${COUNT} of ${COUNT} papers ready`, { timeout: 90_000 });
    const allReadyMs = Date.now() - start;

    const m = await page.evaluate(
      () => (window as unknown as { __lite: { maxTimerGapMs: number; longTasks: number[]; progress: { text: string }[] } }).__lite,
    );
    const report = {
      via,
      pdfs: COUNT,
      pagesEach: PAGES,
      totalMb: Number(totalMb.toFixed(1)),
      firstReadyMs,
      allReadyMs,
      previewWhileProcessingMs: previewMs,
      papersDoneWhenPreviewShown: doneWhenPreviewShown,
      maxEventLoopDelayMs: Math.round(m.maxTimerGapMs),
      longTasks: m.longTasks.length,
      longestTaskMs: Math.round(Math.max(0, ...m.longTasks)),
      progressSteps: m.progress.length,
    };
    testInfo.annotations.push({ type: "30-PDF responsiveness", description: JSON.stringify(report) });
    console.log(`30-PDF responsiveness: ${JSON.stringify(report)}`);

    // Honest progress: the count went up paper by paper, never backwards.
    const counts = m.progress.map((p) => Number(p.text.split(" ")[0]));
    expect(counts.at(-1)).toBe(COUNT);
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
    expect(new Set(counts).size).toBeGreaterThan(COUNT / 2);
    // Responsive: no main-thread stall a person would notice as a frozen page.
    expect(report.maxEventLoopDelayMs).toBeLessThan(200);
    expect(report.longestTaskMs).toBeLessThan(200);
    expect(previewMs).toBeLessThan(1_000);
  });
}
