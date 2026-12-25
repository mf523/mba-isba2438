"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  PaperCollection,
  type AddSummary,
  type CollectionSnapshot,
  type PaperView,
} from "../lib/collection/collection";
import { onChange } from "../lib/changes";
import type { DirectoryHandleLike } from "../lib/collection/discovery";
import { EXAMPLE_ARXIV_IDS } from "../lib/collection/example-ids";
import { downloadExamplePapers } from "../lib/collection/example";
import { createWorkerExtractor } from "../lib/collection/extractor";
import { IndexedDbPaperStore, MemoryPaperStore, type PaperStore } from "../lib/collection/store";
import { mapTitle } from "../lib/map/content";
import { deletePaper, effectOfDeleting, readSavedMaps } from "../lib/map/manage";
import ConfirmDialog, { type Confirmation } from "./ConfirmDialog";

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: { id?: string; mode?: "read" | "readwrite" }) => Promise<DirectoryHandleLike>;
};

/** Desktop Chrome and Edge can open a folder and remember it; other browsers pick files. */
function canPickFolder(): boolean {
  return typeof window !== "undefined" && typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function";
}

const EMPTY: CollectionSnapshot = {
  status: "opening",
  persistent: true,
  problem: null,
  papers: [],
  progress: { total: 0, done: 0, failed: 0, waiting: 0, processing: 0 },
  folder: null,
  lastAdd: null,
};
const noSubscribe = () => () => {};
const emptySnapshot = () => EMPTY;

const STATUS_LABEL: Record<PaperView["status"], string> = {
  waiting: "Waiting",
  processing: "Reading…",
  done: "Ready",
  failed: "Failed",
};

function plural(n: number, one: string, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function describeAdd(summary: AddSummary, where = summary.source === "files" ? "in your selection" : "in the folder"): string {
  const parts = [`Found ${plural(summary.found, "PDF")} ${where}`];
  const outcome: string[] = [];
  if (summary.source === "check" || summary.added > 0 || summary.found === 0) outcome.push(`${summary.added} new`);
  if (summary.reattached > 0) outcome.push(`${summary.reattached} picked again to continue`);
  if (summary.alreadyKept > 0) outcome.push(`${summary.alreadyKept} already in your collection`);
  let text = outcome.length ? `${parts[0]}: ${outcome.join(", ")}.` : `${parts[0]}.`;
  if (summary.otherFiles > 0) text += ` ${plural(summary.otherFiles, "file")} that ${summary.otherFiles === 1 ? "is" : "are"} not a PDF ${summary.otherFiles === 1 ? "was" : "were"} skipped.`;
  return text;
}

function useCollection(): PaperCollection | null {
  const [collection, setCollection] = useState<PaperCollection | null>(null);

  useEffect(() => {
    let cancelled = false;
    let opened: { collection: PaperCollection; store: PaperStore } | null = null;

    (async () => {
      let store: PaperStore;
      let storageProblem: string | null = null;
      try {
        store = await IndexedDbPaperStore.open();
      } catch (error) {
        store = new MemoryPaperStore();
        storageProblem = `This browser is not letting ClaimAtlas Lite keep papers (${
          error instanceof Error ? error.message : String(error)
        }). Papers are still read, but only kept until you close this page.`;
      }
      if (cancelled) {
        (store as Partial<IndexedDbPaperStore>).close?.();
        return;
      }
      const created = new PaperCollection({ store, extract: createWorkerExtractor(), storageProblem });
      opened = { collection: created, store };
      setCollection(created);
      await created.open();
    })();

    return () => {
      cancelled = true;
      opened?.collection.close();
      (opened?.store as Partial<IndexedDbPaperStore> | undefined)?.close?.();
    };
  }, []);

  return collection;
}

function TextPreview({ collection, paper }: { collection: PaperCollection; paper: PaperView }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <details
      onToggle={(event) => {
        if ((event.currentTarget as HTMLDetailsElement).open && text === null) {
          collection.readText(paper.id).then((t) => setText(t ?? "(No text is saved for this paper.)"));
        }
      }}
    >
      <summary>Show the extracted text</summary>
      <p className="preview" data-testid="paper-text-preview">
        {text === null ? "Loading…" : text.length > 800 ? `${text.slice(0, 800)}…` : text}
      </p>
    </details>
  );
}

function PaperRow({
  collection,
  paper,
  onPickFor,
  onDelete,
}: {
  collection: PaperCollection;
  paper: PaperView;
  onPickFor: (paperId: string) => void;
  onDelete: (paper: PaperView) => void;
}) {
  const [retryProblem, setRetryProblem] = useState<string | null>(null);
  const path = paper.origin.kind === "folder" ? paper.origin.path : paper.fileName;

  const retry = async () => {
    setRetryProblem(null);
    if (paper.needs === "file") {
      onPickFor(paper.id);
      return;
    }
    const result = await collection.retry(paper.id);
    if (!result.ok) setRetryProblem(result.reason);
  };

  return (
    <li className={`paper paper-${paper.status}`} data-testid="paper" data-status={paper.status} data-file={paper.fileName}>
      <div className="paper-head">
        <span className="badge" data-testid="paper-status">
          {STATUS_LABEL[paper.status]}
        </span>
        <span className="paper-title">{paper.title ?? paper.fileName}</span>
      </div>
      {paper.title && path !== paper.title ? <p className="muted small">{path}</p> : null}

      {paper.status === "done" ? (
        <>
          <p className="muted small">
            {plural(paper.pageCount ?? 0, "page")} · {(paper.textLength ?? 0).toLocaleString()} characters of text kept
          </p>
          <TextPreview collection={collection} paper={paper} />
        </>
      ) : null}

      {paper.status === "failed" && paper.failure ? (
        <div className="failure">
          <p data-testid="paper-failure" data-code={paper.failure.code}>
            {paper.failure.message}
          </p>
          <button type="button" onClick={retry}>
            {paper.needs === "file" ? "Pick this PDF again to retry" : "Retry"}
          </button>
          {paper.needs === null && !paper.readsFromFolder ? (
            <>
              {" "}
              <button type="button" onClick={() => onPickFor(paper.id)}>
                Pick a corrected copy
              </button>
            </>
          ) : null}
          {paper.readsFromFolder ? (
            <p className="muted small">Retry reads the file from the folder again, so you can fix it there first.</p>
          ) : null}
        </div>
      ) : null}

      {paper.status === "waiting" && paper.needs === "file" ? (
        <p className="muted small">Waiting for you to pick this file again.</p>
      ) : null}
      {paper.status === "waiting" && paper.needs === "folder-access" ? (
        <p className="muted small">Waiting for access to the folder.</p>
      ) : null}
      {retryProblem ? (
        <p role="alert" className="small">
          {retryProblem}
        </p>
      ) : null}
      <button type="button" className="small" aria-label={`Delete paper: ${paper.title ?? paper.fileName}`} onClick={() => onDelete(paper)}>
        Delete paper
      </button>
    </li>
  );
}

export default function CollectionPanel() {
  const collection = useCollection();
  const snapshot = useSyncExternalStore(
    collection?.subscribe ?? noSubscribe,
    collection?.getSnapshot ?? emptySnapshot,
    emptySnapshot,
  );
  const [folderSupported, setFolderSupported] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [example, setExample] = useState<"idle" | "downloading" | "adding" | "failed">("idle");
  const exampleRequest = useRef<AbortController | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const retryInput = useRef<HTMLInputElement>(null);
  const retryTarget = useRef<string | null>(null);
  const [ask, setAsk] = useState<Confirmation | null>(null);
  const [deleteProblem, setDeleteProblem] = useState<string | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setFolderSupported(canPickFolder()));
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => () => exampleRequest.current?.abort(), []);

  // A paper deleted in another tab is gone from this list too.
  useEffect(
    () =>
      onChange((change) => {
        if (change.kind === "paper-deleted") collection?.forget(change.paperId);
      }),
    [collection],
  );

  if (!collection || snapshot.status === "opening" || folderSupported === null) {
    return <p className="muted">Opening your collection…</p>;
  }

  const run = async (action: () => Promise<AddSummary | null>) => {
    setBusy(true);
    setNotice(null);
    try {
      const summary = await action();
      if (summary) {
        setNotice(describeAdd(summary));
        if (summary.added || summary.reattached) {
          setExample((current) => current === "failed" ? "idle" : current);
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const pickFolder = () =>
    run(async () => {
      let handle: DirectoryHandleLike;
      try {
        handle = await (window as DirectoryPickerWindow).showDirectoryPicker!({ id: "claimatlas-lite-papers", mode: "read" });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return null; // the user closed the picker
        setNotice(`The folder could not be opened: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      }
      return collection.useFolder(handle);
    });

  const tryExample = async () => {
    if (exampleRequest.current) return;
    const request = new AbortController();
    exampleRequest.current = request;
    setExample("downloading");
    setNotice(null);
    try {
      const files = await downloadExamplePapers(request.signal).catch(() => null);
      if (request.signal.aborted) return;
      if (!files) {
        setExample("failed");
        return;
      }
      setExample("adding");
      const summary = await collection.addFiles(files);
      if (!request.signal.aborted) setNotice(describeAdd(summary, "from arXiv"));
    } finally {
      exampleRequest.current = null;
      if (!request.signal.aborted) setExample((current) => current === "failed" ? "failed" : "idle");
    }
  };

  const askDelete = (paper: PaperView) => {
    const name = paper.title ?? paper.fileName;
    const { startedFrom, links } = effectOfDeleting(paper.id, readSavedMaps().maps);
    setAsk({
      title: "Delete this paper?",
      body: (
        <>
          <p>
            “{name}” is deleted from your collection in this browser, with its text and claims. The PDF on your computer is not
            touched. This cannot be undone.
          </p>
          {startedFrom.length ? (
            <p>The map that starts from it is deleted too: {startedFrom.map((map) => `“${mapTitle(map)}”`).join(", ")}.</p>
          ) : null}
          {links ? <p>{plural(links, "link")} to it in your other maps {links === 1 ? "is" : "are"} removed.</p> : null}
          {paper.readsFromFolder ? (
            <p className="muted small">
              If the PDF stays in the remembered folder, <strong>Check for new papers</strong> adds it again.
            </p>
          ) : null}
        </>
      ),
      action: "Delete paper",
      onConfirm: async () => {
        setNotice(null);
        const problem = await deletePaper(paper.id, () => collection.removePaper(paper.id));
        setDeleteProblem(problem);
        if (!problem) setNotice(`“${name}” was deleted from your collection.`);
      },
    });
  };

  const { progress, papers, folder } = snapshot;
  const needFiles = papers.filter((p) => p.status === "waiting" && p.needs === "file").length;

  return (
    <div className="collection">
      <p>
        {folderSupported
          ? "Pick the folder that holds your PDFs. "
          : "Pick your PDF files; you can select many at once. "}
        They are read in this browser. Only their text is kept, never a copy of the PDFs.
      </p>

      <div className="actions">
        {folderSupported ? (
          <button type="button" className="primary" onClick={pickFolder} disabled={busy}>
            {folder ? "Pick a different folder" : "Pick a folder of PDFs"}
          </button>
        ) : null}
        <button type="button" className={folderSupported ? undefined : "primary"} onClick={() => filesInput.current?.click()} disabled={busy}>
          {folderSupported ? "Or pick PDF files" : "Pick PDF files"}
        </button>
        <button type="button" onClick={tryExample} disabled={busy || example === "downloading" || example === "adding"}>
          Try an example collection
        </button>
        <input
          ref={filesInput}
          data-testid="pick-files-input"
          type="file"
          accept=".pdf,application/pdf"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (files.length) void run(() => collection.addFiles(files));
          }}
        />
        <input
          ref={retryInput}
          data-testid="retry-file-input"
          type="file"
          accept=".pdf,application/pdf"
          hidden
          onChange={async (event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            const id = retryTarget.current;
            retryTarget.current = null;
            if (!file || !id) return;
            const result = await collection.retry(id, file);
            setNotice(result.ok ? null : result.reason);
          }}
        />
      </div>

      {example === "downloading" ? (
        <p role="status">Downloading {EXAMPLE_ARXIV_IDS.length} PDFs from arXiv…</p>
      ) : null}
      {example === "adding" ? <p role="status">Adding the example PDFs to your collection…</p> : null}
      {example === "failed" ? (
        <p role="alert" className="problem">
          The example PDFs could not be downloaded from arXiv. Choose <strong>Try an example collection</strong> to retry.
        </p>
      ) : null}

      {!folderSupported ? (
        <p className="muted small" data-testid="folder-fallback-note">
          This browser cannot open or remember a folder. To add papers later, pick the files again; papers already in your
          collection are skipped. For folder support, use desktop Chrome or Edge.
        </p>
      ) : null}

      {folder ? (
        <div className="folder" data-testid="remembered-folder">
          <p>
            Folder: <strong>{folder.name}</strong>
            {folder.access === "granted" ? " (remembered in this browser)" : null}
          </p>
          {folder.access === "granted" ? (
            <button type="button" onClick={() => run(() => collection.checkForNewPapers())} disabled={busy}>
              Check for new papers
            </button>
          ) : (
            <>
              <p className="muted small">Your browser asks you to allow ClaimAtlas Lite to read this folder again.</p>
              <button type="button" onClick={() => void collection.grantFolderAccess()} disabled={busy}>
                Allow access to “{folder.name}”
              </button>{" "}
              <button type="button" onClick={() => run(() => collection.checkForNewPapers())} disabled={busy}>
                Check for new papers
              </button>
            </>
          )}
        </div>
      ) : null}

      {notice ? (
        <p role="status" className="notice" data-testid="collection-notice">
          {notice}
        </p>
      ) : null}
      {deleteProblem ? (
        <p role="alert" className="problem" data-testid="delete-paper-problem">
          {deleteProblem}
        </p>
      ) : null}
      {snapshot.problem ? (
        <p role="alert" className="problem" data-testid="collection-problem">
          {snapshot.problem}
        </p>
      ) : null}

      {needFiles > 0 ? (
        <div className="problem" data-testid="files-needed">
          <p>
            <strong>{plural(needFiles, "paper is", "papers are")} waiting for {needFiles === 1 ? "its file" : "their files"}.</strong>{" "}
            {folderSupported
              ? "They were picked as files, and the browser does not keep access to picked files between visits."
              : "This browser does not keep access to picked files between visits."}{" "}
            Pick them again to continue; papers already read are skipped.
          </p>
          <button type="button" onClick={() => filesInput.current?.click()}>
            Pick the files again
          </button>
        </div>
      ) : null}

      {progress.total > 0 ? (
        <div className="progress" data-testid="collection-progress">
          <p aria-live="polite">
            <strong data-testid="progress-count">
              {progress.done} of {plural(progress.total, "paper")} ready
            </strong>
            {progress.failed ? ` · ${progress.failed} failed` : ""}
            {progress.processing ? ` · ${progress.processing} reading` : ""}
            {progress.waiting ? ` · ${progress.waiting} waiting` : ""}
          </p>
          <progress value={progress.done} max={progress.total} aria-label="Papers ready" />
          {progress.done > 0 && progress.done < progress.total ? (
            <p className="muted small">Ready papers can be used now; the rest are read in the background.</p>
          ) : null}
        </div>
      ) : (
        <p className="muted">No papers yet.</p>
      )}

      {papers.length > 0 ? (
        <ul className="papers" data-testid="paper-list">
          {papers.map((paper) => (
            <PaperRow
              key={paper.id}
              collection={collection}
              paper={paper}
              onDelete={askDelete}
              onPickFor={(id) => {
                retryTarget.current = id;
                retryInput.current?.click();
              }}
            />
          ))}
        </ul>
      ) : null}

      {ask ? <ConfirmDialog ask={ask} onClose={() => setAsk(null)} /> : null}
      {!snapshot.persistent ? (
        <p className="muted small">Papers are not being saved in this browser.</p>
      ) : null}
    </div>
  );
}
