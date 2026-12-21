# Working practices

**Snapshot:** 2026-12-21. Sources: the two routine prompts ([routines.md](routines.md)), the SDE agent's instructions ([agents.md](agents.md)), the owner decision recorded in `tpm/review-2026-12-20.md` step 5, and how runs MYPA-2 … MYPA-16 actually behaved.

These are the rules the agents are told to follow today. Where actual behavior differed, it is noted here and explained in [lessons.md](lessons.md).

## 1. Source-of-truth order

From the TPM prompt (SOURCE-OF-TRUTH RULES), applied by every agent:

1. **PM documents** (`pm/`, today mainly `pm/lite-prd.md`) define scope and intent. Confirmed requirements and product decisions win.
2. **Roadmap** (`tpm/`, today `tpm/claimatlas-lite-roadmap.md`) defines planned outcomes, milestones, dependencies, and incremental deliverables.
3. **Linear** (team LRRM523, project ClaimAtlas) holds execution work.
4. **Repository code and merged PRs** are the strongest evidence that something is already built.

Corollaries:

- Agents don't infer requirements the PM docs don't support.
- A missing Linear issue doesn't prove the work is unbuilt. The TPM checks the code and PRs too.
- On conflict or ambiguity, the TPM records it and stops that part until a human decides.

For engineering decisions inside the code, `docs/agents/domain.md` says: the code and the scope note at the top of `TDD.md` win over older TDD decisions (D1–D10).

## 2. Who writes where

| Area | Writer | Notes |
|---|---|---|
| `pm/`, `PRD.md` | Human (with agent help in chat) or the PM agent on an assigned task | The TPM must not edit PM docs. |
| `tpm/` | TPM agent | Roadmap edits are limited to sections affected by PM changes. Human notes are preserved. Nothing is silently deleted; superseded work is marked "proposed for removal". |
| Application code, tests, CI | SDE agent | Only the scope of one Linear issue per run. No unrelated refactors or dependency upgrades. |
| `docs/agent-team/` | Chief of staff | This playbook. |
| Linear issues: create | TPM agent | At most 5 per run, always in Backlog, deduplicated by a stable `TPM-SOURCE:` marker. |
| Linear issues: claim, comment, In Progress → In Review | SDE agent | The SDE keeps the existing human assignee and never changes priority, project, cycle, milestone, or labels. |
| Linear `paperclip-ready` label | **Human only** | |
| Linear → Done, PR merge | **Human only** | |

## 3. Branching and pull requests

- **Owner decision 2026-12-20** (`tpm/review-2026-12-20.md`, step 5): every role works on `main`, with **no branch protection**. Rules: one working directory per session; `git pull --rebase origin main` right before each push; stage named paths only; one writer per folder (`tpm/`, `pm/`, `pe/`, code = SE). **The SE loop opens PRs by instruction.** Switch to protected `main` + PR auto-merge on green CI only if the SE loop pushes broken code to `main`.
- **SDE:** one branch per Linear issue, named `linear/<ISSUE-ID>-<short-description>` (e.g. `linear/LRR-2-lite-local-shell`). It opens a PR against `main` with the title `<ISSUE-ID> <Concise outcome>` and a body with these sections: Summary · Linear issue · Acceptance criteria · Validation · Risks · Follow-up. It **never merges**. It must not open a ready-for-review PR when checks fail, and must not weaken or skip tests to pass.
- **SDE PR mechanics:** create the PR with `gh pr create --base main --head <branch> --fill`, verify it with `gh pr view`, and only then link it in Linear and move the issue to In Review. Don't use the GitHub MCP `create_pull_request` tool (it opens a form only a person can submit).
- **TPM:** commits roadmap changes in the shared checkout. Neither the TPM prompt nor the owner decision says whether the TPM pushes or opens a PR, and in practice its commits stayed local (see [lessons.md](lessons.md) L6).
- **Chief of staff / ad-hoc work:** deliverables meant for review go on their own branch and PR (e.g. this playbook, branch `docs/MYPA-15-agent-team-playbook`).

## 4. Review gates and human approvals

| Gate | Who | Where it is enforced |
|---|---|---|
| PM scope decisions, conflict resolution | Human | TPM prompt: on ambiguity, stop and report |
| Clearing a generated issue for implementation (`paperclip-ready`) | Human | TPM prompt forbids agents adding it; SDE prompt requires it |
| Creating missing Linear labels | Human (Linear admin) | Both prompts: "do not create labels automatically" |
| Committing an issue to a cycle, setting priority not stated in PM docs | Human | TPM prompt |
| Reviewing and merging a PR | Human | SDE prompt "Do not merge"; no branch protection, so this is by instruction only |
| Moving a Linear issue to Done | Human (after merge + green checks) | SDE prompt |
| Changing agents, routines, connections | Human (board) | Not enforced in Paperclip: every agent has `canCreateAgents` and no tool policies are set. By convention only. |
| Hiring new agents | — | `requireBoardApprovalForNewAgents: false`: no approval required |
| Tool calls (GitHub / Linear writes) | — | No tool policies: no per-call approvals |

**Paperclip-side approvals:** none are configured. No execution policies (review/approval stages) are set on routine tasks, no tool policies, no board approval for hires. Every gate above is enforced by prompt wording, not by Paperclip. To make a gate binding, see the recommendations in [lessons.md](lessons.md).

## 5. Run discipline

- **One issue per SDE run.** It picks by Linear priority > due date > current cycle > earliest milestone > documented impact > oldest. It re-checks for an existing claim or PR immediately before claiming and stops if one exists. It resumes its own In Progress issue before picking a new one.
- **Claim comment:** "Claimed by the Paperclip SDE agent at [timestamp]. Beginning implementation in [repository]."
- **No-op runs are normal.** The TPM reports "No PM changes detected" when nothing changed and nothing is pending. The SDE reports "No eligible SDE work" when no issue has `paperclip-ready`. Neither changes anything in that case.
- **Final report on the Paperclip task.** Each routine run ends with a structured report as a comment on its MYPA task (fields listed in each prompt's FINAL REPORT section).
- **Blockers:** stop, comment the exact blocker and the decision needed on the Linear issue, and don't pick a second issue.
- **Secrets and production:** never expose secrets; never modify production data or infrastructure.

## 6. Talking to the team

- The user talks to the **chief of staff** for anything cross-cutting. Questions about a specific run go as a comment on that run's MYPA task, which wakes the assigned agent (`wakeOnDemand`).
- Agents name tasks by identifier (MYPA-n, LRR-n) and avoid raw IDs in messages to the user.

## Stale documents

These repo docs predate the Paperclip team and conflict with the live setup. They are left unchanged (this task documents only); updating or bannering them is a recommendation in [lessons.md](lessons.md) L11.

| Document | What is stale |
|---|---|
| `tpm/team-mechanisms.md` §9 (branch & workspace schema) | Describes one worktree per role, a long-lived `docs/tpm` branch and `feat/wo-<id>-<slug>` branches. Superseded by the 2026-12-20 decision (everyone on `main`, SE opens PRs) and by Paperclip's single shared checkout. |
| `tpm/team-mechanisms.md` §1–§3 | Assumes one human rotating PM/PE/TPM hats with a single "Viber" coding agent and a file-based work queue (`tpm/work-queue.md`). Work now flows through Linear and Paperclip routines. |
| `tpm/work-queue.md`, `tpm/requirement-register.md` | Already bannered as superseded (2026-12-20). The SDE now takes work from Linear, not the queue. |
| `docs/agents/issue-tracker.md` | Says issues live in **GitHub Issues** and to use `gh`. Execution issues now live in **Linear** (LRRM523 / ClaimAtlas). |
| `docs/agents/triage-labels.md` | Maps `ready-for-agent` etc. The live readiness label is `paperclip-ready` in Linear. |
| `prompts/pm.md`, `prompts/se.md`, `prompts/tpm.md`, `prompts/pe.md` | Logs of what the human asked in chat sessions (Dec 3–15). They are **not** the Paperclip agents' prompts. Those are in [agents.md](agents.md) and [routines.md](routines.md). |
| `pm/README.md` | Refers to "PM hat" sessions and `tpm/runs/`. The PM agent exists but has no routine. |
