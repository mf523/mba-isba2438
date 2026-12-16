# AI devlog — ClaimAtlas

Evidence trail for the Viber Coding Agent sessions (submission requirement). One entry per session; a good entry records date, prompt intent, output, and review verdict.

| Date | Session | Scope | Verdict |
|---|---|---|---|
| 2026-12-03 | [#0 M0.1+M0.2 skeleton](2026-12-03.md) | repo scaffold, CI skeleton, Prisma schema v1 + migration + seed, Compose topology | verified end-to-end |
| 2026-12-03 | [#1 M0.3 tests + envelope + license](2026-12-03.md#session-1--m03-tests--error-envelope--license-pe-gaps-g2g6) | MIT license, error envelope + parseJsonBody, unit + integration tests, CI against real Postgres | verified |
| 2026-12-03 | [#2 PE review M0.1–M0.3 + fix pass](2026-12-03.md#session-2--pe-review-of-m01m03--fix-pass-wo-001-unblock-conditions) | PE findings fixed, WO-001 unblocked | verified |
| 2026-12-03 | [#3 WO-001 corpus + provider contract](2026-12-03.md#session-3--wo-001-delivered-m04-corpus--provider-contract-test--pm-demo) | 20-paper arXiv corpus (licensed), provider contract test, PM demo | verified |
| 2026-12-03 | [#4 WO-002 upload → parse → extract](2026-12-03.md#session-4--wo-002-delivered-upload--parse--extract-honest-failure-states) | upload pipeline, honest failure states, extraction orchestrator | verified |
| 2026-12-03 | [#5 WO-003 CRUD API surface](2026-12-03.md#session-5--wo-003-delivered-crud-api-surface--validation-envelope-audit-m3) | maps/claims/edges CRUD, cursor pagination, idempotency keys | verified |
| 2026-12-03 | [#6 WO-004 W1+W2 UI](2026-12-03.md#session-6--wo-004-delivered-workflows-w1w2-ui--the-graded-core-audit-m4) | the graded core: upload→map→verify + claim-first flows, SSE canvas | verified |
| 2026-12-03 | [#7 WO-005 persistence restart demo](2026-12-03.md#session-7--wo-005-delivered-persistence-restart-demo-audit-m5) | scripted restart demo (demo-restart.sh), captured double run | verified |
| 2026-12-03 | [#8 PE review WO-001…WO-006](2026-12-03.md#session-8--pe-review-executed-wo-001wo-006-closed-4-findings-fixed) | queue items CLOSED, 4 findings fixed | verified |
| 2026-12-03 | [#9 WO-007 hardening](2026-12-03.md#session-9--pe-directive-fix-them-now-wo-007-hardening-follow-ups) | Claim.userId scoping, map rate limit, SSE canvas events | verified |
| 2026-12-15 | [#13 round 1: TPM history to main + clean-clone Compose proof](2026-12-15.md#session-13--deadline-day-round-1-tpm-history-to-main--clean-clone-compose-proof-owner-directed) | docs/tpm fast-forwarded to main; W1+W2 + restart persistence proven on full compose stack from clean clone | verified end-to-end |
| 2026-12-15 | [#14 round 2: validation envelopes + request logs](2026-12-15.md#session-14--round-2-uniform-validation-envelopes--per-request-log-line-owner-directed) | 7 routes off raw .parse(), ZodError → 422, withLogging on all 18 routes, 13 new tests | verified |
| 2026-12-15 | [#15 round 3: claim-draft LocalStorage](2026-12-15.md#session-15--round-3-claim-draft-localstorage-on-start-from-your-own-claim-owner-directed) | auto-draft save/restore with corrupt/empty handling, 7 unit + e2e | verified |
| 2026-12-15 | [#16 round 4: destructive UI + nav + component split](2026-12-15.md#session-16--round-4-destructive-mapclaimupload-ui--header-nav--map-page-component-split-owner-directed) | map rename/delete, own-claim edit/delete, upload delete, header nav, map page split into prop-driven components | verified |
| 2026-12-15 | [#17 round 5: visible saved-drafts list](2026-12-15.md#session-17--round-5-visible-saved-drafts-list-on-the-claim-first-page-owner-directed) | Save draft + reuse/delete list, empty state, corrupt-reset notice, 9 unit + e2e | verified |
| 2026-12-15 | [#18 round 6: architecture docs + devlog index](2026-12-15.md#session-18--round-6-architecture-docs--devlog-index--stale-doc-sweep-owner-directed) | docs/architecture.md (Mermaid system + ERD from current code), README link, index rebuild, stale-note sweep | verified |
| 2026-12-15 | [#19 round 7: README rewrite + repo-root README](2026-12-15.md#session-19--round-7-readme-rewrite-from-the-current-code--repo-root-readme-owner-directed) | claimatlas README rewritten from current code (audience, setup, W1/W2 step-by-step); root README pointing to it | verified |
| 2026-12-15 | [#20 round 8: architecture corrections](2026-12-15.md#session-20--round-8-architecture-page-corrected-against-the-code-owner-directed) | removed non-existent behaviors (crawl, file storage, worker-authored edges, orchestrator placement); added users, responsibility table, request walk-through | verified |
| 2026-12-15 | [#21 round 9: repo flattened + friendly sign-in + README persistence/env](2026-12-15.md#session-21--round-9-repo-flattened-to-claimatlas--friendly-unconfigured-sign-in--readme-persistenceenv-owner-directed) | assignment1 removed, claimatlas/ → root (106 renames, CI/AGENTS re-rooted); 501 → friendly authError redirect (+tests); README manual persistence steps + env table | verified |
