"use client";

import { useEffect, useRef, useState } from "react";
import { announce } from "../lib/changes";
import { readSearchPapers } from "../lib/collection/search-papers";
import type { SearchPaper } from "../lib/model/discovery";
import { isFromPaper, mapTitle, MAX_TITLE_CHARACTERS, type SavedMap } from "../lib/map/content";
import { addOpenedMap, currentWorkspace, deleteMap, readSavedMaps, renameMap } from "../lib/map/manage";
import { verifyMapLinks } from "../lib/map/map";
import { decodeMapFile, encodeMapFile, fileNameFor, MAP_FILE_EXTENSION, MapFileRefused, MAX_MAP_FILE_BYTES } from "../lib/map/map-file";
import { mapMarkdown } from "../lib/map/markdown";
import ConfirmDialog, { type Confirmation } from "./ConfirmDialog";
import { useSavedMaps } from "./useSavedMaps";

/** Hands a file to the browser to save. It is made on this page; nothing is uploaded or requested. */
function download(name: string, contents: string, type: string) {
  const url = URL.createObjectURL(new Blob([contents], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // The browser reads the file after this click, so it is released later.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function plural(n: number, one: string) {
  return `${n} ${one}${n === 1 ? "" : "s"}`;
}

/** The maps saved in this browser: open, rename, delete, export, and move through a file (lite PRD L-7, L-8). */
export default function MapsPanel() {
  const saved = useSavedMaps();
  const [status, setStatus] = useState("");
  const [problem, setProblem] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const [ask, setAsk] = useState<Confirmation | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const gone = useRef(false);

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  function report(message: string, trouble: string | null = null) {
    setStatus(trouble ? "" : message);
    setProblem(trouble ?? "");
  }

  function submitRename() {
    if (!renaming) return;
    const trouble = renameMap(renaming.id, renaming.title);
    if (!trouble) setRenaming(null);
    report("Map renamed.", trouble);
  }

  /**
   * Writes a map to a file. The map is read from storage now, and its quotes
   * are checked as they are when a map is opened: a quote that is not in its
   * paper's text does not leave the browser either. Links that are not in the
   * file, or are there without their quote, are counted, with the reason. A map
   * that no file can hold is not saved, and the page says why.
   */
  async function write(
    id: string,
    done: string,
    make: (map: SavedMap, papers: SearchPaper[]) => Promise<{ contents: string; withheld?: number }>,
    { extension, type }: { extension: string; type: string },
  ) {
    const map = readSavedMaps().maps.find((candidate) => candidate.id === id);
    if (!map) return report("", "This map is not saved in this browser any more.");
    try {
      const papers = await readSearchPapers();
      const texts = new Map(papers.map((paper) => [paper.id, paper.text]));
      const { links, failures, hidden } = await verifyMapLinks(map.links, map.failures, async (paperId) => texts.get(paperId) ?? null);
      const { contents, withheld = 0 } = await make({ ...map, links, failures }, papers);
      download(fileNameFor(map, extension), contents, type);
      report([
        done,
        hidden ? `${plural(hidden, "link")} left out: the quote was not found in the saved paper text.` : "",
        withheld
          ? `${plural(withheld, "link")} saved without ${withheld === 1 ? "its" : "their"} exact quote or matching text: with it, the file would hold the paper's whole text. A quote comes back where the original PDF is in the collection. Your map here still has everything.`
          : "",
      ].filter(Boolean).join(" "));
    } catch (error) {
      if (error instanceof MapFileRefused) return report("", error.message);
      report("", "The saved papers could not be opened, so the quotes of this map could not be checked. Nothing was saved. Try again.");
    }
  }

  const exportMarkdown = (id: string) =>
    write(id, "Markdown saved to your downloads.", async (map, papers) => ({ contents: mapMarkdown(map, papers) }), {
      extension: ".md",
      type: "text/markdown;charset=utf-8",
    });

  const saveToFile = (id: string) =>
    write(id, "Map file saved to your downloads.", (map, papers) => encodeMapFile(map, papers), {
      extension: MAP_FILE_EXTENSION,
      type: "application/json",
    });

  function add(map: SavedMap, papers: SearchPaper[], workspace: string | null, replace: boolean) {
    const added = addOpenedMap(map, papers, { replace, workspace });
    if (added.status === "problem") return report("", `The map file was not opened. ${added.reason}`);
    if (added.status === "saved") {
      report(`Opened “${mapTitle(added.map)}”.`);
      announce({ kind: "open-map", map: added.map });
      return;
    }
    const existing = mapTitle(added.existing);
    setAsk({
      title: "Replace your map?",
      body: (
        <p>
          You already have a map of the same {isFromPaper(map) ? "paper" : "claim"}: “{existing}”. Opening this file replaces
          it, with its links and review choices. To keep your map, cancel, and save it to a file first.
        </p>
      ),
      action: "Replace my map",
      onConfirm: () => add(map, papers, workspace, true),
    });
  }

  async function openFile(file: File) {
    report("");
    // The file belongs to what is saved now. If all data is deleted while it is read, its map is not added.
    const workspace = currentWorkspace();
    if (file.size > MAX_MAP_FILE_BYTES) return report("", "This file is too large to be a map file. Nothing was changed.");
    let raw: string;
    try {
      raw = await file.text();
    } catch {
      return report("", "This file could not be read from your computer. Nothing was changed.");
    }
    const decoded = decodeMapFile(raw);
    if (!decoded.ok) return report("", `${decoded.reason} Nothing was changed.`);
    // Papers that cannot be read count as absent; the panel that shows the map says so.
    const papers = await readSearchPapers().catch(() => []);
    // This panel is taken away while all data is being deleted.
    if (!gone.current) add(decoded.map, papers, workspace, false);
  }

  function askDelete(map: SavedMap) {
    setAsk({
      title: "Delete this map?",
      body: (
        <p>
          “{mapTitle(map)}” is deleted from this browser, with its links and review choices. Your papers are kept. This cannot
          be undone.
        </p>
      ),
      action: "Delete map",
      onConfirm: () => report("Map deleted.", deleteMap(map.id)),
    });
  }

  return (
    <div className="maps" data-testid="maps-panel">
      <p className="muted">
        Export a map as Markdown for your literature review, or save it to a file to keep a copy or open it in another browser. A
        map file holds the map&apos;s claims, links, quotes, review choices and paper titles, never the papers&apos; text.
      </p>
      <div className="actions">
        <button type="button" onClick={() => fileInput.current?.click()}>
          Open map file
        </button>
        <input
          ref={fileInput}
          data-testid="open-map-input"
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = "";
            if (file) void openFile(file);
          }}
        />
      </div>

      {status ? <p role="status" data-testid="maps-status">{status}</p> : null}
      {problem ? <p role="alert" className="problem" data-testid="maps-problem">{problem}</p> : null}

      {saved && !saved.available ? <p className="muted">Your saved maps could not be opened.</p> : null}
      {saved?.available && saved.maps.length === 0 ? <p className="muted" data-testid="maps-empty">No maps yet.</p> : null}
      {saved?.maps.length ? (
        <ul className="papers" data-testid="maps-list">
          {saved.maps.map((map) => {
            const title = mapTitle(map);
            return (
              <li key={map.id} className="paper" data-testid="saved-map">
                {renaming?.id === map.id ? (
                  <form
                    className="actions"
                    onSubmit={(event) => {
                      event.preventDefault();
                      submitRename();
                    }}
                  >
                    <input
                      aria-label="Map name"
                      autoFocus
                      value={renaming.title}
                      maxLength={MAX_TITLE_CHARACTERS}
                      onChange={(event) => setRenaming({ id: map.id, title: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setRenaming(null);
                      }}
                    />
                    <button type="submit" disabled={!renaming.title.trim()}>Save name</button>
                    <button type="button" onClick={() => setRenaming(null)}>Cancel</button>
                  </form>
                ) : (
                  <p className="paper-title" data-testid="map-title">{title}</p>
                )}
                <p className="muted small">
                  {isFromPaper(map)
                    ? `From the paper “${map.rootTitle}” · ${plural(map.claimIds.length, "claim")}`
                    : `From your claim “${map.claimText}”`}{" "}
                  · {plural(map.links.length, "link")}
                </p>
                <div className="review-actions">
                  <button type="button" aria-label={`Open: ${title}`} onClick={() => announce({ kind: "open-map", map })}>
                    Open
                  </button>
                  <button type="button" aria-label={`Rename: ${title}`} onClick={() => setRenaming({ id: map.id, title })}>
                    Rename
                  </button>
                  <button type="button" aria-label={`Export Markdown: ${title}`} onClick={() => void exportMarkdown(map.id)}>
                    Export Markdown
                  </button>
                  <button type="button" aria-label={`Save map to file: ${title}`} onClick={() => void saveToFile(map.id)}>
                    Save map to file
                  </button>
                  <button type="button" aria-label={`Delete map: ${title}`} onClick={() => askDelete(map)}>
                    Delete map
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {ask ? <ConfirmDialog ask={ask} onClose={() => setAsk((current) => (current === ask ? null : current))} /> : null}
    </div>
  );
}
