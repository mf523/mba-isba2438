/**
 * The rules for a claim of the user's own (lite PRD L-5).
 *
 * The claim is measured, compared and identified in one place, so the page,
 * the draft store and the map all read the same claim:
 *
 * - The length rule counts the claim without the spaces around it, so the
 *   counter on the page and the rule in the store agree.
 * - Two claims that differ only in spacing or capitalisation are the same
 *   claim: the saved list refuses such a claim as a duplicate, and it leads to
 *   the same map.
 */

/** The longest a personal claim may be (lite PRD L-5). */
export const MAX_CLAIM_CHARACTERS = 500;

/** The claim as it is kept and measured: the text without the spaces around it. */
export function claimText(text: string): string {
  return text.trim();
}

/** The length of a claim, as the page and the store both measure it. */
export function claimLength(text: string): number {
  return claimText(text).length;
}

/** The claim as it is compared: spaced as one space, in lower case. */
export function normalizeClaim(text: string): string {
  return claimText(text).replace(/\s+/g, " ").toLowerCase();
}

/** True when two claims read the same, however they are spaced or capitalised. */
export function sameClaim(a: string, b: string): boolean {
  return normalizeClaim(a) === normalizeClaim(b);
}
