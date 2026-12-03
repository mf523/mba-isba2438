# Course-Requirements Audit — 2026-12-03 (day 1 of 9)

**Reviewer:** [TPM] · **Method:** RACI §1.1 course-requirement rows; evidence = committed code, not plans. **A-hats ratify findings at next daily.**
**Format note:** this is a dated snapshot — its tables predate the col-2 traffic-light standard (team-mechanisms §2.3); live statuses live in [requirement-register.md](requirement-register.md), which conforms.
**v1.2 delta (14:22):** SE session closed G3 (MIT LICENSE at repo root) and G2 (branch pushed to origin — CI now executes; result to verify), and landed func-3.6 infrastructure (Zod + uniform error envelope + 9 tests incl. integration via compose test profile). Living requirement-level statuses: [requirement-register.md](requirement-register.md).

## 1. Findings per requirement doc

### tech_arch.md — A:[PE] · **AMBER**
Present: Next.js 16 + TS + React ✓ · Prisma 7 + PostgreSQL 16 ✓ · Docker (Dockerfile + Compose) ✓ · worker container ✓ · Git/GitHub (public) ✓ · Viber evidence (devlog, prompts) ✓.
| Gap | Evidence | Mitigation | Owner | Due |
|---|---|---|---|---|
| G1: API layer = only `/api/health` | `src/app/api/` | WO-002/003 (planned P2) | [AGENT]/[PE] | Dec 9 |
| G2: CI never executed; "clean-machine" unproven to graders | 0 pushes | PE review → push → PR → CI green | [PE] gate | **Dec 4** |
| G3: No LICENSE — "open-source" unmet | README says "TBD" | [PE] pick MIT, add file | [PE] | **Dec 4** |

### func.md — A:[PM] · **RED** *(gaps are planned work — risk is calendar, not intent)*
| Req | Status | Evidence | Gap |
|---|---|---|---|
| 3.1 UI | RED | default `page.tsx` only | no product UI |
| 3.2 DB models | GREEN | 9 models, 243-line migration, seed w/ FK relations | seed thin (2 papers vs 20) — WO-001 |
| 3.3 API CRUD + validation | RED | no CRUD routes; no zod; no error envelope | WO-003 |
| 3.4 Two workflows + multi-model retrieval | RED | none | WO-004 (P2 Dec 8–11) |
| 3.5 Persistence | AMBER | `pgdata` volume configured; E2E verified on Colima | formal restart demo — WO-005 |
| 3.6 Validation & errors | RED | unimplemented | WO-003 |

### design_arch.md — A:[PE] · **AMBER**
Diagrams exist only as TDD mermaid (proposal-stage — allowed now, forbidden at submission). ERD/arch must match submitted code.
| Gap | Mitigation | Owner | Due |
|---|---|---|---|
| No code-derived diagrams | generate ERD from `schema.prisma` at P2 freeze; regenerate arch diagram from final tree | [AGENT] draft / [PE] A | Dec 11 / Dec 14 |
| Explanation doc scattered (PRD §1–2, TDD §3/§5/§8) | consolidate at P3 into submission-ready form | [PM] A | Dec 14 |

### dev_workflow.md — A:[TPM] · **GREEN (watch items)**
Incremental agent-driven dev ✓ · role prompts kept ✓ · devlog ✓ (1 entry) · work queue live ✓.
Watch: PR-only trunk never yet exercised (first PR = Dec 4) · lane bleed (SE commits carry TPM files) — [PE] called non-urgent.

### submission.md — A:[TPM] · **AMBER** *(structural items done; demonstrable items pending)*
| Item | Status |
|---|---|
| Public repo / Dockerfile+Compose / schema+migrations+seed | ✅ |
| API endpoints / arch+ER diagrams / demo recording | ❌ (planned P2/P3) |
| README | AMBER — setup/env/migrate/seed/URLs ✓; **missing:** intended users, workflow-reproduction steps (submission req), license |
| Viber dev history | ✅ growing (devlog + prompts + queue) |

## 2. Mitigation plan (all gaps)

| ID | Gap → Action | Owner (RACI) | Due | Vehicle |
|---|---|---|---|---|
| M1 | Push+PR+CI green (G2) | [PE] gate → [AGENT] | **Dec 4** | PE review decision |
| M2 | LICENSE = MIT (G3) | [PE] | **Dec 4** | one-line decision |
| M3 | CRUD endpoints + Zod error envelope (3.3, 3.6) | [AGENT] / [PE] A | Dec 9 | WO-003 |
| M4 | Product UI: W1+W2 workflows (3.1, 3.4) | [AGENT] / [PM] A | Dec 11 | WO-004 |
| M5 | Persistence restart demo, recorded steps (3.5) | [AGENT] | Dec 11 | WO-005 |
| M6 | Seed 20-paper corpus | [AGENT] | Dec 9 | WO-001 |
| M7 | ERD from schema + arch diagram final | [AGENT] draft / [PE] A | Dec 11 / 14 | P3 task |
| M8 | README: users + workflow reproduction + license | [PM] A / [AGENT] draft | Dec 14 | P3 task |
| M9 | Demo recording (W1, W2, restart, failure) | [TPM] / [PM] A | Dec 14 | P3 task |

**Top risk:** M3+M4 = the graded core, landing in 4 working days (Dec 8–11). Rule stands: slips cut stretch, never func 3.x; M5–M9 cannot steal M3/M4 calendar.

---

## 3. Ratification routing (TPM reviews → A-hats adopt — seat protocol §2.1.0)

*Evidence re-verified 14:19 — unchanged since findings above. Per RACI, each row's Accountable hat adopts or amends its mitigations:*

| Row (A-hat) | DECISION REQUESTED | TPM recommendation |
|---|---|---|
| tech_arch — **[PE]** | (1) Approve M1: review both commits → push + PR + CI green. (2) Adopt M2: LICENSE = MIT | Approve both; MIT is the zero-friction default |
| func — **[PM]** | (3) Adopt M3/M4 scope: CRUD+validation (WO-003) and W1+W2 UI (WO-004) as the P2 course-bar commitment; confirm P1/P2 stretch cuts if slipping | Approve; this is the minimum graded surface |
| design_arch — **[PE]** | (4) Adopt M7: ERD generated from `schema.prisma` at P2 freeze (Dec 11), arch diagram Dec 14 | Approve; generation beats hand-drawing for code-match |
| dev_workflow — **[TPM]** | (5) TPM self-adopts: queue + PR gate + lane rule already operating; watch lane-bleed | Adopted (recorded) |
| submission — **[TPM]** | (6) Adopt M8/M9: README completion + recording deadlines Dec 14; checklist = M3 gate | Approve |

**Unratified mitigations are recommendations, not commitments** — they enter the program only when the A-hat answers at the next daily.
