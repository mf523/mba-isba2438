"use client";

import { useEffect, useRef, useState } from "react";
import { extractClaims, MAX_OFFERED_CLAIMS } from "../lib/collection/claims";
import { readSearchPapers } from "../lib/collection/search-papers";
import type { Claim } from "../lib/collection/records";
import type { LocalJudge } from "../lib/model/client";
import { RELATED_LABEL, type SearchPaper } from "../lib/model/discovery";
import { PRESELECTED_CLAIMS, recheckMap, verifySavedMap, type MapLink, type PaperMap, type Review } from "../lib/map/map";
import { NEW_MAP_ID, readMaps, saveMap, type MapEdit } from "../lib/map/store";

/**
 * Build a map from one processed paper (Linear LRR-5): select its claims from
 * the abstract and introduction, build evidence links against the other
 * papers, review them (Agree, Disagree, Remove link) and re-check the
 * collection for newly added papers. Everything is chosen, judged and kept in
 * this browser.
 *
 * - The root picker follows the collection while the panel is open, so a
 *   paper that becomes ready can start a map without a reload.
 * - A saved map is verified (its judged quotes against the current stored
 *   text) before it is shown again; review choices survive that check.
 * - Each edit (a review, a removal, a selection change) is applied to the
 *   current saved map, so a stale tab cannot erase another map or undo the
 *   edits another tab made on the same map; re-checks are reconciled with the
 *   reviews and removals kept in storage.
 */

type Status = string;

/** How often the panel re-reads the collection while it is open. */
const COLLECTION_REFRESH_MS = 1_000;

function claimOf(map: PaperMap, claimId: string): Claim | undefined {
  return map.claims.find((claim) => claim.id === claimId);
}

function samePapers(current: readonly SearchPaper[], next: readonly SearchPaper[]): boolean {
  return (
    current.length === next.length &&
    current.every((paper, index) => {
      const other = next[index];
      return paper.id === other.id && paper.title === other.title && paper.text === other.text;
    })
  );
}

export default function MapPanel({ model }: { model: LocalJudge | null }) {
  const [papers, setPapers] = useState<SearchPaper[] | null>(null);
  const [opening, setOpening] = useState(true);
  const [savedMaps, setSavedMaps] = useState<PaperMap[]>([]);
  const [rootId, setRootId] = useState("");
  const [claims, setClaims] = useState<Claim[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [map, setMap] = useState<PaperMap | null>(null);
  const [status, setStatus] = useState<Status>("");
  const [hiddenCount, setHiddenCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const active = useRef<AbortController | null>(null);
  // Each operation that can own `busy` takes a sequence number; only the one
  // that still owns the panel clears the controls. Aborting one operation
  // (a root switch, say) then restores them even if it never answered.
  const opSeq = useRef(0);
  const mapRef = useRef<PaperMap | null>(null);
  const rootRef = useRef("");

  useEffect(() => () => active.current?.abort(), []);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const found = await readSearchPapers();
        const stored = readMaps();
        if (controller.signal.aborted) return;
        setPapers(found);
        setSavedMaps(stored.maps);
        if (!stored.available) {
          setProblem(
            "Your saved Lite data could not be opened, so map choices are not kept in this browser. You can still build a map now.",
          );
        }
      } catch {
        if (!controller.signal.aborted) {
          setProblem("The saved papers could not be opened. Try again after the collection has loaded.");
        }
      } finally {
        if (!controller.signal.aborted) setOpening(false);
      }
    })();
    return () => controller.abort();
  }, []);

  // The picker follows the collection while the panel is open: a paper that
  // becomes ready (or a text that changes) appears without a reload.
  useEffect(() => {
    const timer = setInterval(() => {
      void (async () => {
        try {
          const found = await readSearchPapers();
          setPapers((current) => (current && samePapers(current, found) ? current : found));
        } catch {
          // Keep the last good list; a failed refresh leaves the page as it is.
        }
      })();
    }, COLLECTION_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  function chooseRoot(nextId: string) {
    active.current?.abort();
    // The panel now belongs to this switching operation; the operation it
    // interrupted no longer owns `busy`, and a plain switch (no saved map to
    // verify) is synchronous, so the controls come back at once.
    const seq = ++opSeq.current;
    setStatus("");
    setHiddenCount(null);
    setBusy(false);
    setRootId(nextId);
    rootRef.current = nextId;
    if (!nextId || !papers) {
      setProblem("");
      showMap(null);
      return;
    }
    const stored = savedMaps.find((candidate) => candidate.rootPaperId === nextId);
    if (!stored) {
      setProblem("");
      const paper = papers.find((candidate) => candidate.id === nextId);
      const offered = paper ? extractClaims(paper.text) : [];
      setClaims(offered);
      setSelected(new Set(offered.slice(0, PRESELECTED_CLAIMS).map((claim) => claim.id)));
      showMap(null);
      return;
    }
    // A saved map is verified before it is shown again: its judged quotes are
    // checked against the text currently stored for each source, so a stale
    // quote is suppressed immediately, with its diagnostic, and the review
    // choices are kept. Until then the evidence view stays empty.
    setClaims(stored.claims);
    setSelected(new Set(stored.claimIds));
    setProblem("");
    showMap(null);
    setBusy(true);
    setStatus("Checking the saved quotes against the stored text…");
    void (async () => {
      try {
        const found = await readSearchPapers();
        if (opSeq.current !== seq) return;
        const textOf = (paperId: string) => Promise.resolve(found.find((candidate) => candidate.id === paperId)?.text ?? null);
        const verified = await verifySavedMap(stored, textOf);
        if (opSeq.current !== seq) return;
        showMap(verified.map);
        if (verified.hidden > 0) {
          setHiddenCount(verified.hidden);
          saveEdit({ kind: "replace" }, verified.map);
        } else {
          setProblem("");
          setStatus("");
        }
      } catch {
        if (opSeq.current === seq) {
          setProblem("The saved papers could not be opened, so this map was not verified. Try again.");
        }
        setStatus("");
      } finally {
        if (opSeq.current === seq) setBusy(false);
      }
    })();
  }

  function showMap(next: PaperMap | null) {
    mapRef.current = next;
    setMap(next);
  }

  function toggleClaim(claimId: string) {
    const next = new Set(selected);
    if (next.has(claimId)) next.delete(claimId);
    else next.add(claimId);
    setSelected(next);
    // On a saved map the selection is part of it, so it survives a reload too.
    // Claims that still have linked evidence stay selected until the next
    // re-check rebuilds the links from the current selection.
    if (map) {
      const withEvidence = map.claimIds.filter((id) => map.links.some((link) => link.claimId === id));
      const updated: PaperMap = { ...map, claimIds: [...new Set([...next, ...withEvidence])] };
      showMap(updated);
      saveEdit({ kind: "selection", claimIds: updated.claimIds }, updated);
    }
  }

  /** Saves one edit and returns the map as it now is in storage. */
  function saveEdit(edit: MapEdit, updated: PaperMap): PaperMap {
    // The edit is applied to the current saved map, not to this tab's
    // snapshot: a tab whose view is stale cannot overwrite another tab's
    // review or bring a link the other tab removed back.
    const stored = saveMap(updated, edit);
    setProblem(stored.problem ?? "");
    const refreshed = readMaps();
    if (refreshed.available) setSavedMaps(refreshed.maps);
    return stored.map;
  }

  async function buildOrRecheck() {
    if (!papers || !rootId || busy) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const seq = ++opSeq.current;
    setBusy(true);
    setProblem("");
    setStatus(map ? "Re-checking the collection for evidence…" : "Checking the selected claims against your papers…");
    try {
      const fresh = await readSearchPapers();
      if (controller.signal.aborted) return;
      const root = fresh.find((candidate) => candidate.id === rootId);
      if (!root) {
        setStatus("That paper is not ready in this browser any more.");
        return;
      }
      const textById = new Map(fresh.map((candidate) => [candidate.id, candidate.text]));
      const base: PaperMap = mapRef.current ?? {
        schemaVersion: 1,
        id: NEW_MAP_ID(),
        rootPaperId: root.id,
        rootTitle: root.title,
        claims,
        claimIds: [...selected],
        links: [],
        reviews: {},
        removed: [],
        failures: [],
        builtAt: new Date().toISOString(),
      };
      const target: PaperMap = { ...base, claimIds: [...selected] };

      const before = new Set(target.failures.map((failure) => `${failure.key}:${failure.reason}`));
      const rechecked = await recheckMap(target, {
        papers: fresh,
        textOf: (paperId) => Promise.resolve(textById.get(paperId) ?? null),
        judge: model ? (claim, passage, signal) => model.judge(claim, passage, signal) : null,
        signal: controller.signal,
        now: () => new Date(),
      });
      if (controller.signal.aborted) return;

      // Reconcile edits made while the re-check ran for this map: a link
      // removed in the meantime stays removed, and review choices are kept
      // by key — also for links that are absent this round, because their
      // claim is deselected right now. Nothing else changes.
      const rootInView = rootRef.current === root.id;
      const current = mapRef.current;
      const reconcilable = !!current && current.rootPaperId === target.rootPaperId;
      let result = rechecked;
      if (reconcilable && current) {
        const removedDuringRun = current.removed.filter((key) => !target.removed.includes(key));
        const links = rechecked.links.filter((link) => !removedDuringRun.includes(link.key));
        result = {
          ...rechecked,
          links,
          reviews: { ...rechecked.reviews, ...current.reviews },
          removed: [...new Set([...rechecked.removed, ...removedDuringRun])],
        };
      }

      const addedFailures = result.failures.filter((failure) => !before.has(`${failure.key}:${failure.reason}`)).length;
      // The re-check always updates the saved map for its root; the panel only
      // takes the result when the user is still looking at that root. What the
      // panel shows is the map as it is now in storage: its links carry the
      // removals, and its review choices come from the freshest tab.
      const stored = saveEdit({ kind: "replace" }, result);
      if (!rootInView) {
        setStatus("");
        return;
      }
      showMap(stored);
      setClaims(stored.claims);
      setSelected(new Set(stored.claimIds));
      setHiddenCount(addedFailures);
      const what = stored.links.length
        ? `${stored.links.length} evidence links for ${stored.claimIds.length} ${stored.claimIds.length === 1 ? "claim" : "claims"}.`
        : "No related papers were found for the selected claims.";
      setStatus(what + (model ? "" : " Keyword-only mode: matches are labelled Related, not judged."));
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem(error instanceof Error && error.name === "AbortError" ? "" : "The collection could not be re-checked. Try again.");
      }
    } finally {
      if (opSeq.current === seq) setBusy(false);
    }
  }

  function setReview(link: MapLink, choice: Review) {
    if (!map) return;
    const updated: PaperMap = { ...map, reviews: { ...map.reviews, [link.key]: choice } };
    showMap(updated);
    saveEdit({ kind: "review", key: link.key, choice }, updated);
    setStatus(choice === "agree" ? "You agree with this link." : "You disagree with this link.");
  }

  function removeLink(link: MapLink) {
    if (!map) return;
    const updated: PaperMap = {
      ...map,
      links: map.links.filter((candidate) => candidate.key !== link.key),
      removed: map.removed.includes(link.key) ? map.removed : [...map.removed, link.key],
    };
    showMap(updated);
    saveEdit({ kind: "remove", key: link.key }, updated);
    setStatus("Link removed. Find evidence will not add it back.");
  }

  if (opening) {
    return (
      <div data-testid="map-opening">
        <p className="muted">Opening your collection…</p>
      </div>
    );
  }

  if (papers && papers.length === 0) {
    return (
      <div data-testid="map-empty">
        <p className="muted">No processed papers are ready in this browser, so a map cannot start yet. Process a folder of PDFs above.</p>
      </div>
    );
  }

  const ready = papers ?? [];

  return (
    <div className="map" data-testid="map-panel">
      <label htmlFor="map-root">Start from a paper</label>
      <select
        id="map-root"
        data-testid="map-root-select"
        value={rootId}
        onChange={(event) => chooseRoot(event.target.value)}
      >
        <option value="">Choose a paper…</option>
        {ready.map((paper) => (
          <option key={paper.id} value={paper.id}>
            {paper.title}
          </option>
        ))}
      </select>

      {rootId ? (
        <fieldset className="claim-list" data-testid="claim-list">
          <legend>Claims from the abstract and introduction</legend>
          <p className="muted small">
            The first claims are preselected. Pick the claims to map; at most {MAX_OFFERED_CLAIMS} are offered.
            {model ? null : " Keyword-only mode: matches are labelled Related, not judged."}
          </p>
          {claims.length ? (
            claims.map((claim) => (
              <label key={claim.id} className="claim-option">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={selected.has(claim.id)}
                  onChange={() => toggleClaim(claim.id)}
                />{" "}
                {claim.text}
              </label>
            ))
          ) : (
            <p className="muted small">
              No claims were found in the abstract or introduction of this paper. The claims are offered only when its
              abstract or introduction can be identified in the text.
            </p>
          )}
        </fieldset>
      ) : null}

      {rootId ? (
        <div className="actions">
          <button
            type="button"
            className="primary"
            data-testid="map-build-button"
            onClick={() => void buildOrRecheck()}
            disabled={busy || selected.size === 0}
          >
            {map ? "Find evidence" : "Build evidence map"}
          </button>
        </div>
      ) : null}

      {busy ? <p role="status" data-testid="map-busy">{status}</p> : null}
      {!busy && status ? <p role="status" data-testid="map-status">{status}</p> : null}
      {problem ? (
        <p role="alert" className="problem" data-testid="map-problem">
          {problem}
        </p>
      ) : null}
      {map ? (
        <div data-testid="map-evidence">
          {hiddenCount !== null && hiddenCount > 0 ? (
            <p role="status" data-testid="map-hidden">
              {hiddenCount} {hiddenCount === 1 ? "link was" : "links were"} hidden: the model&apos;s quote was not found word for
              word in the saved paper text, so that judgment is not shown.
            </p>
          ) : null}
          {map.claimIds.map((claimId) => {
            const claim = claimOf(map, claimId);
            const links = map.links.filter((link) => link.claimId === claimId);
            if (!claim) return null;
            return (
              <div key={claimId} className="map-claim">
                <h3>{claim.text}</h3>
                {links.length === 0 ? (
                  <p className="muted small">No evidence linked for this claim yet. Find evidence can look again.</p>
                ) : (
                  <ul className="evidence-results">
                    {links.map((link) => {
                      const choice = map.reviews[link.key];
                      return (
                        <li key={link.key} data-testid="map-link" data-claim={link.claimId} data-source={link.paperId}>
                          <p>
                            <span
                              className="badge"
                              data-testid={link.kind === "judged" ? "link-relation" : "link-keyword"}
                            >
                              {link.kind === "judged" ? link.relation : RELATED_LABEL}
                            </span>{" "}
                            <strong>{link.title}</strong>
                          </p>
                          {link.kind === "judged" ? (
                            <>
                              <blockquote data-testid="link-quote">{link.quote}</blockquote>
                              <p className="muted small">Model reason: {link.reason}</p>
                            </>
                          ) : (
                            <p className="muted small">{link.passage}</p>
                          )}
                          <p className="review-state" data-testid="review-state">
                            {choice === "agree" ? "You agree with this link." : choice === "disagree" ? "You disagree with this link." : ""}
                          </p>
                          <div className="review-actions">
                            <button
                              type="button"
                              aria-pressed={choice === "agree"}
                              aria-label={`Agree with the link to ${link.title}`}
                              onClick={() => setReview(link, "agree")}
                            >
                              Agree
                            </button>
                            <button
                              type="button"
                              aria-pressed={choice === "disagree"}
                              aria-label={`Disagree with the link to ${link.title}`}
                              onClick={() => setReview(link, "disagree")}
                            >
                              Disagree
                            </button>
                            <button
                              type="button"
                              aria-label={`Remove the link to ${link.title}`}
                              onClick={() => removeLink(link)}
                            >
                              Remove link
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
