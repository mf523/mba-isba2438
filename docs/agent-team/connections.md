# Connections

**Snapshot:** 2026-12-21 ~17:05 UTC, read from `GET /api/companies/{companyId}/tools/connections`, `/tools/profiles/summary`, `/tools/policies`, `/ai-connections`, `/projects`, and the Linear MCP (`get-team`, `list-issue-statuses`, `list-issue-labels`, `list-issues`).
No secret values appear here. Tokens are held in the Paperclip vault and never land in the repo.

## Overview

| Connection | Kind | Auth | Ownership | Installed for | Health at snapshot |
|---|---|---|---|---|---|
| **GitHub** | Tool (remote MCP `https://api.githubcopilot.com/mcp/`) | OAuth via Paperclip cloud connector, profile `github.code`. Requested scopes: none listed (`scopes: []`), so the granted scope is whatever the connector profile grants: **unverified**. | `platform_shared`, credential policy `per_user`; subject is the board user | whole company | `ok` ("Remote MCP server responded to tools/call") |
| **Linear for the organization** | Tool (remote MCP `https://mcp.linear.app/mcp`) | OAuth authorization code via dynamic client registration; scopes `read write` | `dcr`, credential policy `shared` (one org-wide grant every agent uses) | whole company | `ok` |
| **My Claude subscription** | AI connection, provider `anthropic`, method `subscription` | OAuth | personal, owned by the board user; company default for Anthropic | — | `connected` |
| **My OpenAI subscription** | AI connection, provider `openai`, method `subscription` | OAuth | personal, owned by the board user; company default for OpenAI | — | `connected` |

Tool access: two company-default tool profiles, **GitHub** (47 tools allowed) and **Linear for the organization** (81 tools allowed), apply to all four agents. No tool policies are configured, so no tool call needs approval. GitHub's `quarantineNewEntries: true` means tools GitHub adds later are held for review before agents can use them.

Connection order on 2026-12-21 (UTC): GitHub connected 06:56–07:00, project ClaimAtlas + repo workspace 07:00–07:01, Linear connected 07:05–07:06.

## GitHub

- **Repository:** [`mf523/mba-isba2438`](https://github.com/mf523/mba-isba2438), public. Default branch `main`. No branch protection: the owner decided on 2026-12-20 not to add it (`tpm/review-2026-12-20.md`, step 5).
- **Paperclip project workspace:** project **ClaimAtlas** has one primary workspace named `mf523/mba-isba2438`, `sourceType: git_repo`, `repoUrl: https://github.com/mf523/mba-isba2438`, with no `repoRef`/`defaultRef`, no setup or cleanup command, and no execution-workspace policy. Paperclip keeps a **managed checkout** at `<paperclip-home>/instances/default/projects/<companyId>/<projectId>/mba-isba2438`. All agents work in that one checkout (`PAPERCLIP_WORKSPACE_STRATEGY=project_primary`). It is shared, not one per run. See [lessons.md](lessons.md) L5.
- **How agents use git:** git operations go through a Paperclip launcher with managed auth (`PAPERCLIP_GITHUB_AUTH_MODE=managed`). `git push` to the repo works with no token setup in the agent.
- **How agents use the GitHub API:** through the GitHub MCP tools (read PRs, issues, files, branches). **Creating a PR through the MCP `create_pull_request` tool does not work for agents.** It opens a form that a person must submit (paperclipai/paperclip#21480). The `gh` on the runner path is a Paperclip wrapper that reports "requested GitHub command is not installed". See [lessons.md](lessons.md) L3.
- **CI:** `.github/workflows/ci.yml` runs on every pull request and on pushes to `main`. Two jobs: `claimatlas` (lint, typecheck, test, with a Postgres service) and `e2e`. PR #22 (LRR-2) also adds a Lite CI job on its branch.
- **Accounts:** the OAuth subject is the board user's GitHub account. Commits and PRs made by agents show up under that account (PR #22's author is the repo owner's login).

## Linear

| Item | Value |
|---|---|
| Workspace URL slug | `lrrm523` |
| Team | **LRRM523**, key `LRR` (issues are `LRR-n`), public, created 2026-12-21 07:06 UTC |
| Project | **ClaimAtlas**, https://linear.app/lrrm523/project/claimatlas-b53027793330, created by the PM agent on MYPA-1 (2026-12-21 ~07:30 UTC), initial status Backlog |
| Cycles | none used. The TPM prompt forbids assigning cycles unless a human committed the issue to one. |
| Priorities | none set. The TPM may set a priority only if a PM document states it. |

### Statuses (team LRRM523)

| Status | Type | Used by the workflow |
|---|---|---|
| Backlog | backlog | TPM creates every issue here. The SDE may pick from here (with `paperclip-ready`). |
| Todo | unstarted | The SDE may pick from here (with `paperclip-ready`). Nothing moves issues here automatically. |
| In Progress | started | The SDE moves an issue here when it claims it. |
| In Review | started | The SDE moves an issue here after the PR is verified to exist. |
| Done | completed | Only after the PR is merged and checks pass. No agent is told to do this; today it is a manual human step. |
| Canceled | canceled | Never set by agents. The TPM reports canceled issues for human review instead of recreating them. |
| Duplicate | duplicate | Never set by agents. |

There is **no "Blocked" status**. Both prompts say "move to Blocked if that status exists", so today blocked work stays where it is with a comment.

### Labels (team LRRM523)

| Label | Who applies it | Meaning in this workflow |
|---|---|---|
| `tpm-generated` | TPM routine | Issue was generated by the TPM reconciliation. Required on every TPM-created issue. |
| `agent/SDE` | TPM routine | Route to the SDE agent. The only `agent/*` label the TPM may add. |
| `paperclip-ready` | **Human only** | A person reviewed the issue and cleared it for the SDE. The SDE ignores issues without it. Agents must never add it. |
| `agent/PM` | — | Exists; not used by the current prompts. |
| `agent/TPM` | — | Exists. Was used on LRR-2 … LRR-6 at creation (routine revision 9–12); the current prompt no longer adds it. |
| `Feature`, `Bug`, `Improvement` | — | Linear defaults; not used by the workflow. |

Labels the older prompt versions asked for but that do **not** exist: `agent/frontend`, `agent/QA`, `agent/backend`. Agents are told not to create labels.

### Issues at snapshot

| Issue | Status | Labels |
|---|---|---|
| LRR-2 Open a local-only ClaimAtlas Lite shell and preserve browser data | In Review (PR #22) | `agent/SDE`, `paperclip-ready`, `tpm-generated` |
| LRR-3 Process a private PDF collection with honest progress | Backlog | `agent/SDE`, `paperclip-ready`, `tpm-generated` |
| LRR-4 Judge locally with consent and fall back without overclaiming | Backlog | `agent/SDE`, `paperclip-ready`, `tpm-generated` |
| LRR-5 Build and review a map from one collection paper | Backlog | `agent/SDE`, `paperclip-ready`, `tpm-generated` |
| LRR-6 Build a map from a reusable personal claim | Backlog | `agent/SDE`, `paperclip-ready`, `tpm-generated` |
| LRR-7 Manage, move, and erase local ClaimAtlas work | Backlog | `agent/SDE`, `tpm-generated` |
| LRR-8 Try a click-only local example collection | Backlog | `agent/SDE`, `tpm-generated` |
| LRR-9 Publish and verify the private-browser release | Backlog | `agent/SDE`, `tpm-generated` |

### Token lifetime

The Linear OAuth access token at snapshot expired 2026-12-22 07:01 UTC (24 h after connect). Whether Paperclip refreshes it automatically is **unverified**. If Linear calls start failing a day after connecting, check the connection's health in Paperclip first. See [lessons.md](lessons.md) L10.

## AI subscriptions

Both model providers use the **board user's personal subscriptions** (`aiConnection.mode: responsible_user`, `method: subscription`). No API keys are configured. All four agents' usage counts against those two subscriptions. No connection pools exist.
