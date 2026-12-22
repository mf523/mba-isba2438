import type { Judgment } from "./judgment";

export type ModelJob =
  | { id: number; kind: "load" }
  | { id: number; kind: "judge"; claim: string; passage: string };

/** A cancel carries the id of the job to stop. That job still gets its one reply. */
export type ModelRequest = ModelJob | { id: number; kind: "cancel" };

export type ModelReply =
  | { id: number; kind: "ready" }
  | { id: number; kind: "judgment"; judgment: Judgment }
  | { id: number; kind: "error" };
