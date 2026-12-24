"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** What the user is asked to confirm. */
export type Confirmation = { title: string; body: ReactNode; action: string; onConfirm: () => void };

/** Asks before something is deleted or replaced. Cancel and Escape change nothing. */
export default function ConfirmDialog({ ask, onClose }: { ask: Confirmation; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);

  return (
    <dialog ref={dialog} aria-labelledby="confirm-heading" onClose={onClose}>
      <h2 id="confirm-heading">{ask.title}</h2>
      {ask.body}
      <div className="model-actions">
        <button type="button" autoFocus onClick={() => dialog.current?.close()}>
          Cancel
        </button>
        <button
          type="button"
          className="danger"
          onClick={() => {
            dialog.current?.close();
            ask.onConfirm();
          }}
        >
          {ask.action}
        </button>
      </div>
    </dialog>
  );
}
