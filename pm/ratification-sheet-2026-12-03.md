# Ratification Sheet — one page to unblock the queue

> **STATUS: RATIFIED 2026-12-03 — all rows approved as proposed (name: ClaimAtlas retained).** Decision record: [decisions-ratified-2026-12-03.md](decisions-ratified-2026-12-03.md). TPM: transcribe DECISION lines into run file + apply queue amendments (WO-003 stretch labels, WO-004 acceptance).

**From:** PM hat (agent session, §2.2) · **To:** human PM seat · **Date:** 2026-12-03
**Purpose:** collapse the three registers (TPM audit M1–M9 · PE review G1–G11 · PM recommendation R-1–R-4 + deltas R-5–R-8) into **one decision**. Until this is ratified, WO-001→005 stay blocked behind reconciliation — the engineer idles while hats produce paperwork.
**Cross-refs in brackets.** Status column = this sheet's proposed disposition; nothing is decided until your ratification line at the bottom.

| # | Gap (merged) | 🚦 | Registers | Proposed disposition — owner, vehicle |
|---|---|---|---|---|
| 1 | Repo public? CI green? PR-only trunk unenforced | 🔴 | M1, G1 | Human verifies visibility + first green run URL → devlog; TPM codifies PR-only rule. **Closes WO-001's "Blocked by" line.** — you + TPM, today |
| 2 | LICENSE | 🟢 | M2, G2 | **DONE** (`38ab889`) — close, no decision needed |
| 3 | Deps for planned work missing; zero real tests behind `--passWithNoTests` | 🔴 | R-5, G6 | Amend WO-001 acceptance: install zod-playwright-auth stack, real vitest config + ≥1 assertion, drop the flag — AGENT, before WO-003 |
| 4 | Seed below usable bar (2 papers) | 🔴 | M6, G5 | Already WO-001 scope — ratify as-is |
| 5 | API CRUD + Zod envelope + validation | 🔴 | M3, G4, G6 | Already WO-003. **PM freeze:** acceptance = func 3.3/3.6 verbatim + R-8 stretch labels (idempotency-key, cursor pagination = cut-on-slip) |
| 6 | Workflows W1+W2 UI | 🔴 | M4, G3, G4 | Already WO-004. **PM freeze:** acceptance adds R-1 (inspector renders real quote+page from corpus; reject visually strikes) + R-2 (home page links seeded sample map) |
| 7 | Persistence restart demo | 🟡 | M5 | Already WO-005 — ratify as-is |
| 8 | Worker/enqueue unexercised pre-extraction | 🟡 | G11 | Verify inside WO-002 acceptance (enqueue→claim→DONE with fake job) — one line to WO-002 |
| 9 | Diagrams = future, not submitted code | 🟡 | M7, G7 | Already P3 task — ratify as-is |
| 10 | README mandated bullets incl. users/use cases | 🟡 | M8, G8, R-4 | PM drafts the users/use-cases section by Dec 10 (R for words); merge at P3 — PM |
| 11 | Demo recording: no narrative; scheduled last day | 🟡 | M9, R-3, R-6 | PM drafts 3-min outline by Dec 10; **draft recording at P2 exit (Dec 11)**; re-record at P3 only if UX changed |
| 12 | Viber evidence standard undefined | 🟡 | G9, R-7 | TPM's retro action #2 — one page, this week. PM-7/PM-G8's "CI URL in devlog" folds in here |
| 13 | Interview pipeline (M0 pivot gate ≥8/20) | 🔴 | G10 | PM owns recruitment + guide — already in motion; due W2 |

**Not adopted (PM discipline — none moves func 3.x):** landing-page marketing, onboarding flows, free-tier counters, billing ledger complexity beyond plan-field + simulated top-up, WebLLM, real arXiv crawl.

**Tripwires (re-affirm or edit):** WO-003 not closed Dec 9 EOD ⇒ WO-004 ships W1 full-depth + W2 guided-creation fallback. Slips cut, in order: row-5 stretch labels → stretch list → nothing in func 3.x.

---

**DECISION REQUESTED from human PM seat:** ratify rows 1–13 with the dispositions above (or edit per row). On ratification: TPM applies row-3/5/6/8 amendments to the work queue, PE confirms row 1 evidence, and WO-001 unblocks — engineer goes back to producing the graded artifact.
