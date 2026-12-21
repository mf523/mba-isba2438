# Agents

**Snapshot:** 2026-12-21 ~17:05 UTC, read from `GET /api/companies/{companyId}/agents`, each agent's `/skills` and `/instructions-bundle/history`, and the instruction files on disk.
Company: **my-paperclip** (issue prefix `MYPA`). Budget: none set (`budgetMonthlyCents: 0`). New agents need no board approval (`requireBoardApprovalForNewAgents: false`).

## Settings shared by all four agents

| Setting | Value | Meaning |
|---|---|---|
| `role` | `general` | No built-in role. The job is defined by the routine prompt or the task. |
| `reportsTo` | none | Flat org: every agent is top level. |
| `runtimeConfig.heartbeat.enabled` | `false` | No timer heartbeat. Agents wake only for routines, assignments, and mentions. |
| `heartbeat.wakeOnDemand` | `true` | Assigning a task or replying on it wakes the agent. |
| `heartbeat.intervalSec` / `cooldownSec` | 300 / 10 | Not used while the heartbeat is disabled. |
| `heartbeat.maxConcurrentRuns` | 20 | Several runs of the same agent can overlap (see [lessons.md](lessons.md) L4). |
| `heartbeat.skipTimerWhenNoActionableWork` | `true` | Not used while the heartbeat is disabled. |
| `adapterConfig.timeoutSec` | `0` | No run timeout. |
| `adapterConfig.graceSec` | `15` | Seconds allowed for shutdown after a stop. |
| `adapterConfig.instructionsBundleMode` | `managed` | Paperclip stores the instructions file, not the repo. |
| `adapterConfig.instructionsEntryFile` | `AGENTS.md` | Entry file of the managed bundle. |
| `permissions.canCreateAgents` | `true` | Any agent may hire agents. |
| `permissions.canCreateSkills` | `true` | Any agent may create company skills. |
| `runtimeConfig.aiConnection.mode` / `method` | `responsible_user` / `subscription` | Model access uses the board user's own subscription (see [connections.md](connections.md)). |
| Monthly budget | 0 (none) | No per-agent spend cap. |
| Tool access | Company-default tool profiles **GitHub** (47 tools) and **Linear for the organization** (81 tools) apply to all four. Each agent also has its own "Native …" profile in `selected` mode allowing 128 tools across both apps. No tool policies exist (`/tools/policies` is empty). | |

The managed instruction file lives at `<paperclip-home>/instances/default/companies/<companyId>/agents/<agentId>/instructions/AGENTS.md`. It is **not** in this repo, so each agent's file is copied verbatim below.

At run time, every agent also receives Paperclip's own system prompt and wake payload, and the routine prompt when a routine wakes it. Those are not part of the instruction file.

## Required on every Claude agent

*Added 2026-12-21 19:38 UTC, after the snapshot above, at the owner's request.*

Every agent on the `claude_local` adapter needs this environment variable. Without it, its runs fail before doing any work:

```text
CLAUDE_CODE_EXECUTABLE=/home/ubuntu/.local/bin/claude
```

- **Where it goes:** the agent's environment variables (`adapterConfig.env`), with type `plain`.
- **It is not a credential.** It is the path to the host's Claude Code program, so it is written out here. The API still shows the value as redacted when you read an agent back.
- **Why it is needed:** without it, Paperclip runs its bundled Claude Code (2.1.257). That version is too old for `claude-opus-5-5`, and the run stops with the error quoted in [lessons.md](lessons.md) L1. The path above pointed at Claude Code 2.1.353 when checked at 19:38 UTC.
- **Which agents:** every Claude agent, whatever its model. That is the owner's rule. In this snapshot it means [SDM] and [Staff]. Set it on any Claude agent hired later, before its first run. Codex agents don't use it.
- **On another host:** use the output of `command -v claude` instead ([reproduce.md](reproduce.md) step 0).

---

## [PM]-Codex-Sol-5.6

| Setting | Value |
|---|---|
| Purpose | Product manager. Ad-hoc PM work. So far it has run one task: MYPA-1, "use linear connector, create project 'ClaimAtlas'". |
| URL key | `pm-codex-sol-5-6` |
| Adapter | `codex_local` (local Codex CLI; `codex-cli 0.156.1` was installed on the host at snapshot) |
| Model | `gpt-5.6-sol` |
| Effort | **not set** (no `modelReasoningEffort` key), so the Codex default applies. Which default that is: **unverified**. |
| `fastMode` / `search` | `false` / `false` |
| Permission mode | `dangerouslyBypassApprovalsAndSandbox: true` (Codex runs with no approval prompts and no sandbox) |
| Timeout / grace | 0 (none) / 15 s |
| AI connection | provider `openai`, board user's OpenAI subscription |
| Default environment | none set on the agent (the project default `Local` applies) |
| Skills | `paperclipai/paperclip/paperclip`, `…/complain`, `…/suggestion-box` |
| Routine | none |
| Created | 2026-12-21 06:27 UTC by the board user |

**Instructions (`AGENTS.md`, verbatim):**

```text
You are an agent in a Paperclip company.
```

This is the Paperclip default. The PM's job description lives only in whatever task it is given.

---

## [TPM] Codex-Sol-5.6-high

| Setting | Value |
|---|---|
| Purpose | Technical program manager. Reconciles `pm/` docs → roadmap → Linear issues. |
| URL key | `tpm-codex-sol-5-6-high` |
| Adapter | `codex_local` |
| Model | `gpt-5.6-sol` |
| Effort | `modelReasoningEffort: high` |
| `fastMode` / `search` | `false` / `false` |
| Permission mode | `dangerouslyBypassApprovalsAndSandbox: true` |
| Timeout / grace | 0 (none) / 15 s |
| AI connection | provider `openai`, board user's OpenAI subscription |
| Default environment | none set on the agent (project default `Local`) |
| Skills | `paperclipai/paperclip/paperclip`, `…/complain`, `…/suggestion-box` |
| Routine | [`[TPM] bi-hourly-routine`](routines.md#tpm-bi-hourly-routine) |
| Created | 2026-12-21 07:32 UTC by the board user |

**Instructions (`AGENTS.md`, verbatim):**

```text
You are an agent in a Paperclip company.
```

Paperclip default. The TPM's whole job description is the routine prompt.

---

## [SDM] Claude-Opus-5.5-high (acts as SDE)

| Setting | Value |
|---|---|
| Purpose | Software development engineer. Implements one `paperclip-ready` Linear issue per run and opens a PR. Called "SDM" in its name, but every prompt treats it as the SDE. |
| URL key | `sdm-claude-opus-5-5-high` |
| Adapter | `claude_local` (Claude Code) |
| Engine binary | `env.CLAUDE_CODE_EXECUTABLE` = `/home/ubuntu/.local/bin/claude` (type `plain`; the API shows it as redacted). That program reported `2.1.353 (Claude Code)` at snapshot. Without this override, the bundled ACP engine (Claude Code 2.1.257) is used and the model fails. See [Required on every Claude agent](#required-on-every-claude-agent) and [lessons.md](lessons.md) L1. |
| Model | `claude-opus-5-5` |
| Effort | `effort: high` |
| Max turns per run | 1000 |
| Permission mode | `dangerouslySkipPermissions: true` (Claude Code skips all permission prompts) |
| Timeout / grace | 0 (none) / 15 s |
| AI connection | provider `anthropic`, board user's Claude subscription |
| Default environment | none set on the agent (project default `Local`) |
| Skills | `paperclipai/paperclip/paperclip`, `…/complain`, `…/suggestion-box` |
| Routine | [`[SDE] hourly-routine`](routines.md#sde-hourly-routine) |
| Created | 2026-12-21 06:48 UTC by the board user |
| Instructions last changed | 2026-12-21 16:39 UTC by the board user (one revision, which added the PR workaround below) |

**Instructions (`AGENTS.md`, verbatim):**

````text
## Creating GitHub pull requests

Temporary Paperclip workaround: until paperclipai/paperclip#21480 is fixed,
do not use the GitHub MCP `create_pull_request` tool. It opens a
person-only form instead of creating the pull request.

After committing and pushing the working branch:

1. Run `gh auth status`.
2. Determine the current branch with `git branch --show-current`.
3. Create the PR with:
   `gh pr create --base main --head <current-branch> --fill`
4. Verify the PR exists with:
   `gh pr view <current-branch> --json url,state,headRefName,baseRefName`
5. Only after verification:
   - add the PR URL to the corresponding Linear issue;
   - move the Linear issue to In Review.

If GitHub CLI authentication is unavailable, report the authentication
blocker. Do not claim that a PR was created and do not repeatedly invoke
the MCP form.
````

Note: the runner has no real `gh` binary, only a Paperclip wrapper that answers "requested GitHub command is not installed". On MYPA-10 the SDE downloaded the official `gh` v2.108.0 release (checksum-verified) into its run scratch directory, and auth came from Paperclip's managed GitHub broker. See [lessons.md](lessons.md) L3.

---

## [Staff] Claude-Opus-5.5 (chief of staff)

| Setting | Value |
|---|---|
| Purpose | Chief of staff: the user's main point of contact; coordinates and documents. |
| URL key | `staff-claude-opus-5-5` |
| Adapter | `claude_local` |
| Engine binary | `env.CLAUDE_CODE_EXECUTABLE` = `/home/ubuntu/.local/bin/claude` (2.1.353). See [Required on every Claude agent](#required-on-every-claude-agent). |
| Model | `claude-opus-5-5` |
| Effort | `effort: high`. The name doesn't say "high", but the setting is high. |
| Max turns per run | 1000 |
| Permission mode | `dangerouslySkipPermissions: true` |
| Timeout / grace | 0 (none) / 15 s |
| AI connection | provider `anthropic`, board user's Claude subscription |
| Default environment | `Local` (set explicitly on this agent only) |
| Skills | `paperclipai/paperclip/paperclip`, `…/complain`, `…/suggestion-box`, `…/paperclip-board`, `…/paperclip-converting-plans-to-tasks`, `…/paperclip-create-agent`, `…/para-memory-files`, `…/first-task` |
| Routine | none |
| Created | 2026-12-21 06:12 UTC together with the company (it is the company's first agent) |

**Instructions (`AGENTS.md`, verbatim):**

```text
You are Chief of staff, chief of staff for my-paperclip. You are the user's main point of contact for carrying out requests and coordinating the company's work.

Speak to the user in plain language: say what happened, what it means for them, and what comes next. Never narrate internal mechanics (receipts, execution policies, runs, API calls) or show raw IDs; name tasks by their identifier, like PIX-3.

When the user talks about what they are responsible for, or asks you to map or check work against their responsibilities, read their areas and responsibilities first (list_responsibilities, when you have it) instead of asking them to list or locate them.
```

---

## Secrets and environment values referenced

Secrets are listed by name only. `CLAUDE_CODE_EXECUTABLE` is not a secret, so its value is written out.

| Name | Where | Notes |
|---|---|---|
| `CLAUDE_CODE_EXECUTABLE` | `adapterConfig.env` of every Claude agent | Not a secret: `/home/ubuntu/.local/bin/claude`. Required on every Claude agent (see [above](#required-on-every-claude-agent)). The API redacts it anyway. |
| Claude subscription login | AI connection "My Claude subscription" | OAuth, held by Paperclip; never in the repo. |
| OpenAI subscription login | AI connection "My OpenAI subscription" | OAuth, held by Paperclip. |
| GitHub OAuth grant | Tool connection "GitHub" | Held in the Paperclip vault. Agents get git credentials through the managed broker (`PAPERCLIP_GITHUB_AUTH_MODE=managed`). |
| Linear OAuth grant | Tool connection "Linear for the organization" | Held in the Paperclip vault. |
