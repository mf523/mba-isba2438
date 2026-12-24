"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { announce, onChange, type Change } from "../lib/changes";
import { claimsForPaper, MAX_OFFERED_CLAIMS } from "../lib/collection/claims";
import { readPaperIds, readSearchPapers } from "../lib/collection/search-papers";
import type { Claim } from "../lib/collection/records";
import type { LocalJudge } from "../lib/model/client";
import { RELATED_LABEL, type SearchPaper } from "../lib/model/discovery";
import { asSaved, isFromPaper, mapTitle, missingPapers, showsOtherJudgments, withoutClaim, withoutPaper } from "../lib/map/content";
import { currentWorkspace, findPapersOfMaps, followPaperDeletion, openedAfter } from "../lib/map/manage";
import { PRESELECTED_CLAIMS, recheckMap, verifySavedMap, type MapLink, type PaperMap, type Review } from "../lib/map/map";
import {
  changedSince,
  CHECK_STOPPED,
  claimsToCheck,
  editsFor,
  editsOn,
  leftOutNote,
  leftOutOf,
  LINK_CHANGED,
  LINK_GONE,
  linkEdits,
  MAP_GONE,
  NEW_MAP_ID,
  readMaps,
  removalsFor,
  savedUnder,
  saveMap,
  STOPPED_BY_OPENING,
  stopNote,
  withEdits,
  withoutWaiting,
  withPendingEdit,
  type MapEdit,
  type MapSave,
} from "../lib/map/store";
import LinkEvidence from "./LinkEvidence";
import MissingPapers from "./MissingPapers";
import { useSavedMaps } from "./useSavedMaps";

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
 *   claims, reviews and removals kept in storage, before and after they run.
 * - A map from a file (Linear LRR-7) can be opened without its papers. Its
 *   quotes are shown as the file holds them, and Find evidence is off until the
 *   papers are in the collection; they are recognised by their contents.
 * - A paper or a map deleted on this page or in another tab is gone from here
 *   at once, and a check that was using it is stopped.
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
      return (
        paper.id === other.id &&
        paper.title === other.title &&
        paper.text === other.text &&
        // A paper that is processed again (fixing a file, say) can gain claims
        // that were never stored for it, so they are part of the comparison.
        sameClaims(paper, other)
      );
    })
  );
}

function sameClaims(a: SearchPaper, b: SearchPaper): boolean {
  const left = a.claims ?? [];
  const right = b.claims ?? [];
  if (left.length !== right.length) return false;
  return left.every((claim, i) => claim.id === right[i]?.id && claim.text === right[i]?.text);
}

export default function MapPanel({ model }: { model: LocalJudge | null }) {
  const [papers, setPapers] = useState<SearchPaper[] | null>(null);
  const [opening, setOpening] = useState(true);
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
  const papersRef = useRef<SearchPaper[] | null>(null);
  // The saved map that is on the screen or being verified for it.
  const openId = useRef<string | null>(null);
  const running = useRef<"build" | "verify" | null>(null);
  // What the page has to say when the saved map is shown again: the note of the verification that is
  // running, or that the last check was refused because its map is gone, which a message from the other
  // tab follows. More messages can arrive before that, as when a file replaces the map (it is deleted,
  // then opened), and must not drop it.
  const unsaid = useRef("");
  // What the user did here that the saved map does not have: a choice the browser refused to save, an
  // untick that waits for the next check, a tick made before there was a saved map. Anything else this
  // tab shows may be out of date, so a check takes only these from it.
  const pendingEdits = useRef<MapEdit[]>([]);
  // Set while the map on the screen is a check's result that the browser refused to save: it can have
  // links and judgments that the saved map never had. `saved` is the saved map that check began with.
  const unsaved = useRef<{ saved: PaperMap | null } | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const saved = useSavedMaps();

  useEffect(
    () => () => {
      // Nothing that is still running may save a map once the panel is gone:
      // the user may have deleted all data.
      active.current?.abort();
      opSeq.current += 1;
    },
    [],
  );

  /**
   * Takes the papers as they are in the collection now. A map from a file may
   * find papers it was missing: they get their ids in this collection, and the
   * map on the screen is shown again with its quotes checked.
   */
  function takePapers(found: SearchPaper[]) {
    const before = papersRef.current;
    if (before && samePapers(before, found)) return;
    papersRef.current = found;
    setPapers(found);
    // A problem here is a workspace that cannot be opened, which the page already shows.
    findPapersOfMaps(found);
    const stored = openId.current ? readMaps().maps.find((candidate) => candidate.id === openId.current) : undefined;
    if (stored) {
      const shown = mapRef.current;
      const foundMore = !!shown && missingPapers(stored, found).length < missingPapers(shown, before ?? []).length;
      if (stored.rootPaperId !== rootRef.current || foundMore) chooseRoot(stored.rootPaperId, saying(noteOfVerification()));
    }
    announce({ kind: "papers-changed", ready: found.map((paper) => ({ id: paper.id })) });
  }

  const noteOfVerification = () => (running.current === "verify" ? unsaid.current : "");
  /** For `chooseRoot`: a map that is not the one the user worked on takes no choices from this page. */
  const saying = (note: string) => (note ? { note, edits: [] } : null);

  /** Follows what was opened or deleted elsewhere on the page, or deleted in another tab. */
  function follow(change: Change) {
    if (change.kind === "open-map" && isFromPaper(change.map)) {
      chooseRoot(change.map.rootPaperId, saying(running.current === "build" ? STOPPED_BY_OPENING : noteOfVerification()));
      panel.current?.scrollIntoView({ block: "start" });
      panel.current?.focus({ preventScroll: true });
    } else if (change.kind === "map-deleted" && change.rootPaperId !== null && change.rootPaperId === rootRef.current) {
      const inCollection = papersRef.current?.some((paper) => paper.id === change.rootPaperId);
      const replaced = selectSavedMap(change.rootPaperId);
      // The check is stopped here, or was refused just before this message arrived.
      const note = running.current === "build" ? MAP_GONE : unsaid.current;
      chooseRoot(inCollection || replaced ? change.rootPaperId : "", replaced ? saying(note) : null);
      if (!replaced) setStatus("This map was deleted.");
    } else if (change.kind === "paper-deleted") {
      // From here on no check saves links to the paper: it is stopped below.
      const followed = followPaperDeletion(change.paperId, change.opened);
      const shown = mapRef.current ?? selectSavedMap(rootRef.current);
      const keepsPaper = !!shown && openedAfter(shown, change.opened);
      if (papersRef.current) {
        papersRef.current = papersRef.current.filter((paper) => paper.id !== change.paperId);
        setPapers(papersRef.current);
      }
      if (rootRef.current === change.paperId && !keepsPaper) {
        chooseRoot("");
        setStatus("This paper was deleted, with the map that started from it.");
      } else if (running.current === "verify") {
        // The saved map is read again once it no longer holds the paper's links. Until then the page
        // stays as it is, and what was read before is not shown or saved.
        const seq = ++opSeq.current;
        void followed.then(() => {
          if (opSeq.current === seq) chooseRoot(rootRef.current, saying(unsaid.current));
        });
      } else {
        if (running.current === "build") {
          active.current?.abort();
          opSeq.current += 1;
          running.current = null;
          setBusy(false);
          setStatus("A paper was deleted, so the check was stopped. You can start it again.");
        }
        if (mapRef.current && !keepsPaper) showMap(withoutPaper(mapRef.current, change.paperId));
      }
    }
  }

  function selectSavedMap(nextId: string): PaperMap | null {
    // Read from storage now, not from when the panel opened: a map saved or
    // edited by another tab since then is what this tab continues.
    const stored = readMaps();
    return stored.maps.find((candidate) => candidate.rootPaperId === nextId) ?? null;
  }

  /**
   * Shows the paper and its saved map. `again` is for a map that was on the
   * screen already and is read again because another tab changed it: the page
   * says so (`note`), and keeps the choices that the saved map does not have.
   */
  function chooseRoot(nextId: string, again: { note: string; edits: readonly MapEdit[] } | null = null) {
    active.current?.abort();
    // The panel now belongs to this switching operation; the operation it
    // interrupted no longer owns `busy`, and a plain switch (no saved map to
    // verify) is synchronous, so the controls come back at once.
    const seq = ++opSeq.current;
    running.current = null;
    unsaid.current = "";
    setStatus("");
    setHiddenCount(null);
    setBusy(false);
    setRootId(nextId);
    rootRef.current = nextId;
    pendingEdits.current = [];
    unsaved.current = null;
    if (!nextId) {
      setProblem("");
      showMap(null);
      return;
    }
    const workspace = currentWorkspace();
    const stored = selectSavedMap(nextId);
    if (!stored) {
      setProblem("");
      const paper = papersRef.current?.find((candidate) => candidate.id === nextId);
      // The claims stored with the paper are offered; a paper saved before
      // claims were stored, or one whose PDF had no usable typesetting, gets
      // its claims read from its text by the rules for stored text.
      const offered = paper ? claimsForPaper(paper) : [];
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
    openId.current = stored.id;
    running.current = "verify";
    unsaid.current = again?.note ?? "";
    setBusy(true);
    setStatus("Checking the saved quotes against the stored text…");
    void (async () => {
      try {
        const found = await readSearchPapers();
        if (opSeq.current !== seq) return;
        takePapers(found);
        if (opSeq.current !== seq) return;
        const textOf = (paperId: string) => Promise.resolve(found.find((candidate) => candidate.id === paperId)?.text ?? null);
        const verified = await verifySavedMap(stored, textOf);
        if (opSeq.current !== seq) return;
        setStatus(again?.note ?? "");
        unsaid.current = "";
        let next = verified.map;
        if (verified.hidden > 0 || verified.restored > 0) {
          setHiddenCount(verified.hidden);
          next = saveEdit({ kind: "replace", base: stored, workspace }, verified.map).map;
          setSelected(new Set(next.claimIds));
        } else {
          setProblem("");
        }
        if (again) {
          pendingEdits.current = editsOn(next, again.edits);
          next = withEdits(next, pendingEdits.current);
          const ticks = new Map(pendingEdits.current.flatMap((edit) => (edit.kind === "selection" ? [[edit.claimId, edit.selected] as const] : [])));
          const { claims: offered, claimIds } = next;
          setSelected(new Set(offered.map(({ id }) => id).filter((id) => ticks.get(id) ?? claimIds.includes(id))));
        }
        showMap(next);
      } catch {
        if (opSeq.current === seq) {
          setProblem("The saved papers could not be opened, so this map was not verified. Try again.");
          setStatus(again?.note ?? "");
          unsaid.current = "";
        }
      } finally {
        if (opSeq.current === seq) {
          running.current = null;
          setBusy(false);
        }
      }
    })();
  }

  function showMap(next: PaperMap | null) {
    mapRef.current = next;
    openId.current = next?.id ?? null;
    setMap(next);
  }

  function toggleClaim(claimId: string) {
    const nowSelected = !selected.has(claimId);
    const next = new Set(selected);
    if (nowSelected) next.add(claimId);
    else next.delete(claimId);
    setSelected(next);
    const edit: MapEdit = { kind: "selection", claimId, selected: nowSelected };
    // On a saved map the selection is part of it, so it survives a reload
    // too. The edit names only the claim the user ticked, so this tab
    // cannot clear another tab's claims. A claim that still has linked
    // evidence stays selected until the next re-check rebuilds the links
    // from the current selection — in storage (the store keeps a claim a
    // saved link needs) and in this tab's view.
    if (map) {
      const stillNeeded = !nowSelected && map.links.some((link) => link.claimId === claimId);
      const claimIds = stillNeeded
        ? map.claimIds
        : nowSelected
          ? [...new Set([...map.claimIds, claimId])]
          : map.claimIds.filter((id) => id !== claimId);
      const updated: PaperMap = { ...map, claimIds };
      showMap(updated);
      saveEdit(edit, updated);
    } else {
      pendingEdits.current = withPendingEdit(pendingEdits.current, edit, false);
    }
  }

  /** Saves one edit and returns the map as it now is in storage. */
  function saveEdit(edit: MapEdit, updated: PaperMap): MapSave {
    // The edit is applied to the current saved map, not to this tab's
    // snapshot: a tab whose view is stale cannot overwrite another tab's
    // review or bring a link the other tab removed back.
    const stored = saveMap(updated, edit);
    setProblem(stored.problem ?? "");
    if (edit.kind === "replace") {
      if (stored.problem === MAP_GONE) unsaid.current = MAP_GONE;
      unsaved.current = stored.problem ? { saved: edit.base ?? null } : null;
      const leftOut = leftOutOf(stored.map, edit.waiting ?? []);
      pendingEdits.current = withPendingEdit(pendingEdits.current, edit, !stored.problem).filter((other) => !("key" in other) || !leftOut.includes(other));
      return stored;
    }
    const refused = stored.gone || stored.changed;
    // What the user chose on is this tab's own check, which was not saved, and nothing happened to the
    // link on the saved map since: the choice waits for the next check. Else another tab changed the link.
    const onlyHere = refused && "key" in edit && !!unsaved.current && !changedSince(unsaved.current.saved, stored.map, edit.key);
    if (refused && !onlyHere) return stored;
    // A map that was not in storage at all is saved as it is on the screen.
    if (!stored.problem && stored.map === updated) unsaved.current = null;
    const inSavedMap =
      !stored.problem && !refused && (edit.kind !== "selection" || stored.map.claimIds.includes(edit.claimId) === edit.selected);
    const { maps, available } = readMaps();
    const saved = maps.find((candidate) => candidate.rootPaperId === updated.rootPaperId);
    const pending = "key" in edit && available ? { ...edit, was: savedUnder(saved, edit.key) } : edit;
    pendingEdits.current = withPendingEdit(pendingEdits.current, pending, inSavedMap);
    if (!refused) return stored;
    setProblem("This map could not be saved, so your choice is kept only on this page. Use Find evidence to save the map again.");
    return { map: updated, problem: null };
  }

  /**
   * Saves a review or a removal. False when another tab has taken the link off
   * the map, which the page then stops showing, or has put another judgment in
   * its place: the saved map is then opened again, with its quotes checked.
   */
  function saveLinkEdit(edit: MapEdit, updated: PaperMap): boolean {
    const stored = saveEdit(edit, updated);
    if (!stored.gone && !stored.changed) {
      showMap(updated);
      return true;
    }
    // Also when this page has something the saved map has not: the saved map is what the user chooses on now.
    if (stored.changed || unsaved.current || pendingEdits.current.length || showsOtherJudgments(updated, stored.map)) {
      const note = stored.changed ? LINK_CHANGED : LINK_GONE;
      chooseRoot(updated.rootPaperId, {
        note: running.current === "build" ? `${note} ${CHECK_STOPPED}` : note,
        edits: pendingEdits.current,
      });
      return false;
    }
    showMap(asSaved(updated, stored.map));
    setSelected((current) => new Set([...current].filter((id) => !updated.claimIds.includes(id) || stored.map.claimIds.includes(id))));
    setStatus(LINK_GONE);
    return false;
  }

  async function buildOrRecheck() {
    if (!papers || !rootId || busy) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const seq = ++opSeq.current;
    // What is saved now. If that is deleted or replaced before the check is over, its result is not saved.
    const workspace = currentWorkspace();
    const savedAtStart = selectSavedMap(rootId);
    running.current = "build";
    unsaid.current = "";
    setBusy(true);
    setProblem("");
    setStatus(map ? "Re-checking the collection for evidence…" : "Checking the selected claims against your papers…");
    try {
      const fresh = await readSearchPapers();
      if (controller.signal.aborted) return;
      takePapers(fresh);
      if (controller.signal.aborted) return;
      const root = fresh.find((candidate) => candidate.id === rootId);
      if (!root) {
        setStatus("That paper is not ready in this browser any more.");
        return;
      }
      // Before anything is taken to the saved map: it can be another one by now.
      const stop = stopNote({ base: savedAtStart, workspace }, selectSavedMap(root.id));
      if (stop) {
        setStatus("");
        setProblem(stop);
        if (stop === MAP_GONE) unsaid.current = MAP_GONE;
        return;
      }
      const textById = new Map(fresh.map((candidate) => [candidate.id, candidate.text]));
      if (mapRef.current && selectSavedMap(root.id)) {
        // A claim that could not be taken off the saved map goes first, with its links and choices.
        for (const edit of pendingEdits.current) if (edit.kind === "remove-claim") saveEdit(edit, mapRef.current);
      }
      // What this re-check builds on is the map as it is saved in storage
      // right now, removals and reviews included: another tab's edits since
      // this tab's last refresh are already in it, so a link that tab removed
      // is not ranked again, a claim it removed is not looked for, and a
      // review it made is not overwritten. This tab's own snapshot is only
      // the fallback, for when storage cannot be read; of what it shows, only
      // the edits that storage does not have are added. The claim list stays
      // this tab's own: the checkboxes are drawn from it, and the selected
      // ids name entries in it. A first map another tab saved while this tab
      // was arranging its own carries different claims; its links, reviews,
      // removals and failures come over, but its claim list must not replace
      // this tab's offered claims — the selected ids would name nothing and
      // the user's choice would vanish from the list.
      const editsBefore = pendingEdits.current;
      const savedNow = selectSavedMap(root.id);
      const ownClaims = claims.length ? claims : undefined;
      const claimIds = savedNow
        ? claimsToCheck(savedNow, { claims: ownClaims ?? savedNow.claims, selected, edits: editsBefore })
        : [...selected];
      // A review that waits to be saved is not on the base: the save below adds it to the result, if its
      // link still says there what the user saw.
      const reviewsBefore = linkEdits(editsBefore).filter(({ kind }) => kind === "review");
      const savedBase = () => {
        if (!savedNow) return null;
        const edits = editsFor(savedNow, claimIds, editsBefore);
        const removals = removalsFor({ ...savedNow, claimIds }, linkEdits(edits));
        return withEdits(savedNow, edits.filter((edit) => !("key" in edit) || removals.includes(edit)));
      };
      const base: PaperMap = savedBase() ?? (mapRef.current && withoutWaiting(mapRef.current, reviewsBefore)) ?? {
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
      const offered = ownClaims ?? base.claims;
      const target: PaperMap = {
        ...base,
        claims: offered,
        claimIds,
      };

      const failuresBefore = new Set(target.failures.map((failure) => `${failure.key}:${failure.reason}`));
      const rechecked = await recheckMap(target, {
        papers: fresh,
        textOf: (paperId) => Promise.resolve(textById.get(paperId) ?? null),
        judge: model ? (claim, passage, signal) => model.judge(claim, passage, signal) : null,
        signal: controller.signal,
        now: () => new Date(),
      });
      // A paper deleted while the check ran (in another tab, too) must not come
      // back into the map with its links.
      const kept = await readPaperIds();
      if (controller.signal.aborted) return;
      const checked = fresh.reduce<PaperMap | null>(
        (result, paper) => (result && !kept.has(paper.id) ? withoutPaper(result, paper.id) : result),
        rechecked,
      );
      if (!checked) {
        setStatus("That paper is not ready in this browser any more.");
        return;
      }

      // Edits made while the re-check ran are in the saved map, and the save
      // below keeps them, whichever tab made them. The ones the browser
      // refused to save go with the result: a link removed in the meantime
      // stays removed, and a review choice is kept on the judgment it was made on.
      const rootInView = rootRef.current === root.id;
      const waiting = linkEdits(pendingEdits.current);
      const result = withEdits(checked, pendingEdits.current.filter((edit) => !("key" in edit) && !editsBefore.includes(edit)));

      const addedFailures = result.failures.filter((failure) => !failuresBefore.has(`${failure.key}:${failure.reason}`)).length;
      // The re-check always updates the saved map for its root; the panel only
      // takes the result when the user is still looking at that root. What the
      // panel shows is the map as it is now in storage: its links carry the
      // removals, and its review choices come from the freshest tab.
      const stored = saveEdit({ kind: "replace", base: savedNow, workspace, waiting }, result).map;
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
        : stored.claimIds.length
          ? "No related papers were found for the selected claims."
          : "No claims are left on this map.";
      const leftOut = [...selected].filter((id) => !stored.claimIds.includes(id)).length;
      setStatus(
        what +
          (leftOut ? ` ${leftOut} ${leftOut === 1 ? "claim was" : "claims were"} left out: taken off this map in another tab.` : "") +
          leftOutNote(leftOutOf(stored, waiting).length) +
          (model ? "" : " Keyword-only mode: matches are labelled Related, not judged."),
      );
    } catch (error) {
      if (!controller.signal.aborted) {
        setProblem(error instanceof Error && error.name === "AbortError" ? "" : "The collection could not be re-checked. Try again.");
      }
    } finally {
      if (opSeq.current === seq) {
        running.current = null;
        setBusy(false);
      }
    }
  }

  function setReview(link: MapLink, choice: Review) {
    if (!map) return;
    const updated: PaperMap = { ...map, reviews: { ...map.reviews, [link.key]: choice } };
    if (!saveLinkEdit({ kind: "review", key: link.key, choice, seen: link }, updated)) return;
    setStatus(choice === "agree" ? "You agree with this link." : "You disagree with this link.");
  }

  function removeLink(link: MapLink) {
    if (!map) return;
    const updated: PaperMap = {
      ...map,
      links: map.links.filter((candidate) => candidate.key !== link.key),
      removed: map.removed.includes(link.key) ? map.removed : [...map.removed, link.key],
    };
    if (!saveLinkEdit({ kind: "remove", key: link.key, seen: link }, updated)) return;
    setStatus("Link removed. Find evidence will not add it back.");
  }

  function removeClaim(claimId: string) {
    if (!map) return;
    const updated = withoutClaim(map, claimId);
    setSelected((current) => new Set([...current].filter((id) => id !== claimId)));
    showMap(updated);
    saveEdit({ kind: "remove-claim", claimId }, updated);
    setStatus("Claim removed from the map, with its links and review choices. Tick it above to map it again.");
  }

  const takeFoundPapers = useEffectEvent((found: SearchPaper[]) => takePapers(found));
  const followChange = useEffectEvent((change: Change) => follow(change));

  useEffect(() => onChange((change) => followChange(change)), []);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const found = await readSearchPapers();
        const stored = readMaps();
        if (controller.signal.aborted) return;
        takeFoundPapers(found);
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
    let stopped = false;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const found = await readSearchPapers();
          if (!stopped) takeFoundPapers(found);
        } catch {
          // Keep the last good list; a failed refresh leaves the page as it is.
        }
      })();
    }, COLLECTION_REFRESH_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  if (opening) {
    return (
      <div data-testid="map-opening">
        <p className="muted">Opening your collection…</p>
      </div>
    );
  }

  const ready = papers ?? [];
  // Maps from a file whose starting paper is not here: they are listed too, so they can be opened.
  const withoutTheirPaper = (saved?.maps ?? [])
    .filter(isFromPaper)
    .filter((candidate) => !ready.some((paper) => paper.id === candidate.rootPaperId));
  const missing = map && papers ? missingPapers(map, papers) : [];

  if (papers && papers.length === 0 && withoutTheirPaper.length === 0 && !rootId) {
    return (
      <div data-testid="map-empty">
        <p className="muted">No processed papers are ready in this browser, so a map cannot start yet. Process a folder of PDFs above.</p>
      </div>
    );
  }

  return (
    <div className="map" data-testid="map-panel" ref={panel} tabIndex={-1}>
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
        {withoutTheirPaper.map((candidate) => (
          <option key={candidate.id} value={candidate.rootPaperId}>
            {mapTitle(candidate)} (saved map; its paper is not in your collection)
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
            disabled={busy || selected.size === 0 || missing.length > 0}
            aria-describedby={missing.length > 0 ? "map-missing" : undefined}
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
          <MissingPapers id="map-missing" missing={missing} rootId={map.rootPaperId} />
          {map.claimIds.length === 0 ? (
            <p className="muted small">No claims on this map. Tick the claims to map above, then use Find evidence.</p>
          ) : null}
          {map.claimIds.map((claimId) => {
            const claim = claimOf(map, claimId);
            const links = map.links.filter((link) => link.claimId === claimId);
            if (!claim) return null;
            return (
              <div key={claimId} className="map-claim">
                <h3>{claim.text}</h3>
                <div className="review-actions">
                  <button
                    type="button"
                    aria-label={`Remove claim: ${claim.text}`}
                    onClick={() => removeClaim(claimId)}
                    disabled={busy}
                  >
                    Remove claim
                  </button>
                </div>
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
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
