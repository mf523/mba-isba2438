# Team Mechanisms — plan

**Owner:** TPM · **Version:** v1.0 · **Date:** 2026-12-03 (W1 D1) · Closes [retro #0](runs/retro-2026-12-03.md) actions 2–3.

**Team reality:** one human rotating three hats (PM / PE / TPM) + the Viber Coding Agent as the team's **engineer**. Mechanisms are therefore **file-based and async by design** — no sync meetings exist to skip.

---

## 1. Roles & decision rights

**Why there is no human engineer: the agent *is* the engineer.** It writes 100% of the production code, tests, and doc drafts (R in every build row of the RACI). The human **PE hat is therefore a tech-lead role, not a coding role**: it designs (ADRs), directs the agent via increments, reviews everything, and owns correctness — because [dev_workflow.md](../course_requirements/dev_workflow.md) makes the human responsible for the code regardless of who typed it.

| Hat | Owns | Decides | Must not |
|---|---|---|---|
| PM | Scope, PRD, priorities (P0/P1/P2) | What ships; P1/P2 cut lines | Change scope mid-increment |
| PE | TDD, ADRs (D1–D10), code, CI | Technical pivots (with ADR addendum) | Merge own unreviewed PRs to trunk |
| TPM | Roadmap, cadence, gates, risks, evidence | Baseline changes, gate go/no-go | Silently absorb scope into milestone |
| Viber Agent — **the engineer** | Implementation, tests, doc drafts (all production code) | Nothing — executes increments | Merge, deploy, or redefine acceptance |

Any decision made in conversation is written into the same-day run file; **the repo is the only memory**.

### 1.1 RACI *(A = accountable — one per row, always human · R = does the work · C = consulted · I = informed · Agent column = the engineer's execution work)*

| Activity | PM | PE | TPM | Agent |
|---|---|---|---|---|
| Concept, scope, priorities (PRD, P0/P1/P2) | **A/R** | C | C | I |
| Architecture & ADRs (D1–D10), tech pivots | C | **A/R** | I | C |
| DB schema + migrations design | I | **A** | I | R (drafts) |
| Increment implementation (build sessions) | I | **A** | I | R |
| Code review & merge to trunk | I | **A/R** | I | I *(cannot merge)* |
| Red-hat review pass (§3.6) | I | **A** | I | R |
| Tests: unit / integration / E2E | I | **A** | I | R |
| Golden-set labeling + eval CI gate (≥95%) | C | **A/R** | I | R (runner) |
| User recruitment + 20 interviews (M0 gate) | **A/R** | I | C | — |
| Metric definitions (PRD §3) + instrumentation | C | R | **A** | R (impl) |
| Roadmap, cadence, gate go/no-go, baseline | C | C | **A/R** | I |
| Daily / weekly refresh, retro, risk register | C | C | **A/R** | I |
| Devlog evidence per session (§4) | I | **A** | C | R |
| README + diagrams (must match code) | **A** | R | C | R (drafts) |
| Demo recording + submission package + portal SHA | C | R | **A/R** | I |
| Pricing & packaging (PRD §7) | **A/R** | C | I | — |
| [tech_arch.md](../course_requirements/tech_arch.md) — mandated stack; *enforced by: PR checklist stack-cite + M0 exit (clean-machine `compose up`)* | I | **A/R** | C | R |
| [func.md](../course_requirements/func.md) 3.1–3.6 — *enforced by: ROADMAP §3 trace + E2E tests + M1/M2 exit criteria* | **A** | R | C | R |
| [design_arch.md](../course_requirements/design_arch.md) — diagrams match code; *enforced by: weekly evidence-debt check + M3 regeneration from code* | I | **A/R** | C | R (drafts) |
| [dev_workflow.md](../course_requirements/dev_workflow.md) — agent-driven incremental loop; *enforced by: cadence stack (§2) + build-session agreement (§3) + devlog standard (§4)* | C | R | **A/R** | R |
| [submission.md](../course_requirements/submission.md) — deliverables; *enforced by: ROADMAP §3 checklist traceability + weekly evidence-debt = 0 + M3 gate (checklist 100%)* | C | R | **A/R** | I |

## 2. Cadence stack (all file-based)

| Mechanism | When | Artifact | Time-box |
|---|---|---|---|
| Daily refresh | every working day | `runs/daily-*.md` | 10 min |
| Weekly refresh (demo + scope-lock) | Fri | `runs/weekly-W__.md` | 60 min |
| Retro | after weekly | `runs/retro-*.md` | 30 min |
| Milestone gate review | M0/M1/M2/M3 exit | gate section of weekly run + PRD §8 record | 60 min |
| Escalation | blocker >1 day | becomes a decision item in next daily refresh | — |

### 2.1 Meeting protocol (every gathering, no exceptions)

The run file **is** the meeting — agenda, minutes, and action register in one. Chairs: **[TPM]** for all four types; **[PM]/[PE]** attend as the agenda requires; **[AGENT]** has no seat — it only receives todos as increments.

0. **Seat protocol — the chair never fills the seats.** [TPM] (the agent session) prepares, recommends, and counts; it **never decides [PM]/[PE] items**. Every such item enters the agenda as `DECISION REQUESTED from [hat]: <options + TPM recommendation>` and only the human, answering in that hat, turns it into a `DECISION`. [AGENT] items are only ever *reported* (PRs, CI, demo evidence) or *assigned* (next increment) — never debated. If TPM catches itself having decided a PM/PE item, it is logged as `PENDING RATIFICATION` for the next meeting, not treated as done.

1. **Agenda:** the template's section list *is* the agenda — no open-ended additions; anything new must cite a run file, PR, or risk row, else it's parked in "for weekly rollup".
2. **Timebox:** per-section limits are in §2; a section that overruns becomes a parked decision item, not an overrun meeting.
3. **Conclusions:** every decision is written the same session as `DECISION: <what> — <owner hat> · <date>` in the run file; undebated facts go to the evidence line, not prose. If it's not in the run file, it didn't happen.
4. **Todos:** never left in prose — each exits the meeting as exactly one of: a **work order** in `tpm/work-queue.md` (engineer-bound), an **increment** in the next daily (human, ≤1 day), a **scope-lock item** (next week), or a **retro action** (process change) — always with owner tag + due date + destination.
5. **Minutes:** none separately produced; runs are append-only within a day (Run 1/2/3), never edited after the day closes.
6. **Gate reviews** additionally require: exit criteria checked live against evidence (PRs, CI, demo), and the go/no-go recorded in the weekly run + PRD §8 before the meeting ends.

### 2.2 Hatted agent sessions (delegating a seat's *pen*, never its *seat*)

To put an agent in a PM/PE hat: **open a separate Viber session**, open with the role charter (`prompts/<hat>.md` pattern, e.g. "as a senior product manager…"), and give it **only the decision item + the docs it needs** — never the whole program. It returns a **DECISION RECOMMENDATION**: recommendation · rationale · what it would reject · dissent. That output enters the meeting as the hat's recommendation; it becomes a decision only when you ratify or edit it, logged as `DECISION … [hat·via-agent] ratified by [you]`.

Rules:
1. **Accountability does not move.** dev_workflow.md makes you responsible for correctness; the agent holds the pen, you hold the seat — the A stays human in §1.1.
2. **One charter per session**, narrow scope; a hatted agent asked about everything becomes TPM-with-a-costume.
3. **The value is a second perspective, not an independent mind** — same model, fresh context. Use PM-agent to argue user value against TPM logistics bias, PE-agent to argue technical risk. Never let two agent hats negotiate with each other without you in the loop; that's role theater.
4. This is how the PRD and TDD were produced on Dec 3 (see `prompts/pm.md`, `prompts/pe.md`) — the pattern is proven, it just wasn't formalized until now.

### 2.3 Report format standard (persistent)

Every table that reports state — register, audits, roadmap checklist/risk tables, work-queue orders, weekly deliverables, retro actions — uses **🚦 as column 2**: `| Item | 🚦 | …details… |`.
🟢 done / on-track · 🟡 partial / at-risk · 🔴 missing / blocked · ⚪ not applicable. Traffic lights appear only in column 2 (never inline in text columns), so any table is scannable down one edge. Run files are append-only history — their older tables are not retro-edited.

**TPM sweep report (chat-facing, fixed template):** every TPM requirement-sweep reply uses this exact shape —
1. **Headline** — one line: `Sweep <run#> (<HH:MM>) — <delta headline | no delta>`.
2. **Delta detail** — 1–3 lines, only if there is a delta (what moved, evidence refs).
3. **Lane table** — always the same 5 rows, fixed order, `| Lane | 🚦 | Move |`: `tech_arch [PE] · func [PM] · design_arch [PE] · dev_workflow [TPM] · submission [TPM]`. `Move` is empty or one short clause; no extra columns.
4. **Asks** — one line, fixed order: `Asks: push · pe/adr-001 · invites` (drop an ask only once resolved; append new ones at the end).
5. **Next** — one line naming the single next mover (SE work order / PM / PE / user).

## 3. Build-session working agreement *(retro action 3)*

0. **The engineer session starts by reading `tpm/work-queue.md`** — it claims an OPEN order by flipping status to `CLAIMED` (one session per increment — this is the coordination lock), and reports completion back to the queue + devlog. Meeting todos for the engineer **only travel as work orders in the queue**; anything assigned in a run file but not queued is not work, it's a wish.

1. **One session = one increment** from the current daily refresh — never a scope beyond it.
2. Session opens by citing the **FR + TDD decision** it implements; if neither exists, stop and define first.
3. Session closes only with: PR open (trunk is PR-only), tests green, **devlog entry written**.
4. PR self-review checklist: acceptance text of the FR · D-decision honored · error paths handled · evidence links added.
5. Agent output is always reviewed against the PRD acceptance text — **the human owns correctness** (per dev_workflow.md).
6. **Red-hat pass** before merge: a separate attacker-only Viber session ("break this increment: error paths, entitlement bypass, invalid input, concurrency") reviews the diff; findings become PR fixes. Mitigates the solo-review risk (ROADMAP §5).

## 4. Devlog evidence standard *(retro action 2 — submission.md #10)*

Each session logs to `docs/ai-devlog/YYYY-MM-DD-<slug>.md`: date · increment ID · prompt intent (1–2 lines) · what the agent produced · review verdict (accepted / fixed / rejected + why) · PR link. Weekly refresh spot-checks one entry; M3 curates these into the submission evidence package.
**Lane rule:** the devlog records **engineering sessions only** — entries are written by the session that did the build work, never authored or merged by TPM. TPM process evidence lives in `tpm/runs/`; PM/PE/TPM session prompt evidence lives in `prompts/`. A devlog file created out-of-lane is deleted, not merged (evidence is never edited to fit — it is removed and the run file tells the story).

## 5. Escalation & conflict rules

- **Scope threat** (new ask ≠ P0): PM hat rules at next scope-lock; between locks, TPM hat parks it in the daily refresh — never interrupt an increment.
- **Quality vs deadline:** quality gates (ROADMAP §4) are non-negotiable; the variable is scope (P1/P2 drop), never the gate.
- **Hat conflict** (e.g., PM wants feature, PE sees risk): decided in writing at weekly refresh; tie → P0s win.

## 6. Definition of done

- **Increment:** PR reviewed · CI green · devlog entry · FR/D trace in PR body.
- **Milestone:** ROADMAP exit criteria checked · gate decision recorded · evidence debt zero (devlog, diagrams, metrics current).

## 7. Mechanism health (what TPM watches)

| Signal | Healthy | Checked at |
|---|---|---|
| Retro actions completed | 100% by due week | next retro (carry-overs) |
| Evidence-debt days | 0 | daily refresh |
| Devlog spot-check pass | ≥9/10 entries meet §4 | weekly refresh |
| Increments vs plan | ≥80% of weekly scope-lock delivered | weekly refresh |

Failure of any signal for 2 consecutive weeks → becomes the top retro item with a root-cause pass.

## 8. Deliberately absent (and why)

- No status meetings (daily refresh replaces them) · no separate decision log (run files + TDD ADRs serve) · no token/process ceremonies beyond the cadence stack — the solo human's attention is the scarcest program resource; every mechanism must earn its time-box.

## 9. Branch & workspace schema (role isolation)

**Problem this solves:** role sessions share one working directory → uncommitted files collide on branch switches → pull failures; engineering commits sweep up program files (lane bleed).

**Schema:** each role owns a **branch lane** and (for any session that writes files) its own **git worktree** — git forbids the same branch checked out in two worktrees, so role isolation is machine-enforced, not discipline-enforced.

| Role | Branch lane | Workspace (worktree) | Writes | Merge path |
|---|---|---|---|---|
| Human + **[TPM]** | `docs/tpm` (long-lived) | `mba-isba2438/` (main checkout) | tpm/*, prompts/* | PR → main, merged daily |
| **[PM]** hat | none (artifacts land on `docs/tpm` PRs) | shares main checkout | **pm/** only: recommendations, product artifacts (interview guide, positioning) | artifacts merge via docs/tpm PRs |
| **[PE]** hat | none (artifacts land on `docs/tpm` PRs) | shares main checkout | **pe/** only: ADR addenda, review records | artifacts merge via docs/tpm PRs |
| **[AGENT]/SE** engineer | `feat/wo-<id>-<slug>` (one per work order, from origin/main) | `../mba-isba2438-se` | claimatlas/* + own devlog entries | PR → main, PE-gated |
| Red-hat session | none — read-only | same | nothing | findings → PR comments |

**Rules:**
1. Compose runs **only** in the SE worktree (dir name = compose project name → separate ports/volumes; TPM dir never runs the stack).
2. **Single-writer artifacts:** work queue written by [TPM] only (SE claims via PR description + devlog, TPM flips status at PR merge); devlog entries written only by the session that did the work (§4 lane rule); **doc lanes are single-hat:** `tpm/` ← TPM, `pm/` ← PM hat, `pe/` ← PE hat — no cross-hat writes, ever.
3. **Session start (SE):** `git fetch` → rebase feat branch on `origin/main` → read queue from merged state. **Session start (TPM):** read queue + PR states → update register/runs on `docs/tpm`.
4. A session never switches another role's branch in its own worktree; role hand-off happens through merged PRs on main, never through shared working trees.
