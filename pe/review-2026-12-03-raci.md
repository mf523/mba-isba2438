# PE Review — course-requirements conformance, RACI-based

**Reviewer:** Principal Engineer (Viber, PE role) · **Date:** 2026-12-03 (W1 D1) · **State reviewed:** post M0.2 (skeleton verified on Colima) · **Prompt log:** [prompts/pe.md](../prompts/pe.md)

---

## 1. RACI — who carries what

R = Responsible · A = Accountable (one per row) · C = Consulted · I = Informed

| Activity | You (owner) | PM | PE | TPM | SE (Viber) |
|---|---|---|---|---|---|
| Requirement interpretation (func/tech_arch/design_arch) | **A** | C | **R** | I | I |
| Product scope, FRs, naming (PRD/PR-FAQ) | **A** | **R** | C | I | I |
| Technical architecture & ADRs (TDD) | C | I | **A/R** | I | C |
| DB schema, migrations, seed | C | I | **A** | I | **R** |
| API endpoints (CRUD, validation, envelope) | C | C | **A** | I | **R** |
| UI / workflows implementation | C | **A** | C | I | **R** |
| Persistence (volumes, restart proof) | C | I | C | I | **R** (**A** for evidence) |
| Milestone gates, roadmap, cadence | C | I | C | **A/R** | I |
| Course submission package (repo, README, diagrams, recording) | **A** | C | R | **R** | R |
| Viber evidence (devlog, prompts) | **A** | I | I | **R** | **R** |
| Review & test (quality gates) | I | I | **A** | C | **R** |
| Risk resolution (T1–T6 probes) | C | I | **A/R** | I | R |

**Note on A:** course-wise everything rolls up to you (A); the table shows the working A inside the team. Where PE holds A (schema, API design, review, risks), SE still does R — PE must actually review artifacts, not just author TDDs.

## 2. Conformance snapshot

| Requirement | State after M0.2 | Verdict |
|---|---|---|
| tech_arch: Next.js/TS/React/Prisma/PG/Docker/GitHub/Viber | all present and integrated; compose verified end-to-end | **met (skeleton-level)** |
| tech_arch: runnable via supplied Compose | `up --build` green on clean VM; restart-safe | **met** |
| func 3.2 DB design (≥3 related models, FKs, migrations, seed) | 9 models, TDD §5, migration + seed verified | **met** (corpus scale lands M0.4) |
| func 3.5 persistence (volume + restart proof) | verified today; seed-skip on re-up | **met** (needs demo recording M2) |
| func 3.1 UI | landing page only | **gap → G3** |
| func 3.3 API CRUD + validation + errors | `/api/health` only; TDD §6 designed, unbuilt | **gap → G4, G6** |
| func 3.4 two workflows + related-data read | designed (W1/W2), unbuilt | **gap → G4** |
| func 3.6 errors/validation | envelope + transaction rules designed (D6/D7/D10), unbuilt | **gap → G6** |
| design_arch: explanation + diagrams reflecting **submitted code** | drafts in TDD; describe future system, not shipped code | **gap → G7** |
| submission: public repo + LICENSE | visibility unverified; **no LICENSE file** | **gap → G1, G2** |
| submission: README (8 mandated bullets) | stub only | **gap → G8** |
| submission: demo recording | not started (M2 per roadmap) | planned |
| submission: Viber evidence | devlog live; **evidence standard undefined** (TPM retro action #2 open) | **gap → G9** |
| dev_workflow: loop as spine | roadmap v2.0 ✓ | met |
| dev_workflow: PR-only trunk | not enforced (no branch protection; solo direct-to-main) | **gap → G1** |

## 3. Gaps & mitigation plan

| # | Gap (severity) | Mitigation | RACI (R → A) | Due |
|---|---|---|---|---|
| G1 | **Repo visibility + trunk protection unverified** (blocker if private; process risk) | You run `gh repo view --json visibility` / check Settings; push `main`; enable PR-only protection + require CI; keep Viber commits PR-merged from W2 on | You (verify) → You; TPM sets rule | **W1** |
| G2 | **No LICENSE file** (open-source requirement) | Add OSI license (MIT or Apache-2.0) at repo root; resolve claimatlas README "License TBD" | SE → PE | **W1 (M0.3 PR)** |
| G3 | **UI is a landing page** (func 3.1) | M0.5: static server-rendered map page (`/maps/[id]`, seeded map) exercises React UI + Prisma read path early; M1 workspace per storyboard | SE → PM (UX) | **M0 (W4)** |
| G4 | **No API CRUD / workflows** (func 3.3/3.4) | Pull one thin vertical slice into M0: `GET /maps/:id` (related-data read = req 3.4 example) + `POST /maps` with Zod + error envelope; full surface stays M1–M2 per TDD §6 | SE → PE (design A) | slice **M0 (W3–4)**; surface **M1–M2** |
| G5 | Seed below "usable" bar for demo | 20-paper corpus seed (M0.4, roadmap) + sample map render; MockProvider fixtures | SE → PE | **M0 (W3–4)** |
| G6 | **No validation/error-path code or tests** (func 3.6; CI is passWithNoTests) | M0.3: vitest unit tests (entitlements stub, normalization) + first integration test against compose `--profile test`; envelope helper in `src/lib`; eval harness M1 (TDD §7.3) | SE → PE (gate A) | **M0 (W2–4)** |
| G7 | **Diagrams describe future, not submitted code** (design_arch hard rule) | Keep TDD §3/§5 as drafts; **regenerate from code at M3** (roadmap ✓); add "diagrams match code?" standing item to every Friday retro + M-exit checklist | TPM (process) → PE (accuracy) | **M3 (W13–14)**, drift check from W2 |
| G8 | README missing mandated bullets (workflows repro, tech list, URLs) | Fill as features land; final README review vs submission.md checklist at M2 exit; keep .env.example in sync | SE → TPM (checklist) | **M2 (W12)** |
| G9 | **Viber evidence standard undefined** (submission #10 at risk) | TPM retro action #2: one-page standard (date, prompt intent, output, review verdict per session) — devlog format already matches; ratify this week | TPM → You | **W1** |
| G10 | Interview pipeline (M0 pivot gate) not started | PM schedules 20 interviews now (roadmap M0 exit needs ≥8/20 signal); SE builds nothing for this | PM → You | **W2 (scheduled), W4 (done)** |
| G11 | Worker/enqueue paths unexercised | M0.5 orchestrator lands with a fake job E2E (enqueue → claim → DONE) before real extraction (M0.6+) | SE → PE | **M0 (W4)** |

## 4. PE verdict

Definition-phase quality is high (traceable PRD→TDD→roadmap); build-phase has just proven the platform (compose end-to-end + persistence). The three risks that can actually fail the course grade are **G1 (repo visibility/PR gates), G2 (license), G9 (evidence standard)** — all close this week with near-zero effort. The functional gaps (G3/G4/G6) are correctly sequenced in M0–M2; the only structural ask is the thin M0 vertical slice (G4) so that req 3.3/3.4 patterns are de-risked before M1 volume work. No architecture changes required.
