#!/usr/bin/env node
// Adds deployment identity to the already-checked static artifact. The file is
// intentionally generated after the privacy/artifact check: it describes the
// deployment and contains no application or user data.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

function normalizedPreviewURL(value) {
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("preview URL must use HTTPS");
  url.hash = "";
  url.search = "";
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url.href;
}

const url = normalizedPreviewURL(process.env.CLAIMATLAS_LITE_PREVIEW_URL ?? "");
const commit = process.env.GITHUB_SHA ?? "";
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("GITHUB_SHA must be a full commit SHA");

const repository = process.env.GITHUB_REPOSITORY ?? "";
const runId = process.env.GITHUB_RUN_ID ?? "";
const workflowRunURL = repository && runId ? `https://github.com/${repository}/actions/runs/${runId}` : null;
const metadata = {
  schemaVersion: 1,
  status: "available",
  edition: "preview",
  label: "ClaimAtlas Lite — pre-release preview",
  url,
  commit,
  builtAt: new Date().toISOString(),
  workflowRunURL,
};

writeFileSync(resolve("lite/out/preview.json"), `${JSON.stringify(metadata, null, 2)}\n`);
console.log(`Wrote Lite preview metadata for ${commit} at ${url}`);
