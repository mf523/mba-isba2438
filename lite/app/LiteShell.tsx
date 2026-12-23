"use client";

import { useEffect, useState } from "react";
import { deletePaperDatabase } from "../lib/collection/store";
import { browserStorage, loadState, resetState, type LoadResult } from "../lib/local-state";
import { ALLOWED_NETWORK_CALLS, PRIVACY_PROMISE } from "../lib/network-policy";
import CollectionPanel from "./CollectionPanel";
import ClaimMapPanel from "./ClaimMapPanel";
import DiscoveryPanel from "./DiscoveryPanel";
import MapPanel from "./MapPanel";
import ModelSettings, { useLocalModel } from "./ModelSettings";

type View = { status: "checking" } | LoadResult;

function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function LocalData({ view, onReset, onRetry }: { view: View; onReset: () => void; onRetry: () => void }) {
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
            Saved here: your papers&apos; text (below), {view.state.maps.length} maps, and your claim drafts.
            It stays after you reload or close the page.
          </p>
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
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setView(loadState(browserStorage())));
    return () => cancelAnimationFrame(frame);
  }, []);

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
          onReset={async () => {
            // Unmount the collection (closing its database) before deleting it with the rest of Lite's data.
            // Discovery is unmounted too: that cancels a running search or judgment and drops the typed
            // claim and its results, and nothing can be searched until the papers are gone.
            setView({ status: "checking" });
            setResetting(true);
            await deletePaperDatabase().catch(() => undefined);
            setView(resetState(browserStorage()));
            setResetting(false);
          }}
          onRetry={() => setView(loadState(browserStorage()))}
        />
      </section>

      {view.status === "new" || view.status === "loaded" || view.status === "migrated" ? (
        <section aria-labelledby="papers-heading">
          <h2 id="papers-heading">Your papers</h2>
          <CollectionPanel />
        </section>
      ) : null}

      {resetting ? null : (
        <section aria-labelledby="map-heading">
          <h2 id="map-heading">Build a map from a paper</h2>
          <MapPanel model={model.judge} />
        </section>
      )}

      {resetting ? null : (
        <section aria-labelledby="claim-map-heading">
          <h2 id="claim-map-heading">Build a map from your own claim</h2>
          <ClaimMapPanel model={model.judge} />
        </section>
      )}

      {resetting ? null : <DiscoveryPanel model={model.judge} />}

      <ModelSettings model={model} />

      <section aria-labelledby="edition-heading">
        <h2 id="edition-heading">Lite and the full edition</h2>
        <p className="muted">
          Lite is a separate edition. It ships no papers, sample maps or database, and it shares no data with the full
          ClaimAtlas server edition. Export, map files and example papers arrive in later updates.
        </p>
      </section>
    </main>
  );
}
