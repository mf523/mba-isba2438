/**
 * Delete all my data (lite PRD L-8): everything Lite stored in this browser
 * except the downloaded model, which has its own control in Settings.
 *
 * - IndexedDB `claimatlas-lite`: papers, their text and claims, and the
 *   remembered folder.
 * - Every `claimatlas-lite:` key in localStorage: maps, settings, claim drafts.
 *
 * The model files are in the browser's Cache Storage, which is not touched.
 * Every open Lite tab is told before anything is deleted, so none of them
 * writes its data back.
 */
import { announce } from "./changes";
import { deletePaperDatabase } from "./collection/store";
import { browserStorage, resetState, type LoadResult, type StateStorage } from "./local-state";

/** `result` is the new, empty workspace. `problem` says what is still stored; null when all of it is gone. */
export type Erased = { result: LoadResult; problem: string | null };

export async function eraseAll(
  storage: StateStorage | null = browserStorage(),
  deletePapers: () => Promise<void> = () => deletePaperDatabase(),
): Promise<Erased> {
  announce({ kind: "erasing" });
  let problem: string | null = null;
  try {
    await deletePapers();
  } catch (error) {
    problem = `Your papers and the remembered folder could not be deleted. ${error instanceof Error ? error.message : String(error)}`;
  }
  // Whatever happened to the papers, the rest is deleted too.
  const result = resetState(storage);
  announce({ kind: "erased" });
  return { result, problem };
}
