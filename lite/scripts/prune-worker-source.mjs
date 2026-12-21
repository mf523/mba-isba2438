#!/usr/bin/env node
// Turbopack compiles the PDF-reading Web Worker (lib/collection/pdf-worker.ts) into
// _next/static/chunks/, and also copies the worker's TypeScript source into
// _next/static/media/ as a side effect of `new URL("./pdf-worker.ts", import.meta.url)`.
// Nothing in the site refers to that copy. This removes such source copies only when
// no other output file names them; anything still referenced is left for the
// artifact check to reject.
//
// Usage: node lite/scripts/prune-worker-source.mjs [outDir]
import { readFileSync, readdirSync, statSync, existsSync, rmSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(here, "../out"));
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts"]);

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** Removes unreferenced TypeScript source copies under _next/static/media. Returns what it did. */
export function pruneWorkerSources(dir) {
  if (!existsSync(dir)) throw new Error(`${dir} does not exist; run next build lite first`);
  const files = walk(dir);
  const mediaDir = join(dir, "_next/static/media");
  const candidates = files.filter((f) => f.startsWith(mediaDir) && SOURCE_EXTENSIONS.has(extname(f)));
  const texts = files.filter((f) => [".html", ".js", ".css", ".txt"].includes(extname(f))).map((f) => readFileSync(f, "utf8"));
  const result = { removed: [], kept: [] };
  for (const file of candidates) {
    const rel = relative(dir, file);
    if (texts.some((text) => text.includes(basename(file)))) {
      result.kept.push(rel);
    } else {
      rmSync(file);
      result.removed.push(rel);
    }
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { removed, kept } = pruneWorkerSources(outDir);
    for (const rel of removed) console.log(`removed unreferenced worker source ${rel}`);
    for (const rel of kept) console.log(`kept ${rel}: it is referenced by the site (the artifact check will reject it)`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
