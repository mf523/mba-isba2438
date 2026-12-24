# Working practices

**Snapshot:** 2026-12-22 15:46 UTC. Sources: the [instructions](instructions/), the [routine prompts](routines.md), the owner's decisions, and what the runs actually did.

Almost every rule here is enforced only by the wording of a prompt. See [what is not enforced](#what-is-not-enforced).

## Who decides

The owner set this on 2026-12-22.

| Question | Goes to | If they can't decide |
|---|---|---|
| What the product should do; an unclear acceptance criterion | PM | SDM, then chief of staff |
| How to build, fix, test or review it; stuck checks; tools | SDM | PM, then chief of staff |
| Anything the PM and the SDM can't settle | chief of staff | the user |
| Access, a credential, a check on a real computer, or something the user should know | chief of staff | the user |

**Only the chief of staff brings issues to the user**, already worked through and with a recommendation. No other agent messages the user, puts a card on a task for them, or assigns them a task. There are two exceptions: an agent answers when the user writes in its own chat, and Paperclip's own approval prompts go straight to the user.

**Only the user can** change or go against the spec, accept an issue that differs from it, change a rule they made, spend money, give access, change or restart Paperclip, and merge a pull request outside the SDM's flow.

### How a question travels

1. The agent creates a Paperclip task: `[LRR-n] Decide: <question>` for the PM or the SDM, or `[ROADMAP] Decide: …` from the TPM.
2. A build or review task waits for it as blocked. A routine run doesn't wait: it finishes the rest of its work.
3. The PM or the SDM answers in the same session: "Decision", "Why", and what the builder and the reviewer do. A decision about a feature is also posted on the Linear issue, starting with "PM decision:".
4. If they can't, they reassign the task to the other one, once, and then to the chief of staff. Being unsure is not a reason to pass it on: they choose the safest option that is easy to change.
5. When the decision task is done, Paperclip wakes the waiting task.

Everything else for the user goes in a task titled `Handover: …`, assigned to the chief of staff. Agents look for an earlier one on the same matter first.

As of the snapshot, no "Decide:" task has been created. The path is written down but hasn't been used.

## Sources of truth

1. **PM documents** (`pm/lite-prd.md` for ClaimAtlas Lite) decide scope.
2. **Roadmap** (`tpm/claimatlas-lite-roadmap.md` on `main`) holds milestones and order.
3. **Linear** holds the work.
4. **Code and merged pull requests** show what is really built.

A missing Linear issue doesn't prove that something isn't built. When the roadmap and the spec differ, the spec wins.

## Who writes where

| Area | Writer |
|---|---|
| `pm/`, `PRD.md` | the user only. The PM agent reads them. |
| `tpm/` | the TPM, straight to `main` |
| Code, tests, CI | the Senior SDEs, by pull request |
| `docs/agent-team/` | the chief of staff, by pull request |
| Linear: build issues | the TPM creates them, at most 5 a run, with a `TPM-SOURCE:` marker against duplicates |
| Linear: `paperclip-ready` | the PM, or the user |
| Linear: QA issues | the SDM creates them, QA works them |
| Linear: bug issues | QA |
| Agents' instructions and routines | the user, or the chief of staff when the user asks. An agent may edit its own routine. |

## From issue to merge

1. **Ready.** The PM compares the issue with the spec and adds `paperclip-ready` if it matches. If it doesn't match or can't be checked, the label is the user's decision. The PM never removes the label, and never adds it again after someone removed it.
2. **Assigned.** The SDM picks the top ready issue without open dependencies. Limits: 2 open build tasks at once, 1 new one per run. It names a builder and a different SDE as reviewer.
3. **Built.** The builder works on `linear/<ISSUE-ID>-<short-description>`, merges the latest `main` into it, runs all checks and opens the pull request.
4. **Reviewed.** The reviewer checks out the branch, runs the checks itself and maps every acceptance criterion to verified or not verified.
5. **Sent back**, if anything blocks. The builder fixes, merges `main` again, updates the pull request's description and returns it. Every third send-back goes to the SDM for a decision. Build tasks are created with `maxReviewRounds: 50`, because Paperclip's own limit of 3 hands the review to the user ([lessons.md](lessons.md) L22).
6. **Merged by the reviewer**, only when nothing blocks, every criterion is verified, every GitHub check passed, there is no conflict, and the head commit is the one reviewed.
7. **Tested.** The SDM creates a QA issue. QA tests on `main`. A failure becomes a bug issue, which goes through step 1.

Nobody reviews their own work. A pull request that isn't linked to a Linear issue from the flow waits for the user, like this playbook.

## Working copies

The project folder is shared by every session. In it, agents only read and run git commands. Each works in its own worktree:

| Worktree | Used for |
|---|---|
| `.worktrees/<ISSUE-ID>` | building |
| `.worktrees/review-pr-<n>` | reviewing |
| `.worktrees/qa-<QA-ISSUE-ID>` | testing; QA removes it afterwards |
| `.worktrees/tpm`, `.worktrees/tpm-daily` | the TPM's two routines |
| `.worktrees/.playwright-browsers` | one shared browser download |

`.worktrees/` is ignored through `.git/info/exclude`, not `.gitignore`.

- Never force-push. Only the TPM pushes to `main`, and only `tpm/` files.
- Commit before any experiment. A session can be cut off at any moment.
- The machine is shared too. Paperclip uses port 3100, so check that a port is free before serving a test on it.

## Run rules

- **Handing a task on ends the session.** Paperclip stops an agent the moment its task moves to someone else, so that update is always the last action.
- **Every step must be safe to repeat.** Look for the task, comment or issue before creating it.
- **Nothing to do is a normal result.** Most runs report no change and stop.
- **Missing a tool or access means stop.** Hand it over once. Never look for another way in: no reading other processes, Paperclip's files or its database, and no creating tokens ([lessons.md](lessons.md) L23).
- **Timestamps come from the clock**, in UTC.
- **QA reports only what it saw run.** Something this server can't run is "not verified", with steps for the user.

## Daily refresh

At 7:30 am Pacific the TPM writes `tpm/runs/daily-YYYY-MM-DD.md` to `main` and hands a short version to the chief of staff. The chief of staff checks each item against the live records, drops what is settled, adds recommendations and sends one message to the user.

## What is not enforced

- Every agent runs without permission prompts and may hire agents. No tool policy exists.
- `main` has no branch protection. An agent that ignored its instructions could merge or push anything.
- "Only the PM adds `paperclip-ready`" and "only the chief of staff writes to the user" are rules in text. Paperclip doesn't check them.

[lessons.md](lessons.md) L14 lists ways to tighten this.

## Stale documents

These are older than the Paperclip team and contradict it. Agents are told to read the repository's documentation, so they can be misled by them. They were left unchanged.

| Document | What is out of date |
|---|---|
| `docs/agents/issue-tracker.md` | Says issues live in GitHub Issues. They are in Linear. |
| `docs/agents/triage-labels.md` | Uses `ready-for-agent`. The label is `paperclip-ready`. |
| `tpm/team-mechanisms.md` §1–§3, §9 | One person switching roles, a file-based queue, one worktree per role |
| `tpm/work-queue.md`, `tpm/requirement-register.md` | Already marked as superseded |
| `prompts/*.md` | Logs of earlier chat sessions, not the agents' prompts |
| `pm/README.md` | Describes PM work as chat sessions |
