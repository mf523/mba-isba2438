# AGENTS.md

## What this repo is

- **One program.** The repo root IS ClaimAtlas (the assessed app) — `src/`, `prisma/`, `e2e/`, `docs/` at root; `assignment1/` was removed by owner decision. Root docs (`PRD.md`, `TDD.md`, `ROADMAP.md`, `PR-FAQ.md`) are program artifacts, not app docs; `course_requirements/` is the grading contract.
- **Deadline Dec 15, 2026.** Scope rule (ROADMAP §2): build the course bar (`course_requirements/*`) first; PRD extras are stretch. Slippage cuts stretch, never `func.md` 3.x.

## Where to work — role → branch → worktree (team-mechanisms §9; hard rule)

| Session type | Branch | Workspace |
|---|---|---|
| TPM / docs | `docs/tpm` | main checkout (`…/mba-isba2438`) |
| SE engineer | `feat/wo-<id>-<slug>` from `origin/main` | worktree `…/mba-isba2438-se` |
| PM/PE hat sessions | none — recommendations only, **never commit** | any |
| Red-hat review | none — read-only | any |

- Trunk `main` is **PR-only**; a PR must cite the FR + TDD decision it implements; red-hat pass before merge.
- Never switch another role's branch in your worktree; hand off through merged PRs. Compose runs **only** in the SE worktree.
- Single-writer lanes: `tpm/` ← TPM · `pm/` ← PM hat · `pe/` ← PE hat · `claimatlas/docs/ai-devlog/` ← the engineering session that did the work · `prompts/<role>.md` = your session prompt log (course evidence — append your prompts).
- `tpm/work-queue.md` is the only work channel for the engineer: read it first, claim via PR description + devlog, never work unqueued items.
- `tpm/runs/` are append-only daily logs — never edit old runs. Status tables: traffic light in column 2 (🟢🟡🔴⚪, team-mechanisms §2.3).

## claimatlas at repo root (owner decision, 2026-12-15)

- All app paths are root-relative now: `src/…`, `prisma/…`, `e2e/…`, `docs/…` (the old `claimatlas/` prefix is gone from configs and CI). Historical logs (`tpm/`, devlog sessions before #21) still mention `claimatlas/…` — that's the old layout, leave them.

## claimatlas — commands (run inside `claimatlas/`)

- Node 22. `npm ci` first — **postinstall runs `prisma generate`, which emits the client to `src/generated/prisma/client`** (custom output path). Never hand-edit it; after any `schema.prisma` change run `npx prisma generate`; `typecheck` fails without it.
- `npm run dev` (Next) · `npm run worker` (tsx job runner) · `npm run lint` · `npm run typecheck` · `npm test` (unit only) · `npm run test:integration`.
- Integration tests need Postgres at **:5433**: `docker compose --profile test up -d postgres-test` (CI uses a service container instead).
- Full stack: `docker compose up --build` (postgres → migrate+seed → web → worker); health at `:3000/api/health`. Migration/seed helpers: `npm run db:migrate`, `npm run db:seed` (idempotent).

## Next.js 16 — not what you remember

`claimatlas/AGENTS.md` carries the generated warning: APIs/conventions differ from training data. **Read `claimatlas/node_modules/next/dist/docs/` before writing app code.**

## Hard requirements (grade-affecting — func.md / TDD)

- All DB access via Prisma in route handlers; the UI never touches PostgreSQL directly (func 3.3).
- Errors go through `src/lib/http` (`ApiError` + `parseJsonBody`, Zod): uniform envelope `{error:{code,message,fieldErrors?}}` with 400/401/402/403/404/409/422 (func 3.6). Never ad-hoc error shapes.
- Two user workflows must demo end-to-end (func 3.4): W1 upload→map→verify/reject, W2 claim-first map; `GET /maps/:id` returns multi-model related data in one query plan.
- `OLLAMA_API_KEY` is **server-only** (never `NEXT_PUBLIC_*`). Ollama Cloud supports **no structured outputs** → JSON-in-prompt + Zod parse + one repair round-trip (TDD D1). `MockProvider` is the demo-safe default; don't silently swap providers in prod paths.
- Seeded corpus is real arXiv text under license — keep attribution (NFR-6).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
