# ClaimAtlas Lite

ClaimAtlas Lite is the browser-only edition of ClaimAtlas: a static site that works on the papers on your own computer, with no server of ours. Product spec: [pm/lite-prd.md](../pm/lite-prd.md).

**Your papers never leave your computer.**

This folder is the first slice (Linear LRR-2). It contains the Lite page, the privacy promise and network disclosure, and the browser-local storage contract. Picking papers, the in-browser model, maps and export come in later slices.

## Lite and the full edition

| | Full edition (repo root) | Lite (`lite/`) |
|---|---|---|
| Build | `npm run build` → Next.js standalone server | `npm run lite:build` → static files in `lite/out/` |
| Server, API, database | Next.js API routes, PostgreSQL, worker | none, plain static files |
| Data shipped | seed corpus, demo user, sample map | none: no corpus, seed, PDF or sample map |
| Accounts, billing | sign-in, credits | none |
| Where user data lives | PostgreSQL | only this browser's `localStorage` (IndexedDB for paper text in later slices) |

The two editions share no code at runtime and no data. Lite is a separate Next.js app (`lite/app`, `lite/next.config.ts` with `output: "export"`) that reuses the repo's `node_modules`. The full edition's code, routes and build are unchanged. The only root changes are tooling: npm scripts, ignore patterns for `lite/.next` and `lite/out`, and a CI job.

## Network calls

Lite may make only these calls (PRD §5). The page lists them under the promise:

1. Loading the page itself.
2. A one-time model download, only after the user agrees (later slice).
3. Example papers from arXiv, only when the user clicks for them (later slice).

At this stage only (1) exists. There are no third-party scripts, analytics, tracking or error reporting. The list lives in `lib/network-policy.ts`, and the page and the tests both read it from there.

## Local data

All application state is kept in this browser, in `localStorage`, under keys that start with `claimatlas-lite:` (`lib/local-state.ts`):

- `claimatlas-lite:state` holds a versioned envelope: `{ schemaVersion, savedAt, state }`. The current `schemaVersion` is `1`.
- **Reload:** the state is read back on every page load. A first visit creates and saves an empty workspace.
- **Upgrades:** an older `schemaVersion` is upgraded one step at a time through `MIGRATIONS`, then saved in the current format. A later slice that changes the shape must bump `CURRENT_SCHEMA_VERSION` and add a migration from the previous version.
- **Damaged or incompatible data:** unreadable data, data in an unexpected shape, or data written by a newer Lite version is never guessed at and never erased automatically. The page shows an alert that explains the problem, with **Reset Lite data in this browser**. Reset removes only `claimatlas-lite:` keys and starts an empty workspace.
- **Blocked or full storage:** the page says that nothing will be kept, and offers **Try again**. No storage error is thrown to the page.
- **Isolation:** Lite never reads, writes or removes keys outside its prefix. The full edition's keys (`claimatlas.*`) are untouched even when both run on the same origin, for example during development.

## Commands

```sh
npm run lite:dev        # dev server on http://localhost:3200
npm run lite:build      # static export to lite/out, then the artifact check
npm run lite:check      # artifact check only (lite/scripts/check-artifact.mjs)
npm run lite:serve      # serve lite/out on http://127.0.0.1:3200, like a static host
npm run lite:test:e2e   # browser tests against the built site (needs lite:build first)
```

Unit tests for storage and the artifact check run with the rest of the repo's unit tests (`npm test`): `tests/unit/lite-local-state.test.ts` and `tests/unit/lite-artifact-check.test.ts`.

## What the checks guarantee

- **Artifact check** (`lite:build` / `lite:check`): the output contains only page file types (no PDF, JSON data or database files), no file over 1 MB, no full-edition route, no `/api/` call, no sign-in, account or billing route, no analytics, tracking, beacon or error-reporting code, no corpus paper title from `prisma/corpus/manifest.json`, no demo user, no sample map, and no URL to an outside host other than inert framework references (documentation links and XML namespaces).
- **Browser tests** (`lite/e2e/shell.spec.ts`): the first screen shows the exact promise and disclosure. State survives reloads and leaves full-edition keys alone. Corrupt and newer-version state fail visibly and reset without an uncaught error. Every network request is a same-origin GET for the page or its static assets, with no fetch, XHR, beacon or outside host.
