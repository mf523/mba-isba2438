# Retro #2 — Day 1 evening (2026-12-03, ~18:30)

**Retro #:** 2 · **Scope/period:** W1 Day 1, runs 8–35 · **Milestone:** M0 complete, M1.2a shipped · **Loop phase reviewed:** build + review
**Facilitator:** [TPM] · **Inputs:** devlog sessions #2–#4 (engineering), PE review + fix pass F1–F5 (pe/), PM ratification sheet + decisions (pm/), runs 8–35 (tpm/runs/). PM/PE seats not present live — actions below go to the next ratification touchpoint; evidence is from the repo record, not memory.

---

**0. Carry-overs (from Retro #1)**
1. Confirm Dec 15 deadline → ✅ ROADMAP v3.0 re-baselined (P1/P2/P3).
2. Devlog evidence standard → ✅ team-mechanisms §4; 4 sessions logged same day.
3. Working agreement + queue contract → ✅ ratified; operated 3 full loops.

**1. Timeline** *(from runs + PR log)*
09:00 kickoff; three registers opened (M1–M9, G1–G11, R-1–R-4). ~15:00 walking skeleton on trunk (`1cec5f9`). ~15:30–17:30 host-disk EIO storm blocks Docker builds — 2h forensic detour (devlog S2). 16:45 clean-state verification: lint/typecheck/unit/compose/health all green. 17:15 PM collapses the three registers into one 13-row ratification sheet. 17:45 **human PM seat ratifies all 13 rows** (name "ClaimAtlas" retained). 17:50 SE claims WO-001 → PR #2 merged `ce2222b` (20-paper corpus + provider contract test). 18:18 PR #4 merged `280ca37` (**real arXiv PDF uploaded end-to-end**: 201 OK, 39,575-char normalized text, extraction job QUEUED→FAILED with honest M1.2b message). DL-0 🟢 · DL-2 amber (API). Three full claim→PR→merge→close loops in one day.

**2. Went well** *(keep)*
- **The queue contract worked.** Three claims via branch+commit, all delivered same-day with PR + devlog; zero decisions traveled through chat memory (runs 17–34).
- **Ratification collapse.** One sheet, 13 rows, ratified in ~30 min — unblocked the engineer the same evening (pm/ratification-sheet + decisions-ratified).
- **Verification discipline.** Clean-state checks, explicit exit codes, real-PDF acceptance, integration 9/9 — PE's fix pass (F1–F5) landed before features piled on top (devlog S2/S3).
- **Honest failures built in early** (FR-8 FAILED-with-reason, 413/422/403 envelopes) — matches func 3.6 verbatim from the first route.

**3. Friction** *(symptoms)*
- **No grader-visible artifact until 17:57.** Two work orders shipped before anything a grader can *see*; DL-1 (map render) surfaced late, as WO-006, after a TPM mapping error (runs 29–30).
- **Engineer idled ~2h** while review gates sat parked in the PE lane; devlog S3 records the "you are blocking the team work" prompt three times.
- **Lane bleed:** SE session wrote to `tpm/work-queue.md` and TPM artifacts (resolved by contract amendment — status flips OK, scope single-writer).
- **Standing asks aged all day:** push (PM-G6), `pe/adr-001`, interview invites — all ratified, none executed.

**4. Puzzles**
- Host disk hit 99% **twice**; the fix (freeing space) belongs to the machine owner and hasn't happened — standing single-point-of-failure for every compose demo.
- Registers multiplied before they collapsed: hats wrote sequentially all afternoon instead of reconciling once. PM's sheet was the fix — why wasn't it the default?

**5. Root cause** *(top 2)*
- *DL-1 miss:* TPM mapped demo targets onto backend increments without asking "what does the grader SEE at end of day?" → **fix (live):** every WO names its DL target; DL ledger checked at every sweep (Run 30 onward). WO-006 is now #1.
- *Engineer idle:* review gates had no clock. → **fix (live):** team-mechanisms §2.1 amendment — any review gate open >30 min escalates to the human seat; engineer proceeds on flagged risk rather than blocking.

**6. Actions** *(≤3 — carry to next ratification touchpoint)*

| # | 🚦 | Action | Owner | Due | Feeds |
|---|---|---|---|---|---|
| 1 | 🔴 | **WO-006 shipped — DL-1 map demoable at :3000** (top of queue; tripwire: if unclaimed by Dec 4 noon, TPM escalates) | SE | Dec 4 EOD | P1 exit |
| 2 | 🟡 | **Write `pe/adr-001`** (eval-waiver) **+ push `docs/tpm`** (pending user's "push") | PE / user | Dec 4 | M9 evidence |
| 3 | 🔴 | **Send 20 interview invites** (pivot gate ≥8/20 by Dec 10) | PM | Dec 4 start | M0 gate |

**7. Process debt**
- `prisma.config.ts` ignores `TEST_DATABASE_URL` → `db:migrate` can't target :5433 (devlog S2 finding b — needs a `db:migrate:test` script or doc).
- Devlog standard should require the **CI run URL** per merged PR (folds PM-7/G9 into §4 — one-line amendment, TPM to apply).
- Disk space on the demo host (user-owned; compose demos at risk until freed).
- LLM eval evidence: golden-set bar waived, but waiver must live in `pe/adr-001`, not just ROADMAP prose.
