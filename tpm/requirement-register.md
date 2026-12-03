# Requirement Register — living gap register (all 5 course_requirement docs)

**Instrument owner:** [TPM] · statuses flip at each daily refresh against evidence (commits, CI, runs) · mitigation refs = [audit](course-requirements-audit.md) M1–M9 · A-hat per RACI §1.1.
**Last sync:** 14:22 Dec 3 · HEAD `38ab889` · branch `feat/m0.3-tests-license-envelope` pushed.

## tech_arch.md — A:[PE]

| Req | Status | Evidence | Gap → mitigation (due) |
|---|---|---|---|
| Next.js | ✅ | next 16.5.0 App Router | — |
| TypeScript | ✅ | tsconfig + `typecheck` script | — |
| React via Next | ✅ | react 19.3.1 | — |
| API endpoints | 🟡 | `/api/health` + envelope infra (`src/lib/http`) | CRUD routes → WO-003 (Dec 9) |
| Prisma | ✅ | 7.10.1, adapter-pg, 9 models, migration | — |
| PostgreSQL | ✅ | PG16 in compose, pgdata volume | — |
| Docker | ✅ | Dockerfile + compose, verified E2E on Colima | — |
| Git + GitHub | ✅ | public repo, feat branch pushed, PR flow live | verify CI green on PR (Dec 4) |
| Viber agent | ✅ | devlog, prompts/, work queue | — |
| Coherent integration | 🟡 | worker skeleton claims jobs; extraction not wired | WO-002 → WO-004 (Dec 8–11) |

## func.md — A:[PM]

| Req | Status | Evidence | Gap → mitigation (due) |
|---|---|---|---|
| 3.1 UI: identifiable actions, navigation, feedback | 🔴 | default `page.tsx` only | WO-004 W1+W2 UI (Dec 11) |
| 3.2a ≥3 meaningfully related models | ✅ | 9 models, FK relations, every relation used | — |
| 3.2b migrations + usable seed | 🟡 | migration ✓; seed = 2 papers, 1 map | 20-paper corpus → WO-001 (Dec 9) |
| 3.3a CRUD via API | 🔴 | only health route | WO-003 (Dec 9) |
| 3.3b UI never touches PG directly | ✅(by construction) | server-only route handlers; client has no PG access | keep enforced in review |
| 3.3c validation + proper responses | 🟡 | Zod + envelope + status-map tests ✅; no endpoints use them yet | WO-003 (Dec 9) |
| 3.4a ≥2 meaningful workflows | 🔴 | none | WO-004 (Dec 11) |
| 3.4b UI→API→Prisma→PG communication | 🟡 | chain exists for health only | WO-004 |
| 3.4c related-data retrieval across models | 🟡 | integration test "related-data consistency" ✓; no UI rendering yet | WO-004 |
| 3.5 persistence across restart + demo | 🟡 | pgdata volume ✓; stack verified; no restart demo | WO-005 (Dec 11) |
| 3.6 invalid input → meaningful feedback, no bad records | 🟡 | envelope + validation tests + unique-rejection test ✓ | wire into all endpoints (WO-003) |

## design_arch.md — A:[PE]

| Req | Status | Evidence | Gap → mitigation (due) |
|---|---|---|---|
| Explanation: problem, users, workflows | 🟡 | in PRD §1–2, TDD §1/§8 — scattered | consolidate Dec 14 (M8) |
| Explanation: component responsibilities, model relations, info flow | 🟡 | TDD §3/§5 (proposal-stage) | verify vs final code Dec 14 |
| Architecture diagram matching submitted code | 🔴 | none | M7 (Dec 14) |
| ER diagram matching submitted code | 🔴 | none | generate from schema at P2 freeze (Dec 11) |

## dev_workflow.md — A:[TPM]

| Req | Status | Evidence |
|---|---|---|
| Viber-driven incremental dev (define→scope→arch→models→implement→review→resolve→refine) | ✅ | queue, runs, daily cadence, red-hat rule, lane rule — operating day 1 |

## submission.md — A:[TPM]

| Item | Status | Gap → mitigation (due) |
|---|---|---|
| Public GitHub repo | ✅ | — |
| Dockerfile + Compose | ✅ | — |
| Prisma schema/migrations/seed | ✅ (seed thin) | WO-001 (Dec 9) |
| Implemented API endpoints | 🔴 | WO-003 (Dec 9) |
| README complete | 🟡 | missing: intended users, workflow-repro steps, license note → M8 (Dec 14) |
| Architecture diagram | 🔴 | M7 (Dec 14) |
| ER diagram | 🔴 | M7 (Dec 11) |
| Demo recording | 🔴 | M9 (Dec 14) |
| Viber dev history evidence | ✅ | curate P3 |

**Score: 13 ✅ · 11 🟡 · 8 🔴 — every 🔴 has a work order + date; the graded core is Dec 8–11.**
