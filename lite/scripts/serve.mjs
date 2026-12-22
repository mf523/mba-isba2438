#!/usr/bin/env node
// Serves the built Lite site (lite/out) as plain static files, the way any
// static host would. Used by the Lite browser tests; it has no API routes.
// Usage: node lite/scripts/serve.mjs [port]
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../out");
const port = Number(process.argv[2] ?? process.env.LITE_PORT ?? 3200);
const basePath = process.env.CLAIMATLAS_LITE_BASE_PATH ?? "";
if (basePath && !/^\/[A-Za-z0-9._/-]+$/.test(basePath)) {
  throw new Error("CLAIMATLAS_LITE_BASE_PATH must be empty or an absolute URL path");
}
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

async function resolveFile(urlPath) {
  let pathname = decodeURIComponent(urlPath.split("?")[0]);
  if (basePath) {
    if (pathname !== basePath && !pathname.startsWith(`${basePath}/`)) return null;
    pathname = pathname.slice(basePath.length) || "/";
  }
  const clean = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
  const candidate = join(root, clean);
  if (candidate !== root && !candidate.startsWith(root + sep)) return null;
  for (const path of [candidate, join(candidate, "index.html"), `${candidate}.html`]) {
    try {
      if ((await stat(path)).isFile()) return path;
    } catch {
      // try the next form
    }
  }
  return null;
}

createServer(async (req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  const file = await resolveFile(req.url ?? "/");
  const path = file ?? join(root, "404.html");
  try {
    const body = await readFile(path);
    res.writeHead(file ? 200 : 404, { "content-type": TYPES[extname(path)] ?? "application/octet-stream" });
    res.end(req.method === "HEAD" ? undefined : body);
  } catch {
    res.writeHead(404).end("Not found. Run npm run lite:build first.");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`ClaimAtlas Lite (static) on http://127.0.0.1:${port}${basePath}/`);
});
