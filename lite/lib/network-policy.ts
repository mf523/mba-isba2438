/**
 * The only kinds of network call ClaimAtlas Lite may make (lite PRD §5).
 * The page shows this list, and the tests check the page against it.
 */
export const PRIVACY_PROMISE = "Your papers never leave your computer.";

export const ALLOWED_NETWORK_CALLS = [
  "Loading this page.",
  "A one-time model download, only after you agree to it.",
  "Example papers from arXiv, only when you click to try them.",
] as const;
