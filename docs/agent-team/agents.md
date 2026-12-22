# Agents

**Snapshot:** 2026-12-22 15:46 UTC, read from `GET /api/companies/{companyId}/agents`, each agent's `/skills` and `/config-revisions`, and the instruction files on disk.

Company: **my-paperclip** (task prefix `MYPA`). No budget is set, for the company or for any agent. New agents need no approval (`requireBoardApprovalForNewAgents: false`).

## At a glance

| Agent | Job | Adapter | Model | Effort | Reports to | Woken by |
|---|---|---|---|---|---|---|
| [[Staff] Claude-Opus-5.6-xhigh](#staff-claude-opus-56-xhigh) | Chief of staff, the user's only contact | `claude_local` | `claude-opus-5-6` | `xhigh` | nobody | chat, "Handover:" and "Decide:" tasks |
| [[PM]-Codex-Sol-5.6](#pm-codex-sol-56) | Product manager | `codex_local` | `gpt-5.6-sol` | not set | nobody | daily routine, "Decide:" tasks |
| [[TPM] Codex-Sol-5.6-high](#tpm-codex-sol-56-high) | Technical program manager | `codex_local` | `gpt-5.6-sol` | `high` | nobody | two routines |
| [[SDM] Claude-Opus-5.6-high](#sdm-claude-opus-56-high) | Software development manager | `claude_local` | `claude-opus-5-6` | `xhigh` | nobody | hourly routine, "Decide:" tasks |
| [[SDE] Claude-Opus-5.6-high](#sde-claude-opus-56-high) | Senior SDE: builds and reviews | `claude_local` | `claude-opus-5-6` | `high` | [SDM] | tasks from the SDM |
| [[SDE] Codex-Sol-6.2-high](#sde-codex-sol-62-high) | Senior SDE: builds and reviews | `codex_local` | `gpt-6.2-sol` | `high` | [SDM] | tasks from the SDM |
| [[SDE] GLM-5.3-Flash-high](#sde-glm-53-flash-high) | Senior SDE: builds only | `opencode_local` | `paperclip/glm-5.3-flash:cloud` | `high` | [SDM] | tasks from the SDM; none yet |
| [[SDE] Minimax-M3.1-Flash-high](#sde-minimax-m31-flash-high) | Senior SDE: builds only | `opencode_local` | `paperclip/minimax-m3.1-flash:cloud` | `high` | [SDM] | tasks from the SDM; none yet |
| [[QA] Ollama-Deepseek-v4.1-Flash-high](#qa-ollama-deepseek-v41-flash-high) | Tester | `opencode_local` | `paperclip/deepseek-v4.1-flash:cloud` | `high` | nobody | two-hourly routine |

## Three things the workflow reads from this setup

Changing any of these changes how work flows, without an error message.

1. **The start of the name.** The instructions find colleagues by name: "the agent whose name starts with `[PM]`", `[SDM]` or `[Staff]`. Keep those prefixes, and keep one agent for each.
2. **`reportsTo`.** The SDM's team is every agent that reports to it. An SDE that doesn't report to the SDM never gets work.
3. **Section headings in the SDE instructions.** The SDM gives build work to an SDE whose instructions have an "Implementing" section, and reviews to one with "Reviewing and merging". That is the only difference between the two SDE files.

## Settings shared by all nine

| Setting | Value | Meaning |
|---|---|---|
| `role` | `general` | No built-in role. The job comes from the instructions and the routine. |
| `runtimeConfig.heartbeat.enabled` | `false` | No timer. Agents wake for routines, assignments, comments and chat. |
| `heartbeat.wakeOnDemand` | `true` | Assigning a task or commenting on it wakes the agent. |
| `heartbeat.maxConcurrentRuns` | `20` | One agent can have several sessions at once ([lessons.md](lessons.md) L4). |
| `heartbeat.intervalSec`, `cooldownSec`, `skipTimerWhenNoActionableWork` | `300`, `10`, `true` | Not used while the timer is off. |
| `permissions.canCreateAgents`, `canCreateSkills` | `true`, `true` | Any agent may hire agents and create skills. |
| `adapterConfig.instructionsBundleMode`, `instructionsEntryFile` | `managed`, `AGENTS.md` | Paperclip stores the instructions, not this repo. |
| Skills | `paperclip`, `complain`, `suggestion-box` (all `paperclipai/paperclip/…`) | [Staff] has five more, listed in its section. |
| Tools | GitHub (47 tools), Linear (245), Notion (57) | Company defaults. No tool call needs approval ([connections.md](connections.md)). |

### Settings by adapter

| | Claude Code (`claude_local`) | Codex (`codex_local`) | OpenCode (`opencode_local`) |
|---|---|---|---|
| Agents | Staff, SDM, SDE Claude | PM, TPM, SDE Codex | QA, SDE GLM, SDE Minimax |
| Permission mode | `dangerouslySkipPermissions: true` | `dangerouslyBypassApprovalsAndSandbox: true` | not set; the adapter's default allows every tool |
| Effort setting | `effort` | `modelReasoningEffort` | `variant` |
| Run timeout | `timeoutSec: 0` (none) | `timeoutSec: 0` (none) | not set; default none |
| Grace period on stop | `graceSec: 15` | `graceSec: 15` | not set; default 20 s |
| Other | `maxTurnsPerRun: 1000` | `search: false`, `fastMode: false` | – |
| Model access | the board user's Claude subscription | the board user's OpenAI subscription | the host's Ollama server ([connections.md](connections.md#model-access)) |
| Program on the host | Claude Code 2.1.353 | Codex 0.179.0 installed. Paperclip also bundles 0.177.4; which one sessions use is **unverified** | OpenCode 2.6.6 |

Some Codex sessions still ran in a sandbox that made the shared repository's `.git` folder read-only, although the bypass setting is on ([lessons.md](lessons.md) L25).

## Required on every Claude agent

Every `claude_local` agent needs this environment variable. This is the owner's rule, and it applies to any Claude agent hired later, before its first run.

```text
CLAUDE_CODE_EXECUTABLE=/home/ubuntu/.local/bin/claude
```

- **Where it goes:** the agent's environment variables (`adapterConfig.env`), type `plain`. It is a path, not a credential, although the API shows it as redacted.
- **Why:** without it, Paperclip uses the Claude Code that comes with its own packages. That version was too old for the model, and the first runs failed ([lessons.md](lessons.md) L1).
- **What it turns off:** with the variable set, Paperclip no longer checks whether Claude Code is new enough for the model. The host has 2.1.353, while Paperclip lists 2.1.354 as the minimum for `claude-opus-5-6`. Sessions have worked so far.
- **On another host:** use the output of `command -v claude`.

## Instructions

Paperclip keeps each agent's instructions at `<paperclip-home>/instances/default/companies/<companyId>/agents/<agentId>/instructions/AGENTS.md`. The files in [instructions/](instructions/) are exact copies. Editing a copy here changes nothing in Paperclip.

| File | Used by |
|---|---|
| [staff.md](instructions/staff.md) | [Staff] |
| [pm.md](instructions/pm.md) | [PM] |
| [tpm.md](instructions/tpm.md) | [TPM] |
| [sdm.md](instructions/sdm.md) | [SDM] |
| [sde-build-and-review.md](instructions/sde-build-and-review.md) | [SDE] Claude, [SDE] Codex |
| [sde-build-only.md](instructions/sde-build-only.md) | [SDE] GLM, [SDE] Minimax |
| [qa.md](instructions/qa.md) | [QA] |

In a session, an agent also gets Paperclip's own system prompt, its task, and the routine prompt when a routine started it.

---

## [Staff] Claude-Opus-5.6-xhigh

The chief of staff. It is the only agent that talks to the user. It settles what the PM and the SDM can't, brings the rest to the user with a recommendation, sends the daily refresh, and maintains the team's rules and this playbook. The owner made it a supervisor: it improves how the agents work together and does not do their tasks.

| Setting | Value |
|---|---|
| Adapter, model, effort | `claude_local`, `claude-opus-5-6`, `xhigh` |
| Default environment | `Local`, set on the agent |
| Extra skills | `paperclip-board`, `paperclip-converting-plans-to-tasks`, `paperclip-create-agent`, `para-memory-files`, `first-task` |
| Instructions | [instructions/staff.md](instructions/staff.md) |
| Routine | none |
| Created | 2026-12-21 06:12 UTC, with the company |

## [PM]-Codex-Sol-5.6

Checks every new build issue against the spec and adds `paperclip-ready` when it matches. Decides feature questions. It may interpret the spec but not change it.

| Setting | Value |
|---|---|
| Adapter, model, effort | `codex_local`, `gpt-5.6-sol`, not set (Codex's default; which level that is: **unverified**) |
| Default environment | not set; the project's `Local` applies |
| Instructions | [instructions/pm.md](instructions/pm.md) |
| Routine | [`[PM] daily-routine`](routines.md#pm-daily-routine) |
| Created | 2026-12-21 06:27 UTC |

## [TPM] Codex-Sol-5.6-high

Keeps the roadmap in line with the PM documents, creates the Linear issues, and writes the daily refresh.

| Setting | Value |
|---|---|
| Adapter, model, effort | `codex_local`, `gpt-5.6-sol`, `high` |
| Default environment | not set; the project's `Local` applies |
| Instructions | [instructions/tpm.md](instructions/tpm.md) |
| Routines | [`[TPM] bi-hourly-routine`](routines.md#tpm-bi-hourly-routine), [`[TPM] daily-refresh`](routines.md#tpm-daily-refresh) |
| Created | 2026-12-21 07:32 UTC |

## [SDM] Claude-Opus-5.6-high

Assigns build and review work to the Senior SDEs, creates QA issues, and decides technical questions. It does not write code in its routine. Its effort is `xhigh`, although the name says high.

| Setting | Value |
|---|---|
| Adapter, model, effort | `claude_local`, `claude-opus-5-6`, `xhigh` |
| Default environment | not set; the project's `Local` applies |
| Instructions | [instructions/sdm.md](instructions/sdm.md). The first section, on creating pull requests, is left over from when this agent was the developer. |
| Routine | [`[SDM] hourly-triage`](routines.md#sdm-hourly-triage) |
| Created | 2026-12-21 06:48 UTC |

## [SDE] Claude-Opus-5.6-high

Builds issues, fixes review findings, and reviews and merges other SDEs' pull requests.

| Setting | Value |
|---|---|
| Adapter, model, effort | `claude_local`, `claude-opus-5-6`, `high` |
| Default environment | `Local`, set on the agent |
| Instructions | [instructions/sde-build-and-review.md](instructions/sde-build-and-review.md) |
| Routine | none |
| Created | 2026-12-21 19:25 UTC |

## [SDE] Codex-Sol-6.2-high

Same job as the Claude SDE. The two review each other's work.

| Setting | Value |
|---|---|
| Adapter, model, effort | `codex_local`, `gpt-6.2-sol`, `high` |
| Default environment | `Local`, set on the agent |
| Instructions | [instructions/sde-build-and-review.md](instructions/sde-build-and-review.md) |
| Routine | none |
| Created | 2026-12-21 19:28 UTC |

## [SDE] GLM-5.3-Flash-high

Builds issues and fixes review findings. Never reviews or merges. It has not run a task yet, so this setup is untested in practice.

| Setting | Value |
|---|---|
| Adapter, model, effort | `opencode_local`, `paperclip/glm-5.3-flash:cloud`, `variant: high` |
| Default environment | not set; the project's `Local` applies |
| Instructions | [instructions/sde-build-only.md](instructions/sde-build-only.md) |
| Routine | none |
| Created | 2026-12-22 03:50 UTC |

## [SDE] Minimax-M3.1-Flash-high

Same job as the GLM SDE. It has not run a task yet either.

| Setting | Value |
|---|---|
| Adapter, model, effort | `opencode_local`, `paperclip/minimax-m3.1-flash:cloud`, `variant: high` |
| Default environment | not set; the project's `Local` applies |
| Instructions | [instructions/sde-build-only.md](instructions/sde-build-only.md) |
| Routine | none |
| Created | 2026-12-22 05:15 UTC |

## [QA] Ollama-Deepseek-v4.1-Flash-high

Tests finished stories on `main` and records the result in Linear. Creates bug issues. Never fixes anything.

| Setting | Value |
|---|---|
| Adapter, model, effort | `opencode_local`, `paperclip/deepseek-v4.1-flash:cloud`, `variant: high` |
| Default environment | not set; the project's `Local` applies |
| Instructions | [instructions/qa.md](instructions/qa.md) |
| Routine | [`[QA] bi-hourly-routine`](routines.md#qa-bi-hourly-routine) |
| Created | 2026-12-21 19:42 UTC |

---

## Secrets

Named only. None of these values is in this repo.

| Name | Held by |
|---|---|
| Claude subscription sign-in | Paperclip, AI connection "My Claude subscription" |
| OpenAI subscription sign-in | Paperclip, AI connection "My OpenAI subscription" |
| Key for the QA model endpoint | Paperclip, AI connection "Company Local endpoint" (the DeepSeek one) |
| Ollama account sign-in | the host's Ollama service, needed for `:cloud` models |
| GitHub, Linear and Notion sign-ins | Paperclip, tool connections of the same names |

`CLAUDE_CODE_EXECUTABLE` is a path, not a secret.
