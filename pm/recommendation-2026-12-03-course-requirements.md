# PM Recommendation — course_requirement review, product lens

**From:** PM-hat agent session (§2.2) · **To:** human PM seat for ratification · **Date:** 2026-12-03 · **Status: DECISION RECOMMENDATION — not adopted until ratified**

**Product lens vs TPM's compliance lens:** TPM asks "is each requirement built?" I ask "will the requirements demonstrate a product a grader believes?" The gaps differ:

| # | Gap (PM view) | 🚦 | Why it matters for the grade | Mitigation |
|---|---|---|---|---|
| R-1 | DL-3 acceptance says "canvas + inspector" — not that the inspector shows a **real quote from a real paper** | 🔴 | func 3.4 says workflows must be *meaningful* — the verify loop with a real quote IS the product thesis (PR-FAQ: "verify the AI instead of trusting it"). A mock-quote inspector demos like a toy | Sharpen WO-004 acceptance: inspector renders an actual quoted passage + page from the seeded corpus; verified edge visually strikes on reject |
| R-2 | Cold start: grader opens :3000 and sees nothing but a default page | 🔴 | 3.1 requires UI "designed for the intended user" — first impression is graded before any workflow runs | One-line entry: home page links the seeded sample map (PRD FR-17a, cut from scope but costs ~1 hr) — instant magic-moment teaser |
| R-3 | Demo recording (M9) has no narrative outline | 🟡 | The recording is the single artifact showing "meaningful workflows" to a human grader — structure it like the PR-FAQ: pain (weekend of citation-tracing) → magic moment (upload → map assembles) → trust (click edge, read quote, verify) | Draft the 3-minute demo script now; record Dec 14 against it |
| R-4 | README "intended users and use cases" not yet written | 🟡 | Explicit submission requirement; PM owns the words | Distill PRD §2 (Priya persona + 2 use cases) into README section — half page |

**What I'd NOT add (PM discipline):** landing-page marketing (FR-1 full scope), onboarding flows, free-tier counters — none move the func 3.1/3.4 grade; all are stretch if DL-0–4 finish early.

**DECISION REQUESTED from human PM seat:** ratify R-1–R-4 into WO-004 acceptance + P3 tasks (yes/no per item, or edits). TPM routes ratifications into the queue.
