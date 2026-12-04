# PE review package — M1 work orders WO-001…WO-005

One-stop entry point for the PE review gate. All five queued work orders are
DONE (CI green, merged rebase to `main`). Review per WO below; each row gives
the PR, merge commit, acceptance evidence, and a local verification command.

Repo: `mf523/mba-isba2438` · merge method: rebase · CI: lint / typecheck /
unit / integration / `next build` / Playwright e2e (all green on every merge).

| WO | Increment | PR | Merged as | Status |
|----|-----------|----|-----------|--------|
| WO-001 | 20-paper arXiv corpus + provider layer (mock/hosted) | [#2](https://github.com/mf523/mba-isba2438/pull/2) | `ce2222b` | DONE — review pending |
| WO-002 | Upload + parse + extraction queue (func 3.1 foundation) | [#4](https://github.com/mf523/mba-isba2438/pull/4) | `280ca37` | DONE — review pending |
| WO-003 | Full CRUD API + validation envelope + idempotency + billing (audit M3) | [#6](https://github.com/mf523/mba-isba2438/pull/6) | `af1050a` | DONE — review pending |
| WO-004 | Workflows W1+W2 UI — the graded core (audit M4) | [#8](https://github.com/mf523/mba-isba2438/pull/8) | `d480a74` | DONE — review pending |
| WO-005 | Persistence restart demo (audit M5) | [#11](https://github.com/mf523/mba-isba2438/pull/11) | `b0fe487` | DONE — review pending |

## Per-WO acceptance evidence

**WO-001** — provider-contract tests (`npm test`); corpus seeded via
`npm run db:seed` (20 arXiv papers, `textNormalized` populated). Devlog
sessions #0–#4 in `claimatlas/docs/ai-devlog/2026-12-03.md`.

**WO-002** — upload flow integration tests (413/422/403/401, corrupt-PDF
honest FAILED, NFR-9 rate limit):

```sh
TEST_DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5433/claimatlas \
  npm run test:integration
```

(start `docker compose --profile test up -d postgres-test` first; migrate the
test DB with `DATABASE_URL=<test-url> npx prisma migrate deploy` — note
`prisma.config.ts` reads only `DATABASE_URL`.) Real-PDF acceptance: arXiv
`1706.03762` uploaded through the running stack → 201 OK + extraction job
claimed. Devlog session #2.

**WO-003** — func 3.4 single-query multi-model retrieval in
`GET /api/v1/maps/:id`; idempotent verify; race-safe top-up (5 parallel
same-key top-ups → exactly one ledger entry, tested). Same test command as
WO-002. Devlog session #5.

**WO-004** — Playwright e2e W1 + W2 + failure path:

```sh
DATABASE_URL=postgresql://claimatlas:claimatlas@localhost:5432/claimatlas \
  npm run test:e2e
```

(needs compose postgres on :5432; Playwright starts its own web server + you
need a worker: `DATABASE_URL=<url> npm run worker &`). Three bugs the e2e
suite caught and fixed are documented in devlog session #6 — worth reading
for review: browser heuristic caching of GETs (now `no-store` everywhere),
non-deterministic edge ordering in `GET /maps/:id`, and the inspector overlay
covering the Export link. SSE deferred to polling (2s) per WO scope — flagged.

**WO-005** — persistence demo, green twice consecutively:

```sh
scripts/demo-restart.sh first && scripts/demo-restart.sh second
```

Capture: `claimatlas/docs/demo-restart-capture-2026-12-03.txt`. Arrangement
divergence (web on host because Docker image builds are deferred) documented
in README + script header. Devlog session #7.

## Standing risks / deferred work

1. **Docker image rebuilds** (`docker compose build web worker`) deferred
   until the host disk is freed — flagged since PR #4; devlog sessions #6–#7.
2. ~~CI e2e job~~ — DONE in this PR (`WO-006` in the queue).
3. TDD §12 SSE upgrade for the canvas is v2 scope (poll fallback v1 accepted
   per WO-004 scope).

## Review procedure (suggested)

1. Read the two graded-workflow flows end to end:
   `claimatlas/src/app/upload/page.tsx` (W1) and
   `claimatlas/src/app/maps/new/page.tsx` → `src/app/maps/[id]/page.tsx` (W2),
   with the API routes under `claimatlas/src/app/api/v1/`.
2. Run the e2e + integration suites locally (commands above).
3. Check the audit-M claims against devlog sessions #5–#7.
4. Flip each WO row in `tpm/work-queue.md` from
   "DONE — review pending" to REVIEW/CLOSED per your verdict.
