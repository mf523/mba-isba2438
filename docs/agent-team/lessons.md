# Lessons so far

**Covers:** company creation (2026-12-21 06:12 UTC) through ~17:05 UTC the same day, i.e. Paperclip tasks MYPA-1 … MYPA-16, Linear LRR-2 … LRR-9, and PR #22.
**Rule for this file:** nothing here was changed while documenting. Each item gives what happened, the evidence, what (if anything) fixed it, and a **recommendation** or **open question** for the user to decide.

## Summary

| # | Lesson | Status |
|---|---|---|
| L1 | Bundled Claude Code was too old for the model, so SDE runs failed | Fixed (engine override); MYPA-6/8 still open |
| L2 | A routine task got stuck in a recovery loop | Fixed on MYPA-5; root cause is prompt-level |
| L3 | Agents can't open PRs through the GitHub connection | Workaround in SDE instructions; upstream bug open |
| L4 | Two SDE runs worked the same Linear issue at once | Open; MYPA-14 needs closing |
| L5 | All agents share one checkout | Open |
| L6 | TPM roadmap commits never reached GitHub | Open |
| L7 | TPM prompt says hourly, schedule is every 2 h | Open question |
| L8 | Label names in the prompt didn't match Linear | Fixed after several prompt edits |
| L9 | TPM's "no PM change → stop" gate ignored unfinished work | Fixed in prompt |
| L10 | Linear OAuth token lifetime is 24 h | Unverified |
| L11 | Older process docs contradict the live setup | Open |
| L12 | SDE prompt references things that don't exist | Open |
| L13 | An interrupted run left an issue "In Progress" for ~6 h | Open |
| L14 | Every gate is prompt-only | Open question |
| L15 | PM and TPM agents have default instructions only | Open question |
| L16 | Agent names don't match their roles or settings | Cosmetic |

---

### L1. Engine version mismatch broke the first SDE runs

- **What happened:** the first two SDE routine runs, MYPA-6 (09:00 UTC) and MYPA-8 (09:26), failed immediately. Error: *"The ACP engine uses bundled Claude Code 2.1.257. This model requires Claude Code 2.1.280 or later. Set CLAUDE_CODE_EXECUTABLE in the agent environment to the path of a compatible Claude Code executable, or use engine: cli with a compatible installation."*
- **Fix:** at 09:28:54 UTC the SDE agent's `adapterConfig` was changed to add `env.CLAUDE_CODE_EXECUTABLE`, pointing at the host's Claude Code (`/home/ubuntu/.local/bin/claude`, 2.1.353 at snapshot). The [Staff] agent has the same override. The next run, MYPA-9 at 09:29, worked.
- **Still open:** MYPA-6 and MYPA-8 are still in **blocked** status.
- **Recommendation:** close MYPA-6 and MYPA-8 as resolved. In [reproduce.md](reproduce.md), install Claude Code ≥ 2.1.280 on the host and set the override **before** the first run. Host upgrades to Claude Code apply to these agents automatically; the bundled engine doesn't.
- **Owner's rule (added 2026-12-21 19:38 UTC):** every Claude agent gets `CLAUDE_CODE_EXECUTABLE=/home/ubuntu/.local/bin/claude`, including agents hired later. It is a path, not a credential. See [agents.md](agents.md#required-on-every-claude-agent).

### L2. Routine task stuck in a recovery loop (MYPA-5)

- **What happened:** a TPM run finished its work but left its own task **in progress** without a live continuation. Paperclip's repair returned the task to `todo` for a retry. The state never changed, so it did this 5/5 times and then stopped with `unchanged_source_state_exhausted`, handing recovery to the board. The TPM also reported that its Paperclip API connection had failed twice in that window.
- **Fix:** after the user asked, the TPM set the task to `done`.
- **Recommendation:** add a closing line to both routine prompts: "End every run by setting this Paperclip task to `done` (or `blocked` with the reason) in the same update as the final report."

### L3. Agents can't open PRs through the GitHub connection

- **What happened (MYPA-10, MYPA-14):** the GitHub MCP `create_pull_request` tool doesn't create the PR. It shows *"An interactive form has been shown to the user… The pull request has NOT been created yet"*. The form rendered inside the agent session, so the user never saw it. Because that call's outcome stayed "unconfirmed", Paperclip blocked the retry with `recovery_effect_outcome_unresolved` (protection against duplicate PRs). The `gh` command on the runner is a Paperclip wrapper that answers "requested GitHub command is not installed".
- **Fix / workaround:** at 16:39 UTC the board added PR instructions to the SDE agent: use `gh pr create`, verify with `gh pr view`, never call the MCP form. The SDE then downloaded official `gh` v2.108.0 (checksum-verified) into its run scratch directory, authenticated through the managed broker, and opened PR #22 at 16:41 UTC.
- **Upstream:** paperclipai/paperclip#21480.
- **Open question:** should real `gh` be installed on the host once (a manual admin step), so each run doesn't download it? Until #21480 is fixed, any agent that opens PRs (including [Staff]) needs the same instructions.

### L4. Two SDE runs worked on LRR-2 at the same time

- **What happened:** MYPA-10 (a routine run from 09:31) was resumed at 15:47 when the user asked "what's going on?". At 16:00 the hourly routine created MYPA-14, which picked up the same LRR-2 because the prompt says to resume your own In Progress claim. Both runs called the PR form. MYPA-14 ended **in_review**, waiting on a confirmation card ("submit the PR form and confirm"). MYPA-10 then created PR #22 via `gh` at 16:41.
- **Why coalescing didn't help:** `coalesce_if_active` folds a new firing into the routine's open task. It did fold the 15:01 firing into MYPA-10, but the 16:00 firing created a fresh task (MYPA-14) while MYPA-10 was still being worked from the user's comment. Why Paperclip no longer treated MYPA-10 as the active task at 16:00 is **unverified**. Separately, `maxConcurrentRuns: 20` lets the same agent run many sessions in parallel.
- **Current state:** MYPA-14's request is already satisfied because PR #22 exists. It only needs closing.
- **Recommendation:** close MYPA-14 (pointing at PR #22). Consider `maxConcurrentRuns: 1` for the SDE agent so a reopened task and a scheduled run can't overlap.

### L5. All agents share one working directory

- **What happened:** the project workspace is a single managed checkout (`PAPERCLIP_WORKSPACE_STRATEGY=project_primary`), and there is no execution-workspace policy. At snapshot that checkout was on the SDE branch `linear/LRR-2-lite-local-shell`. It also held the TPM's uncommitted `tpm/review-2026-12-20.md` change, an untracked `tpm/claimatlas-lite-roadmap.md`, and an untracked `.claude/`. The SDE runs noticed and carefully left them alone. This goes against the owner rule "one working directory per session" (2026-12-20). Concurrent runs (L4, and this MYPA-15 task alongside MYPA-16) share the same files.
- **How this task avoided it:** this playbook was written in a separate `git worktree` on its own branch.
- **Recommendation:** set a project execution-workspace policy that gives each run an isolated worktree, or at minimum have each routine prompt create its own worktree. The exact policy fields to use are **unverified**; check `paperclipai project update --execution-workspace-policy-json` against the Paperclip docs.

### L6. The TPM's roadmap never reached GitHub

- **What happened:** the TPM committed `3e30474` (reconcile Lite roadmap) and `4c43137` (resume Lite Linear handoff) on the **local** `main` of the shared checkout. `origin/main` is still `b195d3e`. MYPA-12 later "restored the roadmap into the active workspace", so the same file now also sits untracked in the working tree on the SDE branch.
- **Impact:** the roadmap that drives Linear isn't on GitHub. SDE branches cut from `origin/main` don't have it, and a checkout reset would lose it.
- **Root cause:** the TPM prompt has no "push" or "open PR" step. The owner decision says roles work on `main` with `git pull --rebase` before each push, but nobody told the TPM to push.
- **Recommendation:** decide whether TPM roadmap changes go straight to `main` (add "pull --rebase and push" to the TPM prompt) or through a PR (add a PR step). Then push the two stranded commits once.

### L7. TPM cadence: prompt says hourly, schedule is every 2 hours

- The prompt says "reconcile … once per hour". The trigger is `0 */2 * * *`, and the routine was renamed "bi-hourly" to match. The TPM pointed this out on MYPA-5.
- **Open question:** which is intended? If 2 hours, change "once per hour" in the prompt. If hourly, change the cron.

### L8. Label names in the TPM prompt didn't match Linear

- **What happened:** the first TPM prompt required `tpm-generated`, `agent/frontend` and `agent/QA`, and Linear had none of them. The first reconciliation (MYPA-2) created no issues and reported the missing labels. The user asked for the prompt to use `agent/TPM` + `agent/SDE` instead (MYPA-5, revisions 9–12), and MYPA-7 created LRR-2 … LRR-6 with those. Later `tpm-generated` was created in Linear, and the prompt switched back to `tpm-generated` + `agent/SDE` (revision 13). MYPA-11 was blocked on the label in between, and MYPA-12 created LRR-7 … LRR-9. LRR-2 … LRR-6 now also show `tpm-generated`. Who relabeled them is **unverified**.
- **Lesson:** create the Linear labels **before** turning on the routine, and keep the label list in one place. [reproduce.md](reproduce.md) does both.

### L9. The TPM's no-change gate originally ignored unfinished work

- **What happened:** MYPA-3, MYPA-4 and MYPA-5 all stopped at "No PM changes detected", even though eight deliverables were still Missing, because the label gate had blocked them.
- **Fix:** the prompt now resumes any Missing, blocked, ambiguous or deferred work from the previous run even when the PM docs haven't changed.

### L10. Linear OAuth token lifetime

- The Linear grant's access token showed an expiry 24 h after connecting. Whether Paperclip refreshes it silently is **unverified**; health was `ok` at snapshot.
- **Recommendation:** after the first 24 h, check the connection's health in Paperclip. If it shows re-authorization needed, reconnecting is a manual human step.

### L11. Older process docs contradict the live setup

- See [practices.md § Stale documents](practices.md#stale-documents): `tpm/team-mechanisms.md` §9, `docs/agents/issue-tracker.md` (GitHub Issues vs Linear), `docs/agents/triage-labels.md` (`ready-for-agent` vs `paperclip-ready`), and the `prompts/` logs that look like agent prompts but aren't.
- **Risk:** the SDE is told to read repo docs before editing, so it may follow the stale ones.
- **Recommendation:** add a short "superseded by `docs/agent-team/`" banner to each, like the 2026-12-20 banners on the work queue.

### L12. The SDE prompt points at things that don't exist

- Its example label is `agent/backend`; the real one is `agent/SDE`.
- It says "move to Blocked if that status exists"; LRRM523 has no Blocked status.
- It says to read the repository's `AGENTS.md`; there is none on `main`.
- **Recommendation:** either add a `Blocked` status in Linear and an `AGENTS.md` at the repo root (build/test commands, where things live, the doc lanes), or reword the prompt.

### L13. An interrupted run left LRR-2 claimed with no work for ~6 hours

- **What happened:** MYPA-10 claimed LRR-2 at 09:33 UTC (moved it to In Progress, posted the claim comment) and then stopped before writing code. Nothing noticed until the user asked at 15:47.
- **Why nothing fired in between:** the routine run history has **no scheduled firings at all between 09:31 and 15:01 UTC** for either routine. The next ones arrived at 15:01, a minute past the hour, so the Paperclip server was most likely not running and `catchUpPolicy: skip_missed` dropped the missed hours. That is an inference: no downtime log was read. The 15:01 SDE firing was then **coalesced into MYPA-10** because that task was still open.
- **Recommendation:** add a stale-claim rule to the SDE prompt, e.g. "If an issue you claimed has no pushed commit after 2 hours, comment and resume it first." If Paperclip runs on a machine that sleeps or restarts, run it as a service (`paperclipai service`) so schedules keep firing.

### L14. Every gate depends on prompt wording

- All agents run with permission prompts off (`dangerouslySkipPermissions` / `dangerouslyBypassApprovalsAndSandbox`), may hire agents and create skills, and have no tool policies. GitHub `main` has no branch protection. "Don't merge", "don't add `paperclip-ready`" and "don't change agents" all rely on the model following its prompt.
- **Open question:** is that acceptable for this experiment? Options, cheapest first:
  1. Turn off `canCreateAgents` / `canCreateSkills` for PM/TPM/SDE.
  2. Add a Paperclip tool policy that requires approval for `merge-pull-request` and for Linear label writes.
  3. Turn on branch protection with required CI.

### L15. PM and TPM agents use the default instructions

- Both have the one-line Paperclip default `AGENTS.md`. The TPM's whole job is in its routine prompt. The PM has no job description at all and no routine; product docs are still written by the human. That makes the "PM docs" step of the workflow a human step today.
- **Open question:** should the PM get a role charter and possibly a routine? (For example, a daily check that turns user notes into `pm/` updates for human approval.)

### L16. Names don't match roles or settings

- "[SDM] Claude-Opus-5.5-high" acts as the SDE, and every prompt calls it SDE. "[Staff] Claude-Opus-5.5" runs at effort **high**, like the SDM. Cosmetic, but confusing when rebuilding. [reproduce.md](reproduce.md) keeps the current names so the rebuilt team matches; rename both teams together if you change them.
