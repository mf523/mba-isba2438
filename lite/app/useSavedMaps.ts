"use client";

import { useEffect, useState } from "react";
import { onChange } from "../lib/changes";
import { STATE_KEY } from "../lib/local-state";
import { readSavedMaps } from "../lib/map/manage";

/** The maps saved in this browser, kept up to date with changes made on this page and in other tabs. */
export function useSavedMaps() {
  const [saved, setSaved] = useState<ReturnType<typeof readSavedMaps> | null>(null);

  useEffect(() => {
    const read = () => setSaved(readSavedMaps());
    const frame = requestAnimationFrame(read);
    const stop = onChange((change) => {
      if (change.kind === "maps-saved") read();
    });
    // The browser reports a write to local storage only to the other tabs.
    const onStorage = (event: StorageEvent) => {
      if (event.key === STATE_KEY || event.key === null) read();
    };
    window.addEventListener("storage", onStorage);
    return () => {
      cancelAnimationFrame(frame);
      stop();
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return saved;
}
