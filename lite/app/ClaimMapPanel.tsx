"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { onChange, type Change } from "../lib/changes";
import { claimLength, MAX_CLAIM_CHARACTERS, sameClaim } from "../lib/claim-text";
import { readPaperIds, readSearchPapers } from "../lib/collection/search-papers";
import {
  clearAutoDraft,
  deleteSavedDraft,
  readDrafts,
  saveSavedDraft,
  writeAutoDraft,
  type SavedDraft,
} from "../lib/drafts/store";
import type { LocalJudge } from "../lib/model/client";
import { RELATED_LABEL } from "../lib/model/discovery";
import { buildClaimMap, claimOf, mergeClaimEdits, verifyClaimMap, type ClaimMap } from "../lib/map/claim-map";
import { readClaimMaps, saveClaimMap, withClaimMapEdits } from "../lib/map/claim-store";
import { asSaved, isFromPaper, missingPapers, showsOtherJudgments, splitKey, withoutPaper } from "../lib/map/content";
import { currentWorkspace, followPaperDeletion, openedAfter } from "../lib/map/manage";
import type { MapLink, Review } from "../lib/map/map";
import {
  changedSince,
  CHECK_STOPPED,
  editsOn,
  leftOutNote,
  leftOutOf,
  LINK_CHANGED,
  LINK_GONE,
  MAP_GONE,
  removalsFor,
  savedUnder,
  STOPPED_BY_OPENING,
  stopNote,
  withoutWaiting,
  withPendingEdit,
  type LinkEdit,
} from "../lib/map/store";
import LinkEvidence from "./LinkEvidence";
import MissingPapers from "./MissingPapers";

/**
 * Build a map from a claim of the user's own (Linear LRR-6, lite PRD L-5).
 *
 * - The claim is written in the browser and kept as an auto-draft, so a
 *   reload brings it back; the user can clear it on purpose.
 * - **Save draft** adds the claim to a saved list that can be reused and
 *   deleted; the same claim is never saved twice.
 * - The evidence comes from the papers of the local collection, under the
 *   same rules as the map built from a paper: a judged link is shown only
 *   when its quote is found word for word in the stored text, keyword-only
 *   matches are labelled "Related, not judged", and the review choices are
 *   kept across reloads and re-checks.
 * - The map belongs to the claim it was built from: changing the claim
 *   cancels the running check, clears what the page says about it, and drops
 *   the result of a check that answers late.
 * - A map from a file (Linear LRR-7) can be opened without its papers: its
 *   quotes are shown as the file holds them, and Find evidence is off until the
 *   papers are in the collection. A paper or a map that is deleted is gone from
 *   here at once.
 */

type Status = string;

/** The message for a claim that is longer than the limit. */
function tooLong(length: number): string {
  return `Your claim is ${length} characters. A claim can be at most ${MAX_CLAIM_CHARACTERS} characters.`;
}

/** The complaint about a claim, or an empty string when the claim can be used. */
function complaint(text: string): string {
  const length = claimLength(text);
  if (!length) return "";
  return length > MAX_CLAIM_CHARACTERS ? tooLong(length) : "";
}

export default function ClaimMapPanel({ model }: { model: LocalJudge | null }) {
  const [claim, setClaim] = useState("");
  const [saved, setSaved] = useState<SavedDraft[]>([]);
  const [notice, setNotice] = useState<Status>("");
  const [error, setError] = useState<Status>("");
  const [status, setStatus] = useState<Status>("");
  const [problem, setProblem] = useState<Status>("");
  // The complaint about a map that could not be verified is its own: it says
  // that the quotes of the map could not be checked, and it goes when a later
  // check succeeds or the claim changes.
  const [verifyProblem, setVerifyProblem] = useState<Status>("");
  // The drafts have a store of their own, so they have a problem of their
  // own: a complaint about the drafts is not cleared by a map that works.
  const [draftProblem, setDraftProblem] = useState<Status>("");
  const [map, setMap] = useState<ClaimMap | null>(null);
  const [hiddenCount, setHiddenCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  // Each operation that can own `busy` takes a sequence number; only the one
  // that still owns the panel clears the controls, and only the one that still
  // owns the panel may show its result.
  const opSeq = useRef(0);
  // The map the panel shows, and the claim it belongs to. The map is kept
  // while the claim in the field changes, so the claim it was built for comes
  // back when the user writes it again.
  const mapRef = useRef<ClaimMap | null>(null);
  // Set while the map on the screen is a check's result that the browser
  // refused to save: it can have links and judgments that the saved map never
  // had. `saved` is the saved map that check began with.
  const unsaved = useRef<{ saved: ClaimMap | null } | null>(null);
  // The choices made here that the browser refused to save. They are on the
  // screen, and stay there when the saved map is read again after a refusal.
  const pendingEdits = useRef<LinkEdit[]>([]);
  // The claim whose saved map is being verified. The verification is dropped
  // when the claim changes, and it is started again when that claim is
  // written once more, so its map comes back with it.
  const verifying = useRef<string | null>(null);
  // The claim whose saved map is being read and verified right now.
  const opening = useRef<string | null>(null);
  // What the page has to say when that map is shown. More messages can arrive before that, as when a
  // file replaces the map (it is deleted, then opened), and must not drop it.
  const unsaid = useRef("");
  // The papers that are ready, once they are known: a map from a file may need others.
  const [ready, setReady] = useState<readonly { id: string }[] | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  /** Shows a map on the page and remembers which claim it belongs to. */
  const showMap = useCallback((next: ClaimMap | null) => {
    mapRef.current = next;
    setMap(next);
  }, []);

  /**
   * Cancels the check that is running and drops its result: the claim it was
   * for is not the claim in the field any more. The controls come back at
   * once, and the page no longer says what the cancelled check found.
   */
  function cancelRunning() {
    active.current?.abort();
    active.current = null;
    // The operation that owned `busy` no longer does, and its answer is
    // dropped when it arrives.
    opSeq.current += 1;
    opening.current = null;
    unsaid.current = "";
    setBusy(false);
    setStatus("");
  }

  /**
   * Cancels as above, because another map is shown now. If a check was running, the page says `note`.
   * If one was stopped just before and its note is not shown yet, that note is kept.
   */
  function cancelForOtherMap(note: string) {
    const toSay = active.current ? note : unsaid.current;
    cancelRunning();
    unsaid.current = toSay;
    setStatus(toSay);
  }

  /**
   * Shows the map already saved for a claim, with its quotes checked against
   * the stored text. A link whose quote is gone is hidden and the verified map
   * is saved, so the hidden link does not come back with the next review.
   * `again` is for a map that was on the screen already and is read again
   * because another tab changed it: the page says so (`note`), and keeps the
   * choices that the saved map does not have.
   */
  const showSavedMap = useCallback(async (text: string, again: { note: string; edits: readonly LinkEdit[] } | null = null) => {
    const seq = ++opSeq.current;
    const id = claimOf(text).id;
    verifying.current = id;
    opening.current = null;
    if (again) unsaid.current = again.note;
    setVerifyProblem("");
    const workspace = currentWorkspace();
    const stored = readClaimMaps();
    const found = stored.maps.find((candidate) => candidate.claimId === id);
    if (!found) {
      // There is no saved map for this claim. The map on the screen is the one
      // for this claim when it could not be written to storage, so it is kept:
      // a workspace that cannot be opened does not undo a removal or a review.
      const own = mapRef.current;
      if (own && own.claimId === id) showMap(own);
      else showMap(null);
      setHiddenCount(null);
      unsaid.current = "";
      return;
    }
    opening.current = text;
    try {
      const fresh = await readSearchPapers();
      if (opSeq.current !== seq) return;
      setReady(fresh);
      const textById = new Map(fresh.map((candidate) => [candidate.id, candidate.text]));
      const verified = await verifyClaimMap(found, (paperId) => Promise.resolve(textById.get(paperId) ?? null));
      if (opSeq.current !== seq) return;
      let shown = verified.map;
      if (verified.hidden > 0 || verified.restored > 0) {
        // The hidden link must not come back, and a quote that a map file had
        // withheld is kept once it is back: the verified map is saved, and
        // what the page shows is the verified map even when the save fails.
        const saved = saveClaimMap(verified.map, { kind: "replace", base: found, workspace });
        if (saved.problem) setProblem(saved.problem);
        shown = saved.map;
      }
      unsaved.current = null;
      pendingEdits.current = again ? editsOn(shown, again.edits) : [];
      showMap(withClaimMapEdits(shown, pendingEdits.current));
      setHiddenCount(verified.hidden);
      if (again) setStatus(again.note);
    } catch {
      if (opSeq.current !== seq) return;
      // The papers cannot be read, so the quotes cannot be checked. No map is
      // shown: a quote that cannot be checked is never shown.
      showMap(null);
      setHiddenCount(null);
      setVerifyProblem("The saved papers could not be opened, so this map was not verified. Try again.");
      if (again) setStatus(again.note);
    } finally {
      if (opSeq.current === seq) {
        opening.current = null;
        unsaid.current = "";
      }
    }
  }, [showMap]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // The drafts are read from storage when the panel opens, not while it
      // renders: the server has no browser storage to read.
      const drafts = await Promise.resolve(readDrafts());
      if (cancelled) return;
      setSaved(drafts.state.saved);
      if (drafts.recovered) setNotice(drafts.reason);
      else if (!drafts.ok && drafts.reason) setDraftProblem(drafts.reason);
      if (drafts.state.auto) {
        setClaim(drafts.state.auto);
        // The map already built for this claim is shown again, with its quotes
        // checked against the text that is stored now.
        void showSavedMap(drafts.state.auto);
      }
      const stored = readClaimMaps();
      if (!stored.available) {
        setProblem(
          "Your saved Lite data could not be opened, so claim maps are not kept in this browser. You can still build a map now.",
        );
      }
    })();
    return () => {
      cancelled = true;
      // Nothing that is still running may save a map once the panel is gone:
      // the user may have deleted all data.
      active.current?.abort();
      opSeq.current += 1;
    };
  }, [showSavedMap]);

  /**
   * Shows a saved map and puts its claim in the field. The claim the user was
   * writing stays in this browser as the auto-draft until they write again.
   */
  function openMap(saved: ClaimMap) {
    cancelForOtherMap(STOPPED_BY_OPENING);
    setClaim(saved.claimText);
    setError("");
    setProblem("");
    setVerifyProblem("");
    setHiddenCount(null);
    const draft = readDrafts().state.auto;
    setNotice(
      draft && !sameClaim(draft, saved.claimText)
        ? "The claim you were writing is still your draft: reload the page to go back to it. Writing in the field now replaces it."
        : "",
    );
    if (mapRef.current && mapRef.current.claimId !== saved.claimId) showMap(null);
    void showSavedMap(saved.claimText);
    panel.current?.scrollIntoView({ block: "start" });
    panel.current?.focus({ preventScroll: true });
  }

  /** Follows what was opened or deleted elsewhere on the page, or deleted in another tab. */
  const followChange = useEffectEvent((change: Change) => {
    const id = claimOf(claim).id;
    if (change.kind === "open-map" && !isFromPaper(change.map)) {
      openMap(change.map);
    } else if (change.kind === "map-deleted" && change.claimId !== null) {
      // Also a map that is only remembered for its claim must not come back.
      if (mapRef.current?.claimId === change.claimId) {
        showMap(null);
        pendingEdits.current = [];
      }
      if (change.claimId !== id) return;
      setHiddenCount(null);
      // A map that was replaced by one from a file is shown as it is now.
      if (readClaimMaps().maps.some((candidate) => candidate.claimId === id)) {
        cancelForOtherMap(MAP_GONE);
        void showSavedMap(claim);
      } else {
        cancelRunning();
        setStatus("This map was deleted.");
      }
    } else if (change.kind === "paper-deleted") {
      setReady((current) => current && current.filter((paper) => paper.id !== change.paperId));
      const followed = followPaperDeletion(change.paperId, change.opened);
      const reopen = opening.current;
      // Not `busy`, which is what was drawn last: a message just before this one can have stopped the check.
      if (active.current) {
        cancelRunning();
        setStatus("A paper was deleted, so the check was stopped. You can start it again.");
      }
      if (mapRef.current && !openedAfter(mapRef.current, change.opened)) {
        mapRef.current = withoutPaper(mapRef.current, change.paperId);
        setMap((shown) => shown && mapRef.current);
      }
      // The saved map is read again once it no longer holds the paper's links.
      if (reopen !== null) {
        const seq = ++opSeq.current;
        opening.current = reopen;
        void followed.then(() => {
          if (opSeq.current === seq) void showSavedMap(reopen);
        });
      }
    } else if (change.kind === "papers-changed") {
      const wasMissing = map && ready ? missingPapers(map, ready).length : 0;
      setReady(change.ready);
      // A map from a file may have found its papers: its quotes can be checked now.
      if (opening.current !== null || wasMissing) void showSavedMap(opening.current ?? claim);
    }
  });

  useEffect(() => onChange((change) => followChange(change)), []);

  /** The claim as it is written: the auto-draft keeps it, and a rejected claim never replaces a valid one. */
  function changeClaim(next: string) {
    // The claim in the field is the claim the panel works on: a check that is
    // running for the old claim is cancelled and its answer is dropped.
    cancelRunning();
    setClaim(next);
    const complaintText = complaint(next);
    setError(complaintText);
    setNotice("");
    setVerifyProblem("");
    if (!complaintText) {
      const written = writeAutoDraft(next);
      if (written.recovered) setNotice(written.reason);
      else if (!written.ok && written.reason) setDraftProblem(written.reason);
      else setDraftProblem("");
    }
    // The map belongs to the claim it was built from.
    const id = claimOf(next).id;
    const current = mapRef.current;
    if (!current || current.claimId === id) setMap(current);
    else setMap(null);
    setHiddenCount(null);
    // The saved map of the claim that was being verified comes back when that
    // claim is written once more: the verification was dropped with the
    // claim, and the map of that claim belongs to it.
    if (verifying.current === id && !(current && current.claimId === id)) {
      void showSavedMap(next);
    }
  }

  function saveDraft() {
    const result = saveSavedDraft(claim);
    setSaved(result.state.saved);
    if (result.recovered) setNotice(result.reason);
    else if (!result.ok) setDraftProblem(result.reason);
    else {
      setDraftProblem("");
      if (result.duplicate) setNotice(result.reason);
      else setNotice("Draft saved. You can reuse it at any time.");
    }
  }

  function removeDraft(id: string) {
    const result = deleteSavedDraft(id);
    setSaved(result.state.saved);
    if (result.recovered) setNotice(result.reason);
    else if (!result.ok) setDraftProblem(result.reason);
    else {
      setDraftProblem("");
      setNotice("Draft deleted.");
    }
  }

  function reuseDraft(draft: SavedDraft) {
    cancelRunning();
    setClaim(draft.text);
    setError(complaint(draft.text));
    setHiddenCount(null);
    setVerifyProblem("");
    // The map on the screen belongs to another claim: it is cleared before the
    // check starts, so it is never shown under this claim, not even while the
    // saved map of this claim is still being verified.
    const current = mapRef.current;
    if (current && current.claimId !== claimOf(draft.text).id) showMap(null);
    const written = writeAutoDraft(draft.text);
    if (written.recovered) setNotice(written.reason);
    else if (!written.ok && written.reason) setDraftProblem(written.reason);
    else setDraftProblem("");
    void showSavedMap(draft.text);
  }

  function clearDraft() {
    cancelRunning();
    const result = clearAutoDraft();
    setClaim("");
    setError("");
    showMap(null);
    setHiddenCount(null);
    setVerifyProblem("");
    if (result.recovered) setNotice(result.reason);
    else if (!result.ok) setDraftProblem(result.reason);
    else {
      setDraftProblem("");
      setNotice("The claim draft was cleared. Your saved drafts are kept.");
    }
  }

  async function build() {
    const text = claim.trim();
    const complaintText = complaint(text);
    if (!text) {
      setError("Write a claim of your own first.");
      return;
    }
    if (complaintText) {
      setError(complaintText);
      return;
    }
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const seq = ++opSeq.current;
    // What is saved now. If that is deleted or replaced before the check is over, its result is not saved.
    const workspace = currentWorkspace();
    const savedAtStart = readClaimMaps().maps.find((candidate) => candidate.claimId === claimOf(text).id) ?? null;
    opening.current = null;
    unsaid.current = "";
    setBusy(true);
    setProblem("");
    setVerifyProblem("");
    setNotice("");
    setStatus(map ? "Re-checking the collection for evidence…" : "Checking your claim against your papers…");
    try {
      const fresh = await readSearchPapers();
      if (controller.signal.aborted || opSeq.current !== seq) return;
      if (fresh.length === 0) {
        setStatus("No processed papers are ready in this browser, so a map cannot start yet.");
        return;
      }
      setReady(fresh);
      const textById = new Map(fresh.map((candidate) => [candidate.id, candidate.text]));
      // What this check builds on is the claim map as it is saved in storage
      // right now, reviews and removals included: another tab's edits since
      // this tab's last read are already in it. This tab's own map is the
      // fallback, for when storage cannot be read: the removals and the
      // review choices on the page are then kept.
      const stored = readClaimMaps();
      const id = claimOf(text).id;
      const savedNow = stored.maps.find((candidate) => candidate.claimId === id) ?? null;
      const stop = stopNote({ base: savedAtStart, workspace }, savedNow);
      if (stop) {
        setStatus("");
        setProblem(stop);
        return;
      }
      const own = mapRef.current;
      // The choices that wait to be saved are not on it, but for the removals:
      // the save below adds them to the result, if their links still say there
      // what the user saw.
      const waitingFor = () => pendingEdits.current.filter((edit) => splitKey(edit.key)?.claimId === id);
      const earlier = savedNow
        ? withClaimMapEdits(savedNow, removalsFor(savedNow, waitingFor()))
        : own && own.claimId === id ? withoutWaiting(own, waitingFor().filter(({ kind }) => kind === "review")) : null;
      const before = new Set((earlier?.failures ?? []).map((failure) => `${failure.key}:${failure.reason}`));
      const result = await buildClaimMap(claimOf(text), {
        papers: fresh,
        textOf: (paperId) => Promise.resolve(textById.get(paperId) ?? null),
        judge: model ? (claimText, passage, signal) => model.judge(claimText, passage, signal) : null,
        signal: controller.signal,
        now: () => new Date(),
        earlier,
      });
      // A paper deleted while the check ran (in another tab, too) must not come
      // back into the map with its links.
      const kept = await readPaperIds();
      if (controller.signal.aborted || opSeq.current !== seq) return;
      const checked = fresh.reduce(
        (current, paper) => (kept.has(paper.id) ? current : withoutPaper(current, paper.id) ?? current),
        result,
      );
      // Reconcile the edits the user made while the check ran: a link removed
      // in the meantime stays removed, and review choices are kept by key.
      // The map on the screen is the one that holds those edits, so they are
      // merged into the result of this check. The choices that the browser
      // refused to save go with the result (`waiting`): they count only on the
      // judgment the user saw, and only when no other tab overruled them.
      const current = mapRef.current;
      const waiting = waitingFor();
      const reconciled = current && current.claimId === id ? mergeClaimEdits(checked, withoutWaiting(current, waiting)) : checked;
      const saved = saveClaimMap(reconciled, { kind: "replace", base: savedNow, workspace, waiting });
      if (saved.problem) setProblem(saved.problem);
      // What the page shows is the map it verified with the edits the user
      // made, also when the map could not be written.
      const shown = saved.map;
      const leftOut = leftOutOf(shown, waiting);
      unsaved.current = saved.problem ? { saved: savedNow } : null;
      pendingEdits.current = saved.problem ? waiting.filter((edit) => !leftOut.includes(edit)) : [];
      showMap(shown);
      // The judgments that were suppressed in this round are reported, so the
      // failure is diagnosable instead of silently missing.
      const addedFailures = shown.failures.filter((failure) => !before.has(`${failure.key}:${failure.reason}`)).length;
      setHiddenCount(addedFailures);
      const what = shown.links.length
        ? `${shown.links.length} evidence links for your claim.`
        : "No related papers were found for your claim.";
      setStatus(what + leftOutNote(leftOut.length) + (model ? "" : " Keyword-only mode: matches are labelled Related, not judged."));
    } catch {
      if (!controller.signal.aborted && opSeq.current === seq) setProblem("The collection could not be checked. Try again.");
    } finally {
      if (opSeq.current === seq) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  /**
   * Saves a review or a removal and shows the map with it. What the page shows
   * is the map it verified: a link whose quote was hidden never comes back, not
   * even when the save failed. False when nothing is saved, because another tab
   * has taken the link off the map, which the page then stops showing, or has
   * put another judgment in its place: the saved map is then opened again.
   */
  function saveLinkEdit(edit: LinkEdit, updated: ClaimMap): boolean {
    const saved = saveClaimMap(updated, edit);
    const refused = saved.gone || saved.changed;
    // What the user chose on is this tab's own check, which was not saved, and
    // nothing happened to the link on the saved map since: the choice waits for
    // the next check. Else another tab changed the link.
    const onlyHere = !!unsaved.current && !changedSince(unsaved.current.saved, saved.map, edit.key);
    if (refused && !onlyHere) {
      const note = saved.changed ? LINK_CHANGED : LINK_GONE;
      // Also when this page has something the saved map has not: the saved map
      // is what the user chooses on now.
      if (saved.changed || unsaved.current || pendingEdits.current.length || showsOtherJudgments(updated, saved.map)) {
        cancelRunning();
        showMap(null);
        void showSavedMap(claim, { note: busy ? `${note} ${CHECK_STOPPED}` : note, edits: pendingEdits.current });
      } else {
        showMap(asSaved(updated, saved.map));
        setStatus(note);
      }
      return false;
    }
    const { maps, available } = readClaimMaps();
    const inStorage = maps.find((candidate) => candidate.claimId === updated.claimId);
    const pending = available ? { ...edit, was: savedUnder(inStorage, edit.key) } : edit;
    pendingEdits.current = withPendingEdit(pendingEdits.current, pending, !refused && !saved.problem);
    if (refused) setProblem("This map could not be saved, so your choice is kept only on this page. Use Find evidence to save the map again.");
    else if (saved.problem) setProblem(saved.problem);
    // A map that was not in storage at all is saved as it is on the screen.
    else if (saved.map === updated) unsaved.current = null;
    showMap(updated);
    return true;
  }

  function setReview(link: MapLink, choice: Review) {
    if (!map) return;
    const updated: ClaimMap = { ...map, reviews: { ...map.reviews, [link.key]: choice } };
    if (!saveLinkEdit({ kind: "review", key: link.key, choice, seen: link }, updated)) return;
    setStatus(choice === "agree" ? "You agree with this link." : "You disagree with this link.");
  }

  function removeLink(link: MapLink) {
    if (!map) return;
    const updated: ClaimMap = {
      ...map,
      links: map.links.filter((candidate) => candidate.key !== link.key),
      removed: map.removed.includes(link.key) ? map.removed : [...map.removed, link.key],
    };
    if (!saveLinkEdit({ kind: "remove", key: link.key, seen: link }, updated)) return;
    setStatus("Link removed. Find evidence will not add it back.");
  }

  const length = claimLength(claim);
  const tooLongClaim = length > MAX_CLAIM_CHARACTERS;
  const canUse = length > 0 && !tooLongClaim;
  const missing = map && ready ? missingPapers(map, ready) : [];

  return (
    <div className="claim-map" data-testid="claim-map-panel" ref={panel} tabIndex={-1}>
      <label htmlFor="claim-input">Your claim</label>
      <textarea
        id="claim-input"
        data-testid="claim-input"
        rows={3}
        value={claim}
        onChange={(event) => changeClaim(event.target.value)}
        aria-describedby="claim-counter"
        aria-invalid={tooLongClaim || undefined}
      />
      <p id="claim-counter" className="muted small" data-testid="claim-counter">
        {length} / {MAX_CLAIM_CHARACTERS} characters
      </p>
      {error ? (
        <p role="alert" className="problem" data-testid="claim-error">
          {error}
        </p>
      ) : null}

      <div className="actions">
        <button type="button" data-testid="claim-save-button" onClick={saveDraft} disabled={!canUse || busy}>
          Save draft
        </button>
        <button type="button" data-testid="claim-clear-button" onClick={clearDraft} disabled={busy}>
          Clear draft
        </button>
        <button
          type="button"
          className="primary"
          data-testid="claim-build-button"
          onClick={() => void build()}
          disabled={!canUse || busy || missing.length > 0}
          aria-describedby={missing.length > 0 ? "claim-map-missing" : undefined}
        >
          {map ? "Find evidence" : "Build evidence map"}
        </button>
      </div>

      {busy ? <p role="status" data-testid="claim-busy">{status}</p> : null}
      {!busy && status ? <p role="status" data-testid="claim-status">{status}</p> : null}
      {notice ? (
        <p role="status" className="muted small" data-testid="draft-notice">
          {notice}
        </p>
      ) : null}
      {problem || verifyProblem ? (
        <p role="alert" className="problem" data-testid="claim-problem">
          {[problem, verifyProblem].filter(Boolean).join(" ")}
        </p>
      ) : null}
      {draftProblem ? (
        <p role="alert" className="problem" data-testid="draft-problem">
          {draftProblem}
        </p>
      ) : null}

      <section aria-labelledby="saved-drafts-heading" className="saved-drafts">
        <h3 id="saved-drafts-heading">Saved drafts</h3>
        {saved.length === 0 ? (
          <p className="muted small" data-testid="drafts-empty">
            No saved drafts yet. Save the claim above to keep it for later.
          </p>
        ) : (
          <ul data-testid="saved-drafts">
            {saved.map((draft) => (
              <li key={draft.id} data-testid="saved-draft">
                <p className="draft-text">{draft.text}</p>
                <div className="review-actions">
                  <button type="button" data-testid="draft-use-button" onClick={() => reuseDraft(draft)} disabled={busy}>
                    Use this draft
                  </button>
                  <button
                    type="button"
                    data-testid="draft-delete-button"
                    aria-label={`Delete the saved draft ${draft.text}`}
                    onClick={() => removeDraft(draft.id)}
                    disabled={busy}
                  >
                    Delete draft
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {map ? (
        <div data-testid="claim-map-evidence">
          {hiddenCount !== null && hiddenCount > 0 ? (
            <p role="status" data-testid="claim-map-hidden">
              {hiddenCount} {hiddenCount === 1 ? "link was" : "links were"} hidden: the model&apos;s quote was not found word for
              word in the saved paper text, so that judgment is not shown.
            </p>
          ) : null}
          <MissingPapers id="claim-map-missing" missing={missing} rootId={null} />
          {map.links.length === 0 ? (
            <p className="muted small" data-testid="claim-map-empty">
              No evidence linked for your claim yet. Find evidence can look again.
            </p>
          ) : (
            <ul className="evidence-results">
              {map.links.map((link) => {
                const choice = map.reviews[link.key];
                return (
                  <li key={link.key} data-testid="claim-map-link" data-source={link.paperId}>
                    <p>
                      <span className="badge" data-testid={link.kind === "judged" ? "link-relation" : "link-keyword"}>
                        {link.kind === "judged" ? link.relation : RELATED_LABEL}
                      </span>{" "}
                      <strong>{link.title}</strong>
                    </p>
                    <LinkEvidence link={link} paperMissing={missing.some((paper) => paper.id === link.paperId)} />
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
      ) : null}
    </div>
  );
}
