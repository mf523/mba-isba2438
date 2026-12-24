# ClaimAtlas

ClaimAtlas turns **one paper — or one of your own claims — into a verifiable map** of supporting and contradicting evidence, drawn from a curated arXiv corpus. Every evidence link carries its relation (SUPPORTS / CONTRADICTS / EXTENDS / BACKGROUND), an exact quote, and a review state you control; the finished map exports as a Markdown literature-review scaffold.

Status: feature-complete course bar — both graded workflows (W1, W2) demo end-to-end. See the [PRD](PRD.md), [TDD](TDD.md), and [ROADMAP](ROADMAP.md), and the [architecture overview](docs/architecture.md) — a system diagram and an entity relationship diagram, both drawn from the current code.

### ClaimAtlas Lite (separate edition, in progress)

[ClaimAtlas Lite](lite/README.md) is a separate, browser-only edition built from `lite/` as a static site (`npm run lite:build`). Its promise is "Your papers never leave your computer." It has no server, database, accounts or bundled data. Everything a user creates stays in their own browser unless they save it to a file (Markdown or a map file), under `claimatlas-lite:` storage keys and a `claimatlas-lite` IndexedDB database, and is never shared with this full edition. Everything else in this README is about the full edition, which Lite leaves unchanged. Spec: [pm/lite-prd.md](pm/lite-prd.md).

## Who it is for

- **Researchers and students writing a literature review**: upload the paper you're working from, check the extracted claims against the corpus, keep the evidence that holds up (✓ Verify / ✕ Reject), and export a Markdown scaffold with quotes and citations.
- **Anyone with a hypothesis**: state the claim yourself (claim-first), and ClaimAtlas assembles the corpus evidence around it — supporting and contradicting — without needing a source paper.
- **Course/teaching settings**: every judgment is visible — edge states are recorded as verification events with your user id, so a map shows what was machine-proposed vs human-verified.

## Stack

Next.js 16 (App Router, TypeScript) · Prisma 7 + PostgreSQL 16 · worker container (tsx job runner) · Docker Compose · a local Ollama server (`deepseek-v4.1-flash:cloud`, thinking at maximum) for claim extraction and evidence judging, with a deterministic sentence-split fallback when the model is unreachable.

## Setup

Prerequisites: Node 22, Docker with Compose, npm.

```sh
cp .env.example .env        # see the table below
echo "AUTH_SECRET=$(openssl rand -hex 32)" >> .env   # required; generates your own secret
npm ci
docker compose up --build   # postgres → migrate (migrations + seed) → web → worker
```

- Web: http://localhost:3000 · Health: http://localhost:3000/api/health
- Seed data: demo user `demo@claimatlas.local` (PRO plan with a ledger grant), sample corpus papers, one sample map.
- Migrations/seed run automatically in compose; standalone: `npm run db:migrate`, `npm run db:seed`.

For development without compose: `npm run dev` (web on :3000) plus `npm run worker` (extraction loop). Both talk to the Ollama server on this machine (`http://127.0.0.1:11434`) — no API key. From inside Docker the worker reaches the host at `http://host.docker.internal:11434`.

### Quick start: try an example

On the home page, click **Try an example paper** beside **Upload a paper**. In one click, ClaimAtlas fetches [Attention Is All You Need](https://arxiv.org/pdf/1706.03762) from arXiv, uses the normal upload and extraction pipeline, selects the first three claims, builds their evidence map, and opens it. The PDF is fetched only when clicked and is not bundled in the repo. If arXiv cannot be reached, the page shows an error so you can retry or upload a downloaded copy yourself.

## Environment variables

Safe example values — all of these live in `.env` (git-ignored); [.env.example](.env.example) is the template.

| Variable | Safe example value | Used by | Notes |
|---|---|---|---|
| `DATABASE_URL` | `postgresql://claimatlas:claimatlas@localhost:5432/claimatlas` | web, worker, migrations | main Postgres connection; port 5432 is the compose postgres |
| `TEST_DATABASE_URL` | `postgresql://claimatlas:claimatlas@localhost:5433/claimatlas` | integration tests | must point at the compose test DB (:5433), never the main DB |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | worker, web | the Ollama server on this machine; defaults there, refuses any non-local host |
| `OLLAMA_DOCKER_BASE_URL` | `http://host.docker.internal:11434` | compose | what the containers use to reach the host's Ollama |
| `AUTH_SECRET` | none; generate with `openssl rand -hex 32` | web | required, Compose will not start without it; HMAC key for the signed session cookie |
| `STORAGE_PATH` | `/data/uploads` | web (defined) | reserved for file storage; current code extracts PDF text in-memory and does not write files |

## Workflow 1 — start from a paper (upload → map → verify → export)

1. Open **/upload** (Workspace → "Upload a paper"), attach a text PDF (≤ 50 MB), upload. The server extracts and normalizes the text; broken PDFs fail honestly with a reason and can be retried.
2. The extraction job runs (Ollama model, or sentence-split fallback when Ollama is unreachable) and the page lists the paper's **claims**.
3. Tick the claims worth mapping (preselected), give the map a title (optional), press **Build map** — the map is created with your claims and matched against the corpus (expansion creates evidence edges).
4. On the map page: click a claim to open the **Inspector**; each evidence edge shows relation, paper, confidence, and the exact quote — press **✓ Verify** or **✕ Reject** to record your review.
5. **Promote** more claims from the tray (corpus claims not yet on the map), **✕** removes a claim from the map, edit/delete your own authored claims inline, rename or delete the map from the header.
6. **Export Markdown** downloads the map as a literature-review scaffold with quotes and verification states.

## Workflow 2 — start from your own claim (claim-first)

1. Open **/maps/new** ("Start from your own claim") and state the claim (≤ 500 chars). Your text is kept as an **auto-draft** in browser localStorage — a refresh restores it.
2. Optionally press **Save draft** to keep it in the **saved-drafts list** (reusable and deletable; if stored drafts are ever unreadable, the page shows a reset notice).
3. Press **Create claim map** — the claim becomes the map's **root claim** (no paper needed) and the corpus is expanded around it.
4. Verify/reject evidence and export exactly as in Workflow 1.

## Persistence check (manual, full Docker stack)

All data lives in Postgres (named volume `claimatlas_pgdata`) and survives a full compose teardown. To check it by hand on the running stack:

1. **Create something.** Start from your own claim at http://localhost:3000/maps/new — write a claim, press **Create claim map**, and note the map's title.
2. **Tear the stack down** (containers removed, the volume kept):
   ```sh
   docker compose down
   ```
3. **Bring it back up:**
   ```sh
   docker compose up -d
   ```
   and wait for health: `docker compose ps` shows `web … (healthy)`.
4. **Verify.** Open http://localhost:3000 — the map from step 1 is still in "Your maps" with its claims and evidence intact, still there under the same browser (the device cookie identifies you; the volume kept the rows).

The same flow was verified from a clean clone with image builds — devlog session #13.

## Accounts: email & password

Sign in from the header — **Sign in → `/signin`** — where you can either:

- **Sign up** with an email and a password (8+ characters, stored as a salted `scrypt` hash — never plaintext), or
- **Sign in** to an existing account.

Signing up or in from the same browser carries everything you made anonymously — maps, uploaded papers, claims, credits — into the account (the anonymous `User` row is kept with `mergedIntoUserId` for audit). **Sign out** from the header returns the browser to anonymous mode. Anonymous use stays fully available without an account (uploads capped at 3/hour). Sessions are HMAC-signed cookies keyed by `AUTH_SECRET` (7-day expiry); no external identity provider is involved (TDD §2, D5).

## Tests

```sh
npm run lint && npm run typecheck && npm test   # fast local gates

docker compose --profile test up -d postgres-test
DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas \
TEST_DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas \
  npm run test:integration
docker compose --profile test down

scripts/e2e-local.sh   # full CI-parity: lint/typecheck/unit/integration + Playwright (W1, W2, failure path, mutations, auth, drafts)
```

CI runs the same suite (plus `next build`) on every push/PR.

## License

MIT — see the [LICENSE](LICENSE).
