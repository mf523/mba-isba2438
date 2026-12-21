import type { Judgment } from "./judgment";

export type ModelRequest =
  | { id: number; kind: "load" }
  | { id: number; kind: "judge"; claim: string; passage: string };

export type ModelReply =
  | { id: number; kind: "ready" }
  | { id: number; kind: "judgment"; judgment: Judgment }
  | { id: number; kind: "error" };
