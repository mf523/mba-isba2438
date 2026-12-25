"use client";

import { useEffect, useState } from "react";
import { onChange } from "../lib/changes";
import { eraseAll } from "../lib/erase";
import { browserStorage, loadState, type LoadResult } from "../lib/local-state";
import { ALLOWED_NETWORK_CALLS, PRIVACY_PROMISE } from "../lib/network-policy";
import CollectionPanel from "./CollectionPanel";
import ClaimMapPanel from "./ClaimMapPanel";
import ConfirmDialog, { type Confirmation } from "./ConfirmDialog";
import DiscoveryPanel from "./DiscoveryPanel";
import MapPanel from "./MapPanel";
import MapsPanel from "./MapsPanel";
import ModelSettings, { useLocalModel } from "./ModelSettings";
import { useSavedMaps } from "./useSavedMaps";

type View = { status: "checking" } | LoadResult;

/** Longer than a deletion can take: another tab that never says it is done must not leave this page empty. */
const ERASE_WAIT_MS = 15_000;

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function LocalData({
  view,
  onReset,
  onRetry,
  onDeleteAll,
}: {
  view: View;
  onReset: () => void;
  onRetry: () => void;
  onDeleteAll: () => void;
}) {
  const saved = useSavedMaps();
  const maps = saved?.maps.length ?? 0;
  switch (view.status) {
    case "checking":
      return <p className="muted">Checking what this browser has saved…</p>;
    case "new":
    case "loaded":
    case "migrated":
      return (
        <div data-testid="local-state-ok" data-state-created-at={view.state.createdAt}>
          <p>
            {view.status === "new"
              ? "A new Lite workspace was just created in this browser"
              : "Your Lite workspace in this browser was created"}{" "}
            on <strong>{formatDate(view.state.createdAt)}</strong>.
            {view.status === "migrated" ? " It was upgraded to the current format." : null}
          </p>
          <p className="muted">
            Saved here: your papers&apos; text (below), {maps} {maps === 1 ? "map" : "maps"}, and your claim drafts.
            It stays after you reload or close the page.
          </p>
          <button type="button" className="danger" onClick={onDeleteAll}>
            Delete all my data
          </button>
        </div>
      );
    case "corrupt":
    case "incompatible":
      return (
        <div role="alert" className="problem" data-testid="local-state-problem">
          <p>
            <strong>Your saved Lite data could not be opened.</strong> {view.reason}
          </p>
          <p>
            Nothing has been changed yet. Resetting deletes the Lite data saved in this browser and starts an empty
            workspace. It does not touch any other site, including the full ClaimAtlas edition.
          </p>
          <button type="button" onClick={onReset}>
            Reset Lite data in this browser
          </button>
        </div>
      );
    case "unavailable":
      return (
        <div role="alert" className="problem" data-testid="local-state-unavailable">
          <p>
            <strong>This browser is not letting ClaimAtlas Lite save anything.</strong> {view.reason}
          </p>
          <p>Until that changes, nothing you do here will be kept after you close the page.</p>
          <button type="button" onClick={onRetry}>
            Try again
          </button>
        </div>
      );
  }
}

export default function LiteShell() {
  const model = useLocalModel();
  const [view, setView] = useState<View>({ status: "checking" });
  const [erasing, setErasing] = useState(false);
  // Counts the deletions of all data. In another tab both messages can arrive before the page is drawn,
  // so that `erasing` is never seen: the panels are keyed by this count, and start again then too.
  const [erasures, setErasures] = useState(0);
  const [erased, setErased] = useState<{ message: string; problem: boolean } | null>(null);
  const [ask, setAsk] = useState<Confirmation | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setView(loadState(browserStorage())));
    return () => cancelAnimationFrame(frame);
  }, []);

  // While data is being deleted, here or in another tab, every panel that uses it is unmounted. That
  // closes the database, cancels running checks and searches, and drops what was typed, so nothing
  // is written back. The panels start again on what is left.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer);
      setErasing(false);
      setView(loadState(browserStorage()));
    };
    const stop = onChange((change) => {
      if (change.kind === "erasing") {
        clearTimeout(timer);
        timer = setTimeout(finish, ERASE_WAIT_MS);
        setErased(null);
        setErasing(true);
        setErasures((count) => count + 1);
        setView({ status: "checking" });
      } else if (change.kind === "erased") {
        finish();
      }
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, []);

  async function erase() {
    const { result, problem } = await eraseAll();
    setView(result);
    if (problem) setErased({ message: `Not everything was deleted. ${problem}`, problem: true });
    else if (result.status === "unavailable") setErased({ message: `Not everything was deleted. ${result.reason}`, problem: true });
    else setErased({ message: "Your data was deleted from this browser. A downloaded model is kept until you remove it in Settings.", problem: false });
  }

  const askDeleteAll = () =>
    setAsk({
      title: "Delete all your data?",
      body: (
        <>
          <p>
            This deletes everything ClaimAtlas Lite saved in this browser: your maps, your papers&apos; text and claims, your claim
            drafts, the remembered folder and your settings. It cannot be undone.
          </p>
          <p>
            To keep a map, cancel and choose <strong>Save map to file</strong> first. The PDFs and files on your computer are not
            touched. A downloaded model is kept; remove it in Settings.
          </p>
        </>
      ),
      action: "Delete all my data",
      onConfirm: () => void erase(),
    });

  return (
    <main className="lite">
      <header>
        <p className="edition">ClaimAtlas Lite</p>
        <p className="preview-label">Pre-release preview</p>
        <h1>{PRIVACY_PROMISE}</h1>
        <p className="muted">
          Claim-and-evidence maps across your own papers, built entirely in this browser. There is no account and no
          server of ours.
        </p>
      </header>

      <section aria-labelledby="network-heading">
        <h2 id="network-heading">The only network calls this page makes</h2>
        <ol data-testid="network-disclosure">
          {ALLOWED_NETWORK_CALLS.map((call) => (
            <li key={call}>{call}</li>
          ))}
        </ol>
        <p className="muted">
          Nothing else is called. No paper text, claim, map or quote is ever sent anywhere. There are no third-party
          scripts, analytics, tracking or error reporting.
        </p>
      </section>

      <section aria-labelledby="data-heading">
        <h2 id="data-heading">Your data in this browser</h2>
        <LocalData
          view={view}
          onReset={() => void erase()}
          onRetry={() => setView(loadState(browserStorage()))}
          onDeleteAll={askDeleteAll}
        />
        {erased ? (
          <p role={erased.problem ? "alert" : "status"} className={erased.problem ? "problem" : "notice"} data-testid="erase-result">
            {erased.message}
          </p>
        ) : null}
        {ask ? <ConfirmDialog ask={ask} onClose={() => setAsk(null)} /> : null}
      </section>

      {view.status === "new" || view.status === "loaded" || view.status === "migrated" ? (
        <section aria-labelledby="papers-heading">
          <h2 id="papers-heading">Your papers</h2>
          <CollectionPanel key={erasures} />
        </section>
      ) : null}

      {erasing ? null : (
        <section aria-labelledby="map-heading">
          <h2 id="map-heading">Build a map from a paper</h2>
          <MapPanel key={erasures} model={model.judge} />
        </section>
      )}

      {erasing ? null : (
        <section aria-labelledby="claim-map-heading">
          <h2 id="claim-map-heading">Build a map from your own claim</h2>
          <ClaimMapPanel key={erasures} model={model.judge} />
        </section>
      )}

      {erasing ? null : (
        <section aria-labelledby="maps-heading">
          <h2 id="maps-heading">Your maps</h2>
          <MapsPanel key={erasures} />
        </section>
      )}

      {erasing ? null : <DiscoveryPanel key={erasures} model={model.judge} />}

      <ModelSettings model={model} />

      <section aria-labelledby="edition-heading">
        <h2 id="edition-heading">Lite and the full edition</h2>
        <p className="muted">
          Lite is a separate edition. It ships no papers, sample maps or database, and it shares no data with the full
          ClaimAtlas server edition.
        </p>
      </section>
    </main>
  );
}
