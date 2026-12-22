import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MODEL_BASE, MODEL_WASM } from "../../lite/lib/model/assets.mjs";
import { inspectArtifact } from "../../lite/scripts/check-artifact.mjs";

const dirs: string[] = [];

function site(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "lite-artifact-"));
  dirs.push(dir);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

const CLEAN = {
  "index.html": "<h1>Your papers never leave your computer.</h1><p>There are no analytics, tracking or error reporting.</p>",
  "_next/static/chunks/app.js":
    'const ns="http://www.w3.org/2000/svg";new URL("b?a=1","https://a");const doc="https://nextjs.org/docs/messages/x";',
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("Lite artifact check", () => {
  it("passes a clean static site, including prose that mentions what Lite does not do", () => {
    expect(inspectArtifact(site(CLEAN)).problems).toEqual([]);
  });

  it("allows the pinned model sources in the static configuration", () => {
    const config = `const base = "${MODEL_BASE}", wasm = "${MODEL_WASM}";`;
    expect(inspectArtifact(site({ ...CLEAN, "_next/static/chunks/model.js": config })).problems).toEqual([]);
  });

  it.each([
    "https://huggingface.co/mlc-ai/Phi-4-mini-instruct-q4f16_1-MLC/resolve/main/",
    "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/payload.wasm",
  ])("rejects unpinned model URLs in the application (%s)", (url) => {
    const output = site({ ...CLEAN, "_next/static/chunks/model.js": `fetch("${url}")` });
    expect(inspectArtifact(output).problems[0]).toContain("reference to outside host");
  });

  it("fails when the build output is missing", () => {
    expect(inspectArtifact(join(tmpdir(), "no-such-lite-out")).problems[0]).toContain("does not exist");
  });

  it.each([
    ["a bundled PDF", { "papers/attention.pdf": "%PDF-1.4" }, "file type .pdf"],
    ["a bundled data file", { "data/corpus.json": "{}" }, "file type .json"],
    ["a product API call", { "_next/static/chunks/x.js": 'fetch("/api/maps")' }, "product API route"],
    ["a sign-in route", { "_next/static/chunks/x.js": 'router.push("/signin")' }, "sign-in"],
    ["a billing provider", { "_next/static/chunks/x.js": 'load("https://js.stripe.com/v3")' }, "billing"],
    ["a tracking beacon", { "_next/static/chunks/x.js": "navigator.sendBeacon(u,d)" }, "beacon"],
    ["an analytics script", { "index.html": '<script src="https://www.googletagmanager.com/gtag/js">' }, "analytics"],
    ["error reporting", { "_next/static/chunks/x.js": 'import("@sentry/browser")' }, "error-reporting"],
    ["a call to an outside host", { "_next/static/chunks/x.js": 'fetch("https://example.org/collect")' }, "outside host example.org"],
    ["the full edition's sample map", { "index.html": "Sample map — attention mechanisms" }, "sample map"],
    ["the full edition's demo user", { "index.html": "demo@claimatlas.local" }, "demo user"],
    ["a corpus paper from the seed", { "index.html": "<li>Attention Is All You Need</li>" }, "bundled corpus paper"],
    ["a full-edition route", { "signin.html": "<p>hi</p>" }, "full-edition route"],
  ])("fails on %s", (_label, extra, expected) => {
    const { problems } = inspectArtifact(site({ ...CLEAN, ...extra }));
    expect(problems.join("\n")).toContain(expected);
  });
});
