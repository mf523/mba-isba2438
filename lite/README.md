# ClaimAtlas Lite

ClaimAtlas Lite is the browser-only edition of ClaimAtlas: a static site that works on the papers on your own computer, with no server of ours. Product spec: [pm/lite-prd.md](../pm/lite-prd.md).

The daily browser-accessible build is a **pre-release preview**, not the stable
release governed by LRR-9. Its URL, deployed commit contract, and verification
rules are recorded in [docs/claimatlas-lite-preview.md](../docs/claimatlas-lite-preview.md).

**Your papers never leave your computer.**

This folder contains the Lite page, the browser-local storage contract, local model settings, and discovery across saved paper text. The PDF picker and paper processing are tracked in LRR-3. Maps and export come later.

## Lite and the full edition

| | Full edition (repo root) | Lite (`lite/`) |
|---|---|---|
| Build | `npm run build` → Next.js standalone server | `npm run lite:build` → static files in `lite/out/` |
| Server, API, database | Next.js API routes, PostgreSQL, worker | none, plain static files |
| Data shipped | seed corpus, demo user, sample map | none: no corpus, seed, PDF or sample map |
| Accounts, billing | sign-in, credits | none |
| Where user data lives | PostgreSQL | browser-local workspace, paper text and model files |

Lite runs as a separate Next.js static export (`lite/app`, `lite/next.config.ts`). It uses the repository's `node_modules` to build and stores its own browser data.

## Network calls

Lite may make only these calls (PRD §5). The page lists them under the promise:

1. Loading the page itself.
2. The model download from Hugging Face and GitHub, after the user agrees.
3. Example papers from arXiv, only when the user clicks for them (later slice).

The static page and optional model download are available now. The list in `lib/network-policy.ts` drives the first-screen disclosure and its browser test. The browser sends ordinary GET requests for pinned model files. Paper text, search queries and model judgments stay in the browser.

## Local judging

ClaimAtlas Lite uses [Phi-4-mini-instruct in WebLLM's q4f16 format](https://huggingface.co/mlc-ai/Phi-4-mini-instruct-q4f16_1-MLC/tree/c2ecf2bf3a81d201ccdbfb9019d67fb8f0dede52). The pinned files and WebGPU library total about 2.2 GB. The model requires a compatible WebGPU adapter with 16-bit shader support. WebLLM constrains its response to a JSON schema, and Lite checks the relation, the short reason, and the exact quote against the extracted passage.

1. In **Settings**, choose **Enable local judging**. The browser shows the model name and download size before requesting any model files.
2. Choose **Download model** to agree. **Continue with keywords** or Escape skips the download. During a download, **Stop download** cancels the current transfer and keeps any already saved files for an explicitly approved retry.
3. When all model files are available, the browser starts a worker using its local cache. Reloading reuses a complete cache without requesting model files. If files are missing on a later visit, the browser asks again before downloading them.
4. Choose **Remove downloaded model** in Settings to free that space, including any partial download. Lite reports the outcome and keeps the saved workspace, paper database and unrelated browser caches intact.

**Find related papers** searches finished papers using the retained paper records and extracted text from the LRR-3 collection format. Discovery reads the two stores in one read-only transaction. An empty workspace shows that there are no processed papers to search. With compatible WebGPU and a loaded model, a candidate can show a judged relation only when the model returns a valid record with a word-for-word quote from its source. Without a loaded model, or if a particular judgment fails, keyword matches are labeled **Related, not judged**. Declining consent, missing WebGPU, a download failure and a startup failure all leave keyword discovery available.

## Local data

Lite keeps workspace metadata in this browser's `localStorage`, under keys that start with `claimatlas-lite:` (`lib/local-state.ts`):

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

The model contract, keyword discovery, storage and artifact checks run with the repo's unit tests (`npm test`).

## What the checks guarantee

- **Artifact check** (`lite:build` / `lite:check`): the output contains only page file types (no PDF, JSON data or database files), a 1 MB limit for regular page files and a 6.5 MB limit for the deferred WebLLM runtime, no full-edition route, no `/api/` call, no sign-in, account or billing route, no analytics, tracking, beacon or error-reporting code, no corpus paper title from `prisma/corpus/manifest.json`, no demo user, no sample map, and only the pinned model asset URLs plus inert library and framework references.
- **Browser tests** (`lite/e2e/shell.spec.ts` and `lite/e2e/model.spec.ts`): the first screen shows the exact promise and disclosure. State survives reloads and leaves full-edition keys alone. Corrupt and newer-version state fail visibly and reset without an uncaught error. Loading the shell uses same-origin GETs. The model tests stage small fixture responses and verify exact request URLs after consent, zero model requests after a decline or when reusing the cache, removal isolation, and keyword links across the fallback paths.
