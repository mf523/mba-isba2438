# ROADMAP — ClaimAtlas *(working name)*

> **Status 2026-12-20:** the Dec 15 deadline has passed. The checklist (§4) and risks (§6) below are from Dec 3 and are kept as history. The current status and the improvement plan are in [tpm/review-2026-12-20.md](tpm/review-2026-12-20.md).

**Owner:** TPM · **Version:** v3.0 (re-baselined) · **Deadline:** **Dec 15, 2026** — 9 working days from kickoff
**Inputs:** [PRD.md](PRD.md) · [TDD.md](TDD.md) · [course_requirements/](course_requirements) (dev_workflow, submission, func, tech_arch)

---

## 1. Operating model — the dev_workflow loop is the spine (unchanged)

| dev_workflow activity | Daily (within every phase) | Phase gate |
|---|---|---|
| Define concept & scope | Morning scope-lock in daily refresh | Phase P0s fixed; stretch scope only after course bar is safe |
| Plan architecture | — | P1 plans stack + schema before dependent code |
| Design DB models | — | P1 designs schema first (Dec 4) |
| Implement incrementally | One demoable increment/day, one Viber session each | Phase ladder: skeleton → core → submit |
| Review & test code | PR-only trunk; red-hat pass (§ team-mechanisms 3.6); CI green to merge | Exit criteria incl. tests green |
| Identify & resolve issues | Daily refresh blockers; red-hat findings | Named risks answered by phase exit |
| Refine on observed results | Retro re-prioritizes next day | Interview + demo data feeds next phase |

## 2. Scope decision (the re-baseline)

16 weeks of planned scope cannot fit 9 working days. **The course bar is the release bar; PRD scope is stretch.**

- **MUST (course bar):** mandated stack ([tech_arch](course_requirements/tech_arch.md)) · func 3.1–3.6 (UI, ≥3 related models, CRUD API, 2 workflows incl. multi-model retrieval, volume persistence, validation/errors) · all [submission](course_requirements/submission.md) artifacts · devlog evidence
- **STRETCH (only if course bar green by Dec 11):** hosted Ollama extraction live (Mock is the demo-safe default), BibTeX export, simulated checkout flow
- **CUT from course build (PE hat to record as ADR addenda in TDD §12):** WebLLM provider (T2 WebGPU risk), real arXiv crawl (corpus-only expansion per TDD D3), billing ledger complexity (plan field + simulated top-up only), docx/library-import P1s

## 3. Phases (M0–M3 ladder compressed to P1–P3)

### P1 — Skeleton (Thu Dec 3 – Fri Dec 5) · *exit: demo*
- **Build:** repo `mba-isba2438` (public) + CI skeleton → Compose (`postgres` volume → `migrate` → `web` → `worker`) → Prisma schema v1 (User, Paper, Claim, Edge, Map, MapClaim, VerificationEvent) + migration + seed → MockProvider → static map render of `GET /maps/:id`.
- **Resolve:** T1 mock-vs-hosted contract test proves swap-safety; T5 probe on one real PDF text.
- **Exit:** clean-machine `compose up` renders a seeded map · architecture + ER diagrams v1 drafted.

### P2 — Core build (Mon Dec 8 – Fri Dec 11) · *exit: course workflows demoable*
- **Build:** auth (demo OIDC + anonymous synthetic user, D5) → upload/parse/extract with honest failure states (FR-7/8) → claim select (top-3 + override, FR-9/10) → workspace canvas + edge inspector + verify/reject → `VerificationEvent` (func 3.4 multi-model retrieval via `GET /maps/:id`) → workflow W2 (user-authored claim root) → Markdown export → tests: unit + integration + Playwright W1/W2/failure-path.
- **Review/test:** red-hat pass per increment · CI green · evidence debt zero.
- **Refine:** **user-panel interviews complete by Dec 10** (20 done, pivot read: ≥8/20 unprompted claim-evidence pain) — reposition messaging, not code, at this date.
- **Exit:** both workflows demo end-to-end · **stretch go/no-go Dec 11.**

### P3 — Harden & submit (Mon Dec 14 – Tue Dec 15) · *exit: submitted*
- **Build:** failure-path polish · persistence-across-restart demo (func 3.5) · **diagrams regenerated from final code** · README final · demo recording (W1 + W2 + restart + failure) · devlog curated.
- **Gate:** submission checklist (§4) 100% → tag repo → **pin commit SHA → submit via portal (Dec 15)**.

## 4. Submission checklist → phase *(🚦 live per [requirement-register](tpm/requirement-register.md), Run 15)*

| item | 🚦 | Produced | Final |
|---|---|---|---|
| Public repo (`mba-isba2438`) | 🟢 | P1 | P3 (tag + SHA) |
| Dockerfile + Compose | 🟢 | P1 | P2 (hardened) |
| Prisma schema/migrations/seed | 🟢 | P1 | P2 |
| API endpoints | 🔴 | P2 | P2 |
| README | 🟡 | P3 | P3 |
| Architecture + ER diagrams | 🔴 | P1 v1 | P3 (from code) |
| Demo recording | 🟡 | trigger = deliverables: PE gate ✅ + WO-007 merged + clean-clone green + PM signoff ready · backstops: draft ≤ Dec 11, final ≤ Dec 14 | re-record only on UX change |
| Viber devlog evidence | 🟢 | continuous | P3 (curated) |

## 5. Quality gates (uniform)

1. CI green to merge; red-hat pass before every merge; golden-set eval bar **waived this cycle** (no time for labeling — recorded as ADR addendum, `VerificationEvent` still logged for later eval).
2. Every PR cites the FR + TDD decision it implements.
3. Daily demo-or-it-didn't-happen; MockProvider fallback rehearsed alongside hosted.

## 6. Risk register

| Risk | 🚦 | Answer by |
|---|---|---|
| ~~Deadline unknown~~ | 🟢 | **CLOSED Dec 3 — Dec 15; re-baselined v3.0** |
| Compression: 9 days vs 16-wk scope | 🔴 | Mitigated by §2 course-bar cut; first slip → cut stretch, never func 3.x |
| User panel: 20 interviews by Dec 10 | 🔴 | Recruitment launched Dec 3 (guide: [pm/interview-guide.md](pm/interview-guide.md)) |
| T1 no structured outputs | 🟡 | MockProvider default for demos; hosted behind contract tests (P1) |
| T5 two-column PDF parse quality | 🟡 | P1 probe; FAILED state is honest (FR-8) |
| Demo-day fragility | 🟡 | MockProvider mode rehearsed from P2 |
