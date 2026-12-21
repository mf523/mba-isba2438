# Requirement Register — living gap register (all 5 course_requirement docs)

> **Superseded 2026-12-20.** These statuses are from Dec 3. The current lane status and findings are in [review-2026-12-20.md](review-2026-12-20.md).

**Instrument owner:** [TPM] · statuses flip at each daily refresh against evidence (commits, CI, runs) · mitigation refs = [audit](course-requirements-audit.md) M1–M9 · A-hat per RACI §1.1.
**Last sync:** 20:52 Dec 3 · **PE GATE RAN — WO-001..006 reviewed, 4 findings fixed (F5 HIGH: unawaited idempotency → unenveloped 500s; F1/F2 IDOR on edge verify), all CLOSED — first independent review of the build** · **func → 🟢** (3.1/3.4a/3.5/3.6 verified; D2 polish = WO-007) · design_arch → 🟡 (UI design audit NOT in verdict scope; diagrams WO-008) · DL-3/DL-4 → 🟢 · **critical path = recording Dec 4 + tonight's asks (push · invites · adr-001 — NOT yet filed in pe/)**
**Cross-map:** PE review gaps [G1–G11](../pe/review-2026-12-03-raci.md) ≡ audit M1–M9: G1≈M1 ✅ · G2=M2 ✅ · G3/G4≈M4 · G5≈M6 · G6≈M3 · G7≈M7 · G8≈M8 · G9=devlog standard ✅ (§4) · G10=interviews · G11=new (fake-job E2E, WO-002 scope)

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
| Git + GitHub | 🟢 | public repo, PR flow + PE-review loop operating (fix pass `8382b84`), CI green verified (PR #1) | merge fix pass to main (Dec 4) |
| Viber agent | ✅ | devlog, prompts/, work queue | — |
| Coherent integration | 🟡 | worker skeleton claims jobs; extraction not wired | WO-002 → WO-004 (Dec 8–11) |

## func.md — A:[PM]

| Req | Status | Evidence | Gap → mitigation (due) |
|---|---|---|---|
| 3.1 UI: identifiable actions, navigation, feedback | 🟢 | W1+W2 UI PE-verified (gate 20:45); D2 link polish = WO-007 | — |
| 3.2a ≥3 meaningfully related models | ✅ | 9 models, FK relations, every relation used | — |
| 3.2b migrations + usable seed | ✅ | 20-paper arXiv corpus + sample map seeded (WO-001, PR #2); migration ✓ | — |
| 3.3a CRUD via API | 🟢 | full CRUD + GET /maps/[id] (WO-003); IDOR fixed at gate (F1/F2) | — |
| 3.3b UI never touches PG directly | ✅(by construction) | server-only route handlers; client has no PG access | keep enforced in review |
| 3.3c validation + proper responses | 🟢 | envelope on all endpoints; F4 (P2002→409/P2003→422/P2025→404) + F5 await-fix verified at gate | — |
| 3.4a ≥2 meaningful workflows | 🟢 | W1 + W2 built, Playwright e2e in CI, PE gate passed | — |
| 3.4b UI→API→Prisma→PG communication | 🟢 | full chain via /upload + /maps/*; PE-verified | — |
| 3.4c related-data retrieval across models | 🟢 | GET /maps/[id] multi-model + canvas rendering; PE-verified | — |
| 3.5 persistence across restart + demo | 🟢 | restart demo script + twice-green evidence, PE-reviewed CLOSED (WO-005, PR #11) | recording Dec 4 |
| 3.6 invalid input → meaningful feedback, no bad records | 🟢 | envelope + status-map + F4/F5 fixes verified at gate; 422/413/403 tested | — |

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

## Demo ledger — increments mapped to demoable deliverables *(the metric that counts)*

**Demo ladder (what a grader/user can SEE, in order):**

| DL | Demoable deliverable | 🚦 | Shipped by | Evidence a grader sees |
|---|---|---|---|---|
| DL-0 | Stack runs: `compose up` → app at :3000, `/api/health` green | 🟢 | inc 1–2 (`1cec5f9`, `2759b22`) | running container + health JSON |
| DL-1 | Seeded sample map **visible** (render of `GET /maps/:id`) | 🟢 | canvas + inspector on trunk (WO-004, PR #8); D2 home-link fix at REVIEW | browsable map page |
| DL-2 | Upload a PDF → extracted claims appear (honest failures) | 🟢 | PE-verified: real-PDF acceptance + orchestrator + UI flow (WO-002/004) | upload flow demo |
| DL-3 | Map canvas + edge inspector (quote+page) + verify/reject + CRUD-backed | 🟢 | PE gate passed (20:45); D2 home-link polish = WO-007 | interactive workflow W1 |
| DL-4 | W2 claim-first map + persistence across restart | 🟢 | W2 + restart demo PE-reviewed CLOSED (WO-004/005) | workflow W2 + restart demo |
| DL-5 | Exports + final demo recording | 🟡 | markdown export on trunk (WO-004); **draft recording pulled forward to Dec 4** (clean clone, gate-first — PM evening ratification); re-record at P3 only on UX change | recording artifact |
| — | CI + test suite (process infrastructure, grader sees badge/logs) | 🟢 | inc 3 (`38ab889`) | repo CI history |

**Rule (§3 addendum): every work order names its DL target; an increment that ships no DL step is process work and is labeled as such.** Landed today: 3 increments → **1 of 6 demoable deliverables** (DL-0). Seed data exists but is grader-invisible until DL-1 renders it — that's why WO-001's remainder is the critical unblock.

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
