# Hat Queue — TPM → PM/PE seats

**The contract (mirrors §3 rule 0):** TPM enqueues actionable items for the PM and PE seats here. A human or hatted agent session claiming a seat **starts by reading this file**, works top-down per lane, and reports evidence back via a run-file line + lane artifact. Anything not enqueued here is a wish. Statuses: `OPEN` → `CLAIMED` → `DONE` (+evidence).

---

## [PM] lane

| # | 🚦 | Task | Due | Evidence of done |
|---|---|---|---|---|
| PM-1 | 🟡 | **Send 25 interview invites TONIGHT** (buffer for ~75% acceptance → 20 by Dec 10; question set stands as written) — evening ratification G-2 | tonight Dec 3 | invite log in `pm/` |
| PM-2 | 🟡 | design-arch func input: re-verify WO-004 acceptance carries the UI intent (inspector real-quote + page, reject strike, **home→sample-map link = WO-007**) | with PE gate Dec 4 AM | line in `pm/` + gate verdict |
| PM-5 | 🟡 | **Eyes-on signoff of the draft demo recording** — triggered by deliverable readiness (PE gate ✅ + WO-007 merged + clean-clone green), not a date; backstop Dec 11; re-record at P3 only on UX change | backstop Dec 11 | signoff line in `pm/` |
| PM-3 | 🟡 | README "intended users and use cases" (Priya persona + 2 use cases) | Dec 10 (merge) | section draft in `pm/` |
| PM-4 | 🟡 | Interview gate read (≥8/20 unprompted pain?) | Dec 10 | read-out in `pm/` |

## [PE] lane

| # | 🚦 | Task | Due | Evidence of done |
|---|---|---|---|---|
| PE-1 | 🟡 | **File `pe/adr-001`** (golden-set ≥95% waived, VerificationEvent preserved; PM co-sign) — STILL UNFILED | tonight | `pe/adr-001-*.md` |
| PE-6 | 🔴 | **D5 ADR addendum** (email+PIN auth) + **re-gate auth-touched PRs** (WO-002 identity, WO-004 sign-in UI, WO-011) — gate BEFORE recording | with WO-011 | verdict in run file |
| PE-2 | 🔴 | **Run the combined PE REVIEW gate on WO-001..005** — BEFORE the recording (G-1); package ready: `tpm/pe-review-checklist.md` | Dec 4 AM | verdicts in run file |
| PE-3 | 🟡 | design_arch audit of WO-004 UI (Tailwind/shadcn conformance, layouts vs design_arch.md + D4) — rides PE-2 | Dec 4 AM | verdict in run file |
| PE-5 | 🟡 | **Clean-clone compose repro (F5) folded into the recording session** — one artifact proves both; runs when WO-007 merges + clean clone is green (backstop Dec 11) | backstop Dec 11 | recording + clone log |

*(Sequence fixed by PM evening ratification: tonight → invites + adr-001 · Dec 4 AM → PE gate · Dec 4 → clean-clone demo recording · Dec 10 → interview read + README merge.)*

**Maintained by [TPM] · created Run 45, last updated Run 56, 2026-12-03**
