# PM Review v2 — Course Requirements: Fix Status & Remaining Gaps

> **STATUS (PM-hat agent session):** UNRATIFIED RECOMMENDATION INPUT — same terms as v1. Canonical PM artifact: [recommendation-2026-12-03-course-requirements.md](recommendation-2026-12-03-course-requirements.md). Fix-status observations (what landed: LICENSE, zod, pushes) are facts offered to the TPM's register; PM-6/PM-7 are proposals awaiting human PM ratification, not assignments.

**Role:** [PM] · **Date:** Dec 3, 2026, refresh (day 1 of 9) · **Baseline:** [PM Review v1](../tpm/pm-review-2026-12-03.md) · **Method:** RACI, evidence = repo state at `0b4e104` (local) / `d56d6c8` (origin/main). Supersedes v1 §2–3 where findings overlap. Lives on the `pm/` lane per re-org `566ebba`.

---

## 1. Fix status of v1 findings

| Finding | Status at refresh | Evidence |
|---|---|---|
| PM-G2 public repo | 🟡 **PARTIAL** | `origin/main` exists and moved today (`d56d6c8`); feature branch `feat/m0.3-tests-license-envelope` on origin. **Unverified:** CI run green (gh not authed — PE to confirm), repo **public** visibility unverified. `main` local is *behind* origin/main — dev flow through PRs appears to be happening. |
| M2 LICENSE | 🟢 **DONE** | `claimatlas/LICENSE` in `38ab889` |
| PM-G1 missing deps | 🟡 **PARTIAL** | `zod@4.6.7` in ✓ · Playwright, auth package, `vitest.config` still absent · `tests/unit/` directory **does not exist** while `test` script targets it — and `--passWithNoTests` still masks the empty suite. The self-deception risk is *still live*. |
| PM-G3 draft demo at P2 exit | ⚪ PENDING (due Dec 11 — on track, no action needed today) |
| PM-G4 devlog evidence template | 🔴 **OPEN — now worse** | New finding PM-G6 below. |
| PM-G5 stretch labels in WO-003 | 🔴 **OPEN** | work-queue.md unchanged on this point. |

## 2. New findings at refresh

| ID | Finding | Evidence | Bar at risk |
|---|---|---|---|
| **PM-G6** | **Evidence lanes are not public.** Work happens on `docs/tpm` with **no upstream tracking**; `pm/` lane exists but is empty; uncommitted changes sit in `prompts/se.md`, `tpm/runs/`. The submission requires "Viber development history or associated evidence" **in the public repo** — evidence living only on an unpushed branch doesn't exist for a grader. | `git status -sb` (`## docs/tpm`, no tracking), `ls pm/` (empty) | dev_workflow + submission |
| **PM-G7** | **`tests/unit` referenced but missing** — the M0.3 "tests" commit added the *envelope* and license, but no unit tests exist; `vitest run tests/unit --passWithNoTests` is a green lie. Provider contract test (WO-001 acceptance) has nothing to run in. | `package.json` vs filesystem | func 3.3/3.6 test credibility |
| **PM-G8** | **CI green is still unverified** — the M1/M2 escalation closed "push" but not "CI green" (no gh auth locally). This is PE's gate item; PM records it open until a run URL is pasted into the devlog. | `gh` not authed | tech_arch G2 |

## 3. Mitigation plan (updates v1 §3)

| ID | Action | R → A | Due |
|---|---|---|---|
| **PM-1a** | Finish PM-G1: install `@playwright/test` + auth package + `vitest.config.ts`; create `tests/unit/` with ≥1 real assertion; **drop `--passWithNoTests`** | [AGENT] → [PE] | Dec 4 |
| **PM-6** | **Push the evidence lanes:** set upstream for `docs/tpm` (or merge into main daily); commit uncommitted `prompts/` + `runs/` changes; put PM Review v1+v2 and future PM artifacts on the `pm/` lane. Rule: **evidence older than one day that isn't pushed doesn't count** | [TPM] → [PE] gate | **Dec 4** |
| **PM-7** | Close PM-G8: paste first green CI run URL into `docs/ai-devlog/` — the devlog becomes the single proof-of-life for all gates | [PE] | **Dec 4** |
| PM-2/3/4/5 | (as v1: acceptance freeze + stretch labels; storyboard-citation rule; draft demo Dec 11; devlog template) — none started, all still due | owners as v1 | as dated |

## 4. Schedule view (unchanged conclusion, sharpened)

Nothing today changed the critical path: **WO-003/004 in Dec 8–11 remain the graded core.** Today's item is evidence hygiene (PM-6/7) so the grader sees the workflow the course demands, not just the app.

## 5. Decisions requested (next daily)

1. [PE]: confirm CI green + repo public (closes PM-G2/G8) — one URL in the devlog.
2. [TPM]: adopt the one-day evidence-freshness rule (PM-6) into the work-queue contract.
3. [PM] (self, on record): v1 tripwires stand — WO-003 not closed by Dec 9 EOD ⇒ WO-004 ships W1 full-depth + W2 guided-creation fallback.
