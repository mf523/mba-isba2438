# ClaimAtlas

ClaimAtlas turns **one paper — or one of your own claims — into a verifiable map** of supporting and contradicting evidence, drawn from a curated arXiv corpus. Every evidence link carries its relation (SUPPORTS / CONTRADICTS / EXTENDS / BACKGROUND), an exact quote, and a review state you control; the finished map exports as a Markdown literature-review scaffold.

Status: feature-complete course bar — both graded workflows (W1, W2) demo end-to-end. See the [PRD](../PRD.md), [TDD](../TDD.md), and [ROADMAP](../ROADMAP.md) in the repo root, and the [architecture overview](docs/architecture.md) — a system diagram and an entity relationship diagram, both drawn from the current code.

## Who it is for

- **Researchers and students writing a literature review**: upload the paper you're working from, check the extracted claims against the corpus, keep the evidence that holds up (✓ Verify / ✕ Reject), and export a Markdown scaffold with quotes and citations.
- **Anyone with a hypothesis**: state the claim yourself (claim-first), and ClaimAtlas assembles the corpus evidence around it — supporting and contradicting — without needing a source paper.
- **Course/teaching settings**: every judgment is visible — edge states are recorded as verification events with your user id, so a map shows what was machine-proposed vs human-verified.

## Stack

Next.js 16 (App Router, TypeScript) · Prisma 7 + PostgreSQL 16 · worker container (tsx job runner) · Docker Compose · Ollama Cloud (`gpt-oss:20b`) for hosted claim extraction with a deterministic mock fallback.

## Setup

Prerequisites: Node 22, Docker with Compose, npm.

```sh
cp .env.example .env        # add OLLAMA_API_KEY for hosted extraction (without it the app runs the mock provider)
npm ci
docker compose up --build   # postgres → migrate (migrations + seed) → web → worker
```

- Web: http://localhost:3000 · Health: http://localhost:3000/api/health
- Seed data: demo user `demo@claimatlas.local` (PRO plan with a ledger grant), sample corpus papers, one sample map.
- Migrations/seed run automatically in compose; standalone: `npm run db:migrate`, `npm run db:seed`.

For development without compose: `npm run dev` (web on :3000) plus `npm run worker` (extraction loop) — the worker reads `OLLAMA_API_KEY` from its environment; source `.env` first (`set -a; source .env; set +a`).

### Accounts

The app works **anonymously** out of the box: a device cookie identifies you, with a cap of 3 uploads/hour. **Google sign-in** is optional — registered users bypass the cap and get a 5-paper hosted-extraction trial (a header badge shows "hosted trial N/5 left"). Signing in **merges** your anonymous maps, papers, claims, and credit ledger into the real account. Setup steps: [Enable Google sign-in](#enable-google-sign-in).

## Workflow 1 — start from a paper (upload → map → verify → export)

1. Open **/upload** (Workspace → "Upload a paper"), attach a text PDF (≤ 50 MB), upload. The server extracts and normalizes the text; broken PDFs fail honestly with a reason and can be retried.
2. The extraction job runs (hosted model or mock) and the page lists the paper's **claims** with strength scores.
3. Tick the claims worth mapping (preselected), give the map a title (optional), press **Build map** — the map is created with your claims and matched against the corpus (expansion creates evidence edges).
4. On the map page: click a claim to open the **Inspector**; each evidence edge shows relation, paper, confidence, and the exact quote — press **✓ Verify** or **✕ Reject** to record your review.
5. **Promote** more claims from the tray (corpus claims not yet on the map), **✕** removes a claim from the map, edit/delete your own authored claims inline, rename or delete the map from the header.
6. **Export Markdown** downloads the map as a literature-review scaffold with quotes and verification states.

## Workflow 2 — start from your own claim (claim-first)

1. Open **/maps/new** ("Start from your own claim") and state the claim (≤ 500 chars). Your text is kept as an **auto-draft** in browser localStorage — a refresh restores it.
2. Optionally press **Save draft** to keep it in the **saved-drafts list** (reusable and deletable; if stored drafts are ever unreadable, the page shows a reset notice).
3. Press **Create claim map** — the claim becomes the map's **root claim** (no paper needed) and the corpus is expanded around it.
4. Verify/reject evidence and export exactly as in Workflow 1.

## Persistence demo

Records live in a named Docker volume (`pgdata`) and survive a full compose teardown. The scripted demo creates a map and a claim through the public API, runs `docker compose down` (containers removed, volume kept), brings the stack back, and verifies the same records are served under the same device cookie:

```sh
scripts/demo-restart.sh first    # exit 0, prints PASS
scripts/demo-restart.sh second   # safe to repeat — unique map per run
```

A captured green double-run is in [docs/demo-restart-capture-2026-12-03.txt](docs/demo-restart-capture-2026-12-03.txt); the same flow was verified on the full compose stack from a clean clone — devlog session #13.

## Enable Google sign-in

1. Open <https://console.cloud.google.com/apis/credentials> → **Create credentials → OAuth client ID → Web application**.
2. Add authorized redirect URI: `http://localhost:3000/api/auth/google/callback` (one per port you serve on, e.g. `:3111` for the demo script).
3. Copy the client ID and secret into `claimatlas/.env`:

   ```sh
   AUTH_GOOGLE_ID=xxxx.apps.googleusercontent.com
   AUTH_GOOGLE_SECRET=GOCSPX-xxxx
   ```

4. Restart the dev server — the header's **Sign in with Google** button runs the real flow.

Unconfigured installs return an honest `501 NOT_IMPLEMENTED` envelope instead of crashing. The session cookie is HMAC-signed with `AUTH_SECRET` (7-day expiry); no adapter tables — the anonymous `User` row is retained with `mergedIntoUserId` for audit (TDD §2, D5).

## Tests

```sh
npm run lint && npm run typecheck && npm test   # fast local gates

docker compose --profile test up -d postgres-test
DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas \
TEST_DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas \
  npm run test:integration
docker compose --profile test down

scripts/e2e-local.sh   # full CI-parity: lint/typecheck/unit/integration + Playwright (W1, W2, failure path, mutations, drafts)
```

CI runs the same suite (plus `next build`) on every push/PR.

Environment variables (safe example values in [.env.example](.env.example)): `DATABASE_URL` · `OLLAMA_API_KEY` (server-only) · `OLLAMA_BASE_URL` · `OLLAMA_MODEL` · `AUTH_SECRET` · `AUTH_GOOGLE_ID` · `AUTH_GOOGLE_SECRET` · `STORAGE_PATH`.

## License

MIT — see the [LICENSE](../LICENSE) at the repository root.
