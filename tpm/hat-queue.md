# Hat Queue — TPM → PM/PE seats

**The contract (mirrors §3 rule 0):** TPM enqueues actionable items for the PM and PE seats here. A human or hatted agent session claiming a seat **starts by reading this file**, works top-down per lane, and reports evidence back via a run-file line + lane artifact. Anything not enqueued here is a wish. Statuses: `OPEN` → `CLAIMED` → `DONE` (+evidence).

---

## [PM] lane

| # | 🚦 | Task | Due | Evidence of done |
|---|---|---|---|---|
| PM-1 | 🔴 | Send 20 interview invites (pivot gate ≥8/20 by Dec 10) | Dec 4 | invite log in `pm/` |
| PM-2 | 🔴 | design-arch func input: re-verify WO-004 acceptance text carries the UI intent (inspector real-quote + page, reject strike, home-page link) and confirm nothing func-side is missing for design_arch pages | Dec 4 | line in `pm/` + queue REVIEW note |
| PM-3 | 🟡 | README "intended users and use cases" (Priya persona + 2 use cases) | Dec 10 | section draft in `pm/` |
| PM-4 | 🟡 | Demo outline (pain → magic → trust) | Dec 10 | outline in `pm/` |

## [PE] lane

| # | 🚦 | Task | Due | Evidence of done |
|---|---|---|---|---|
| PE-1 | 🔴 | Write `pe/adr-001` (golden-set eval waiver) | Dec 4 | `pe/adr-001-*.md` |
| PE-2 | 🟡 | PE verify of WO-003 (30-min gate per §2.1) | Dec 4 | REVIEW verdict in run file |
| PE-3 | 🟡 | design_arch audit of WO-004 first PR (Tailwind/shadcn conformance, page layouts vs design_arch.md + D4) | with WO-004 REVIEW | REVIEW verdict |
| PE-4 | ⚪ | CI-URL-in-devlog §4 amendment | Dec 4 | §4 edit (TPM applies if PE defers) |

---

**Maintained by [TPM] · created Run 45, 2026-12-03**
