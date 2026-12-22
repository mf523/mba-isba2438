"use client";

import { useEffect, useRef, useState } from "react";
import { extractClaims, MAX_OFFERED_CLAIMS } from "../lib/collection/claims";
import { readSearchPapers } from "../lib/collection/search-papers";
import type { Claim } from "../lib/collection/records";
import type { LocalJudge } from "../lib/model/client";
import { RELATED_LABEL, type SearchPaper } from "../lib/model/discovery";
import { PRESELECTED_CLAIMS, recheckMap, type MapLink, type PaperMap, type Review } from "../lib/map/map";
import { NEW_MAP_ID, readMaps, writeMaps } from "../lib/map/store";

/**
 * Build a map from one processed paper (Linear LRR-5): select its claims from
 * the abstract and introduction, build evidence links against the other
 * papers, review them (Agree, Disagree, Remove link) and re-check the
 * collection for newly added papers. Everything is chosen, judged and kept in
 * this browser.
 */

type Status = string;

function claimOf(map: PaperMap, claimId: string): Claim | undefined {
  return map.claims.find((claim) => claim.id === claimId);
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

  function chooseRoot(nextId: string) {
    active.current?.abort();
    setStatus("");
    setHiddenCount(null);
    setProblem("");
    setRootId(nextId);
    if (!nextId || !papers) return;
    const stored = savedMaps.find((candidate) => candidate.rootPaperId === nextId);
    if (stored) {
      setClaims(stored.claims);
      setSelected(new Set(stored.claimIds));
      setMap(stored);
      return;
    }
    const paper = papers.find((candidate) => candidate.id === nextId);
    const offered = paper ? extractClaims(paper.text) : [];
    setClaims(offered);
    setSelected(new Set(offered.slice(0, PRESELECTED_CLAIMS).map((claim) => claim.id)));
    setMap(null);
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
      setMap(updated);
      replaceSaved(updated);
    }
  }

  function replaceSaved(updated: PaperMap) {
    const others = savedMaps.filter((candidate) => candidate.rootPaperId !== updated.rootPaperId);
    const next = [...others, updated];
    setSavedMaps(next);
    const failure = writeMaps(next);
    setProblem(failure ?? "");
  }

  async function buildOrRecheck() {
    if (!papers || !rootId || busy) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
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
      const base: PaperMap = map ?? {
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

      const addedFailures = rechecked.failures.filter((failure) => !before.has(`${failure.key}:${failure.reason}`)).length;
      setMap(rechecked);
      setClaims(rechecked.claims);
      setSelected(new Set(rechecked.claimIds));
      replaceSaved(rechecked);
      setHiddenCount(addedFailures);
      const what = rechecked.links.length
        ? `${rechecked.links.length} evidence links for ${rechecked.claimIds.length} ${rechecked.claimIds.length === 1 ? "claim" : "claims"}.`
        : "No related papers were found for the selected claims.";
      setStatus(what + (model ? "" : " Keyword-only mode: matches are labelled Related, not judged."));
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem(error instanceof Error && error.name === "AbortError" ? "" : "The collection could not be re-checked. Try again.");
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function setReview(link: MapLink, choice: Review) {
    if (!map || busy) return;
    const updated: PaperMap = { ...map, reviews: { ...map.reviews, [link.key]: choice } };
    setMap(updated);
    replaceSaved(updated);
    setStatus(choice === "agree" ? "You agree with this link." : "You disagree with this link.");
  }

  function removeLink(link: MapLink) {
    if (!map) return;
    const updated: PaperMap = {
      ...map,
      links: map.links.filter((candidate) => candidate.key !== link.key),
      removed: map.removed.includes(link.key) ? map.removed : [...map.removed, link.key],
    };
    setMap(updated);
    replaceSaved(updated);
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
                  checked={selected.has(claim.id)}
                  onChange={() => toggleClaim(claim.id)}
                />{" "}
                {claim.text}
              </label>
            ))
          ) : (
            <p className="muted small">No claims were found in the abstract or introduction of this paper.</p>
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
          {hiddenCount && hiddenCount > 0 ? (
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
