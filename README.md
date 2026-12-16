# ClaimAtlas

ClaimAtlas turns **one paper — or one of your own claims — into a verifiable map** of supporting and contradicting evidence, drawn from a curated arXiv corpus. Every evidence link carries its relation (SUPPORTS / CONTRADICTS / EXTENDS / BACKGROUND), an exact quote, and a review state you control; the finished map exports as a Markdown literature-review scaffold.

Status: feature-complete course bar — both graded workflows (W1, W2) demo end-to-end. See the [PRD](PRD.md), [TDD](TDD.md), and [ROADMAP](ROADMAP.md), and the [architecture overview](docs/architecture.md) — a system diagram and an entity relationship diagram, both drawn from the current code.

## Who it is for

- **Researchers and students writing a literature review**: upload the paper you're working from, check the extracted claims against the corpus, keep the evidence that holds up (✓ Verify / ✕ Reject), and export a Markdown scaffold with quotes and citations.
- **Anyone with a hypothesis**: state the claim yourself (claim-first), and ClaimAtlas assembles the corpus evidence around it — supporting and contradicting — without needing a source paper.
- **Course/teaching settings**: every judgment is visible — edge states are recorded as verification events with your user id, so a map shows what was machine-proposed vs human-verified.

## Stack

Next.js 16 (App Router, TypeScript) · Prisma 7 + PostgreSQL 16 · worker container (tsx job runner) · Docker Compose · Ollama Cloud (`gpt-oss:20b`) for hosted claim extraction with a deterministic mock fallback.

## Setup

Prerequisites: Node 22, Docker with Compose, npm.

```sh
cp .env.example .env        # fill in values (see the table below; OLLAMA_API_KEY is optional)
npm ci
docker compose up --build   # postgres → migrate (migrations + seed) → web → worker
```

- Web: http://localhost:3000 · Health: http://localhost:3000/api/health
- Seed data: demo user `demo@claimatlas.local` (PRO plan with a ledger grant), sample corpus papers, one sample map.
- Migrations/seed run automatically in compose; standalone: `npm run db:migrate`, `npm run db:seed`.

For development without compose: `npm run dev` (web on :3000) plus `npm run worker` (extraction loop) — the worker reads `OLLAMA_API_KEY` from its environment; source `.env` first (`set -a; source .env; set +a`).

## Environment variables

Safe example values — all of these live in `.env` (git-ignored); [.env.example](.env.example) is the template.

| Variable | Safe example value | Used by | Notes |
|---|---|---|---|
| `DATABASE_URL` | `postgresql://claimatlas:claimatlas@localhost:5432/claimatlas` | web, worker, migrations | main Postgres connection; port 5432 is the compose postgres |
| `TEST_DATABASE_URL` | `postgresql://claimatlas:claimatlas@localhost:5433/claimatlas` | integration tests | must point at the compose test DB (:5433), never the main DB |
| `OLLAMA_API_KEY` | `1f12…` (your Ollama Cloud key) | worker | server-only, never `NEXT_PUBLIC_*`; unset/empty ⇒ the mock provider runs and hosted extraction is refused for non-entitled tiers |
| `OLLAMA_BASE_URL` | `https://ollama.com` | worker | hosted endpoint; only honored when `OLLAMA_API_KEY` is set |
| `OLLAMA_MODEL` | `gpt-oss:20b` | worker | hosted extraction model |
| `AUTH_SECRET` | `dev-only-change-me` (set a real random string outside dev) | web | HMAC key for the signed session + OAuth-state cookies |
| `AUTH_GOOGLE_ID` | `xxxx.apps.googleusercontent.com` | web | empty ⇒ sign-in button redirects home with a friendly "not configured" message |
| `AUTH_GOOGLE_SECRET` | `GOCSPX-xxxx` | web | pair with `AUTH_GOOGLE_ID` |
| `STORAGE_PATH` | `/data/uploads` | web (defined) | reserved for file storage; current code extracts PDF text in-memory and does not write files |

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

## Enable Google sign-in

1. Open <https://console.cloud.google.com/apis/credentials> → **Create credentials → OAuth client ID → Web application**.
2. Add authorized redirect URI: `http://localhost:3000/api/auth/google/callback` (one per port you serve on).
3. Copy the client ID and secret into `.env`:

   ```sh
   AUTH_GOOGLE_ID=xxxx.apps.googleusercontent.com
   AUTH_GOOGLE_SECRET=GOCSPX-xxxx
   ```

4. Restart the web server — the header's **Sign in with Google** button runs the real flow.

When sign-in is not configured, the button bounces back to the workspace with a friendly banner ("Google sign-in is not configured — add AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET to .env (see README), then restart the server") instead of a raw error page. The session cookie is HMAC-signed with `AUTH_SECRET` (7-day expiry); no adapter tables — the anonymous `User` row is retained with `mergedIntoUserId` for audit (TDD §2, D5).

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
