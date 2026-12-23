#!/usr/bin/env node
// Inspects the built ClaimAtlas Lite site (lite/out by default) and fails if it
// ships data or server paths that the Lite edition must not have (lite PRD §1, §3, §5):
// no corpus, seed, PDF or sample map; no product API calls; no account, sign-in,
// billing, analytics, tracking or error-reporting code. Includes an allowlist for
// model assets and inert framework references.
//
// Usage: node lite/scripts/check-artifact.mjs [outDir]
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL_BASE, MODEL_WASM } from "../lib/model/assets.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../..");
const outDir = resolve(process.argv[2] ?? join(repoRoot, "lite/out"));

// File types a static Lite page needs. Anything else (PDFs, databases, data dumps) fails.
const ALLOWED_EXTENSIONS = new Set([".html", ".js", ".css", ".txt", ".ico", ".svg", ".png", ".woff2"]);
const MAX_FILE_BYTES = 1_000_000;
// The worker's pinned WebLLM runtime embeds its tokenizer and grammar WASM.
// Model weights are downloaded separately so the page itself stays small.
const MAX_WEBLLM_RUNTIME_BYTES = 6_500_000;
const WEBLLM_RUNTIME_MARKERS = ["tvmjs_runtime.wasm", "webllm/config", "webllm/model", "webllm/wasm"];

function isWebLlmRuntime(path, text) {
  return path.startsWith("_next/static/chunks/") && path.endsWith(".js")
    && WEBLLM_RUNTIME_MARKERS.every((marker) => text.includes(marker));
}

function isModelReference(url, runtime) {
  if (url === MODEL_BASE || url === MODEL_WASM) return true;
  if (!runtime) return false;
  // The SDK retains its built-in model catalog and a WebGPU help link. Lite
  // passes its own single-model config to a worker that cannot fetch these.
  return /^https:\/\/huggingface\.co\/mlc-ai\/[\w.-]+\/?$/.test(url)
    || url === "https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/main/web-llm-models/"
    || url === "https://webgpureport.org/";
}

// The PDF reader (pdf.js, bundled from unpdf) is the one script larger than that: it is
// code, about 1.6 MB minified, loaded only inside the Web Worker that reads the user's PDFs.
// It is recognised by an error message pdf.js itself contains, and capped separately.
const PDF_READER_MARKER = 'No "GlobalWorkerOptions.workerSrc" specified.';
const MAX_PDF_READER_BYTES = 2_500_000;

// URL hosts that appear in framework code as documentation links, XML namespaces,
// licence notices or URL-parser feature tests. None of them is fetched.
const INERT_HOSTS = new Set([
  "www.w3.org",
  "nextjs.org",
  "react.dev",
  "reactjs.org",
  "github.com",
  // pdf.js (PDF reader): XML namespaces it compares against when a PDF contains XFA forms,
  // and placeholder bases it passes to the URL parser. Never requested.
  "www.xfa.org",
  "ns.adobe.com",
  "example.com",
  "foo.bar",
]);

// Code-level markers of the paths Lite must not have. The page's own wording
// ("no analytics, tracking…") is prose, so these match code and routes, not words.
const FORBIDDEN_PATTERNS = [
  { label: "product API route", re: /["'`]\/api\// },
  { label: "sign-in / account route", re: /["'`]\/(signin|sign-in|login|account|auth)\b/i },
  { label: "billing route or provider", re: /["'`]\/(billing|checkout|credits|plans)\b|stripe\.com|js\.stripe/i },
  { label: "beacon (tracking) call", re: /navigator\.sendBeacon|\bsendBeacon\(/ },
  {
    label: "analytics / tracking / error-reporting service",
    re: /google-analytics|googletagmanager|gtag\(|\bsentry\b|@sentry|posthog|segment\.(io|com)|mixpanel|amplitude\.com|plausible\.io|hotjar|datadoghq|bugsnag|rollbar|newrelic|vercel-insights|_vercel\/insights/i,
  },
  { label: "full-edition demo user", re: /demo@claimatlas\.local/ },
  { label: "full-edition sample map", re: /Sample map — attention mechanisms/ },
];

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

function corpusTitles() {
  const manifest = join(repoRoot, "prisma/corpus/manifest.json");
  if (!existsSync(manifest)) return [];
  const { papers = [] } = JSON.parse(readFileSync(manifest, "utf8"));
  return papers.map((p) => p.title).filter((t) => typeof t === "string" && t.length >= 12);
}

export function inspectArtifact(dir) {
  const problems = [];
  if (!existsSync(dir)) return { files: 0, problems: [`${dir} does not exist; run npm run lite:build first`] };
  const files = walk(dir);
  const titles = corpusTitles();

  for (const file of files) {
    const rel = relative(dir, file);
    const ext = extname(file).toLowerCase();
    const size = statSync(file).size;
    if (!ALLOWED_EXTENSIONS.has(ext)) problems.push(`${rel}: file type ${ext || "(none)"} is not allowed in Lite`);

    if (/(^|\/)(api|signin|account|billing|maps|upload)(\/|$|\.html$)/.test(rel)) {
      problems.push(`${rel}: full-edition route shipped in Lite`);
    }
    const text = [".html", ".js", ".css", ".txt"].includes(ext) ? readFileSync(file, "utf8") : "";
    const runtime = isWebLlmRuntime(rel, text);
    const isPdfReader = ext === ".js" && text.includes(PDF_READER_MARKER);
    const limit = runtime ? MAX_WEBLLM_RUNTIME_BYTES : isPdfReader ? MAX_PDF_READER_BYTES : MAX_FILE_BYTES;
    if (size > limit) {
      problems.push(`${rel}: ${size} bytes is larger than this Lite asset should be`);
    }
    for (const { label, re } of FORBIDDEN_PATTERNS) {
      const match = text.match(re);
      if (match) problems.push(`${rel}: ${label} (${JSON.stringify(match[0])})`);
    }
    for (const title of titles) {
      if (text.includes(title)) problems.push(`${rel}: bundled corpus paper "${title}"`);
    }
    for (const [url, host] of text.matchAll(/https?:\/\/([^/\s"'`)\\]+)[^\s"'`)\\]*/g)) {
      const name = host.split("@").pop().split(":")[0].toLowerCase();
      // Single-label hosts ("https://a", "http://n") are URL-parser feature tests.
      if (!name.includes(".")) continue;
      // Allow only the URL prefix used to construct requests from configured IDs in client code.
      const examplePrefix = rel.startsWith("_next/static/chunks/") && ext === ".js" && url === "https://arxiv.org/pdf/";
      if (!INERT_HOSTS.has(name) && !isModelReference(url, runtime) && !examplePrefix) {
        problems.push(`${rel}: reference to outside host ${name}`);
      }
    }
  }
  return { files: files.length, problems };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { files, problems } = inspectArtifact(outDir);
  if (problems.length > 0) {
    console.error(`Lite artifact check FAILED (${problems.length} problem(s) in ${relative(repoRoot, outDir)}):`);
    for (const p of problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`Lite artifact check passed: ${files} files in ${relative(repoRoot, outDir)}; no bundled data or server paths, and only approved arXiv, model and framework URLs.`);
}
