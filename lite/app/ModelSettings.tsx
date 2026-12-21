"use client";

import { useEffect, useRef, useState } from "react";
import { MODEL_ASSETS, MODEL_NAME, MODEL_SIZE } from "../lib/model/assets.mjs";
import { downloadModel, hasCachedModel, removeCachedModel, withModelCacheLock } from "../lib/model/cache";
import { createLocalJudge, hasCompatibleWebGpu, type LocalJudge } from "../lib/model/client";

type Status = "checking" | "unavailable" | "idle" | "declined" | "downloading" | "starting" | "ready"
  | "download-failed" | "start-failed" | "removing" | "stopping" | "stopped";

const messages: Record<Status, string> = {
  checking: "Checking whether this browser can run the local model.",
  unavailable: "Compatible WebGPU is unavailable in this browser. You can still find related papers by keyword.",
  idle: "Keyword-only mode. Enable local judging to check how papers relate to a claim.",
  declined: "Model download skipped. You can still find related papers by keyword.",
  downloading: "Downloading the model. Keyword search is available while it downloads.",
  stopping: "Stopping the model download.",
  stopped: "Model download stopped. You can still find related papers by keyword.",
  starting: "Starting the saved model. Keyword search is available while it starts.",
  ready: "The local model is ready.",
  "download-failed": "The model download could not be completed. Check your connection and free browser storage. Keyword search is still available.",
  "start-failed": "The saved model could not start in this browser. Keyword search is still available.",
  removing: "Removing the downloaded model.",
};

export function useLocalModel() {
  const [status, setStatus] = useState<Status>("checking");
  const [judge, setJudge] = useState<LocalJudge | null>(null);
  const [savedFiles, setSavedFiles] = useState(0);
  const [removal, setRemoval] = useState("");
  const operation = useRef<AbortController | null>(null);
  const worker = useRef<LocalJudge | null>(null);
  const supported = useRef(false);

  async function run(action: (signal: AbortSignal) => Promise<void>, failure: Status) {
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    try {
      await action(controller.signal);
    } catch {
      if (!controller.signal.aborted) setStatus(failure);
    } finally {
      if (operation.current === controller) {
        operation.current = null;
        if (controller.signal.aborted) setStatus("stopped");
      }
    }
  }

  async function startSavedModel(signal: AbortSignal) {
    signal.throwIfAborted();
    setStatus("starting");
    const localJudge = createLocalJudge();
    worker.current = localJudge;
    await localJudge.load();
    signal.throwIfAborted();
    setJudge(localJudge);
    setStatus("ready");
  }

  useEffect(() => {
    void run(async (signal) => {
      const compatible = await hasCompatibleWebGpu();
      signal.throwIfAborted();
      supported.current = compatible;
      if (!compatible) {
        setStatus("unavailable");
        return;
      }

      await withModelCacheLock(signal, async () => {
        const cached = await hasCachedModel();
        signal.throwIfAborted();
        if (cached) await startSavedModel(signal);
        else setStatus("idle");
      });
    }, "start-failed");

    return () => {
      operation.current?.abort();
      operation.current = null;
      worker.current?.close();
    };
  }, []);

  function enable(allowDownload: boolean) {
    setRemoval("");
    void run(async (signal) => {
      await withModelCacheLock(signal, async () => {
        const cached = await hasCachedModel();
        signal.throwIfAborted();
        if (!cached && !allowDownload) {
          setStatus("download-failed");
          return;
        }

        if (!cached) {
          setStatus("downloading");
          setSavedFiles(0);
          try {
            await downloadModel(signal, setSavedFiles);
          } catch {
            if (!signal.aborted) setStatus("download-failed");
            return;
          }
        }
        await startSavedModel(signal);
      });
    }, "start-failed");
  }

  function remove() {
    void run(async (signal) => {
      setRemoval("");
      setStatus("removing");
      worker.current?.close();
      worker.current = null;
      setJudge(null);

      await withModelCacheLock(signal, async () => {
        try {
          await removeCachedModel();
          if (!signal.aborted) setRemoval("Downloaded model removed.");
        } catch {
          if (!signal.aborted) setRemoval("Could not remove all model files. Try again.");
        }
      });
      if (!signal.aborted) setStatus(supported.current ? "idle" : "unavailable");
    }, supported.current ? "idle" : "unavailable");
  }

  function cancelDownload() {
    setStatus("stopping");
    operation.current?.abort();
  }

  return { status, judge, savedFiles, removal, enable, remove, cancelDownload, decline: () => setStatus("declined") };
}

export default function ModelSettings({ model }: { model: ReturnType<typeof useLocalModel> }) {
  const { status, savedFiles, removal, enable, remove, cancelDownload, decline } = model;
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = ["checking", "downloading", "starting", "removing", "stopping"].includes(status);
  const canEnable = !busy && status !== "ready" && status !== "unavailable";

  return (
    <section aria-labelledby="model-settings-heading">
      <h2 id="model-settings-heading">Settings</h2>
      <p role="status">{messages[status]}</p>
      {status === "downloading" ? (
        <div>
          <p>Saved {savedFiles} of {MODEL_ASSETS.length} model files.</p>
          <button type="button" onClick={cancelDownload}>Stop download</button>
        </div>
      ) : null}
      <div className="model-actions">
        {canEnable ? (
          <button type="button" onClick={() => dialog.current?.showModal()}>Enable local judging</button>
        ) : null}
        {status === "start-failed" ? (
          <button type="button" onClick={() => enable(false)}>Try saved model</button>
        ) : null}
        <button type="button" onClick={remove} disabled={busy}>Remove downloaded model</button>
      </div>
      {removal ? <p role="status">{removal}</p> : null}
      <dialog ref={dialog} aria-labelledby="model-consent-heading" onCancel={decline}>
        <h2 id="model-consent-heading">Download {MODEL_NAME}?</h2>
        <p>
          The download is {MODEL_SIZE}. The model files come from Hugging Face and GitHub. This browser saves the files and runs the model on your device.
          You can remove it from Settings at any time.
        </p>
        <div className="model-actions">
          <button type="button" onClick={() => { dialog.current?.close(); decline(); }}>Continue with keywords</button>
          <button type="button" onClick={() => { dialog.current?.close(); enable(true); }}>Download model</button>
        </div>
      </dialog>
    </section>
  );
}
