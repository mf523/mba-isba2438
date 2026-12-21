# ClaimAtlas agent team — playbook

**Snapshot taken:** 2026-12-21 ~17:05 UTC (09:05 America/Los_Angeles), read from the live Paperclip instance, this repo, GitHub and Linear.
**Written by:** [Staff] Claude-Opus-5.5 for Paperclip task MYPA-15.
**Paperclip version at snapshot:** `paperclipai@2026.1214.0`.

This folder records how the ClaimAtlas agent team is set up and how its workflow runs, in enough detail to rebuild the same team in a fresh Paperclip company. It describes what *is* configured, not what should be. Suggested changes are in [lessons.md](lessons.md). Anything that couldn't be read is marked **unverified**.

| File | What it covers |
|---|---|
| [agents.md](agents.md) | The four agents: role, adapter/engine, model, effort, permissions, timeouts, skills, instructions |
| [routines.md](routines.md) | The two scheduled routines (TPM every 2 h, SDE hourly): schedule, policies, full prompts |
| [connections.md](connections.md) | GitHub, Linear and AI-subscription connections; Linear labels and statuses the workflow relies on |
| [practices.md](practices.md) | Working rules: source-of-truth order, branches and PRs, review gates, what needs a human |
| [reproduce.md](reproduce.md) | Step-by-step rebuild from zero, with CLI commands and the manual human steps called out |
| [lessons.md](lessons.md) | What went wrong or surprised us so far, with the fix or the open question |

## The team

| Agent (Paperclip name) | Plays | Adapter / model | How it is woken |
|---|---|---|---|
| **[PM]-Codex-Sol-5.6** | Product manager | Codex (`codex_local`), `gpt-5.6-sol` | On demand only (no routine) |
| **[TPM] Codex-Sol-5.6-high** | Technical program manager | Codex (`codex_local`), `gpt-5.6-sol`, reasoning effort high | Routine `[TPM] bi-hourly-routine`, every 2 h |
| **[SDM] Claude-Opus-5.5-high** | Software engineer (SDE); the "SDM" name is historical | Claude Code (`claude_local`), `claude-opus-5-5`, effort high | Routine `[SDE] hourly-routine`, every hour |
| **[Staff] Claude-Opus-5.5** | Chief of staff, the user's main contact | Claude Code (`claude_local`), `claude-opus-5-5`, effort high | On demand only (no routine) |

The human (the Paperclip board user and repo owner) is part of the loop at fixed points: they write or approve the PM documents, add the `paperclip-ready` label in Linear, and review and merge every pull request.

## End-to-end workflow

```mermaid
flowchart LR
    subgraph Human["Human (board user / repo owner)"]
        H1["Write / approve PM docs<br/>(pm/, PRD.md)"]
        H2["Review TPM-generated Linear issue<br/>add label paperclip-ready"]
        H3["Review + merge PR on GitHub"]
    end

    subgraph Paperclip
        TPMR(["Routine: [TPM] bi-hourly-routine<br/>cron 0 */2 * * * LA"])
        SDER(["Routine: [SDE] hourly-routine<br/>cron 0 * * * * LA"])
        TPM["[TPM] Codex-Sol-5.6-high"]
        SDE["[SDM] Claude-Opus-5.5-high<br/>(acts as SDE)"]
        Staff["[Staff] Claude-Opus-5.5<br/>(on demand)"]
        PM["[PM]-Codex-Sol-5.6<br/>(on demand)"]
    end

    subgraph Repo["GitHub mf523/mba-isba2438"]
        PMD["pm/*.md"]
        RM["tpm/*roadmap*.md"]
        BR["branch linear/ISSUE-slug"]
        PR["Pull request → main"]
    end

    subgraph Linear["Linear team LRRM523 · project ClaimAtlas"]
        LI["Issue in Backlog<br/>labels tpm-generated + agent/SDE"]
        LR["Issue + paperclip-ready"]
        LP["In Progress → In Review"]
        LD["Done"]
    end

    H1 --> PMD
    PM -. "ad-hoc PM tasks" .-> PMD
    TPMR --> TPM
    TPM -- "reads" --> PMD
    TPM -- "updates roadmap (local commit)" --> RM
    TPM -- "creates ≤5 issues/run" --> LI
    LI --> H2 --> LR
    SDER --> SDE
    SDE -- "picks 1 eligible issue" --> LR
    SDE -- "claims" --> LP
    SDE -- "implements + tests" --> BR --> PR
    SDE -- "links PR, moves to In Review" --> LP
    PR --> H3 --> LD
    Staff -. "coordinates, answers the user" .-> Paperclip
```

In words:

1. **PM documents.** Product scope lives in `pm/` (today the active spec is `pm/lite-prd.md`, ClaimAtlas Lite) plus `PRD.md`. These were written by the human with agent help; the PM agent has so far only run one ad-hoc task (MYPA-1, creating the Linear project).
2. **TPM reconciles, every 2 hours.** The TPM routine reads `pm/`, updates the roadmap under `tpm/` (currently `tpm/claimatlas-lite-roadmap.md`), checks the repo and Linear for existing work, and creates at most five missing Linear issues per run in **Backlog** with labels `tpm-generated` + `agent/SDE`. It never adds `paperclip-ready`. If nothing changed and nothing is pending, the run is a no-op.
3. **Human gate.** A person reviews each generated issue and adds `paperclip-ready` to the ones cleared for implementation.
4. **SDE implements, every hour.** The SDE routine finds issues that have `paperclip-ready` + an agent label, are in Backlog/Todo, unblocked and unclaimed, picks exactly one by priority, moves it to **In Progress** with a claim comment, implements it on `linear/<ISSUE-ID>-<slug>`, runs the checks, pushes, and opens a PR against `main`. It then links the PR in Linear and moves the issue to **In Review**. It never merges.
5. **Human review.** The human reviews and merges the PR. Moving the Linear issue to **Done** happens only after merge with green checks.
6. **Chief of staff.** [Staff] is the user's single point of contact for everything else: explaining status, writing documents like this one, and coordinating the other agents. It has no schedule.

Each routine firing creates a Paperclip task (MYPA-n) assigned to the routine's agent. That task holds the run's final report as a comment, which is the best place to see what a run actually did.

## Current state at snapshot time

- Linear project ClaimAtlas has LRR-2 … LRR-9 (eight ClaimAtlas Lite deliverables, all `tpm-generated` + `agent/SDE`). LRR-2 to LRR-6 also carry `paperclip-ready`.
- LRR-2 is **In Review** with [PR #22](https://github.com/mf523/mba-isba2438/pull/22) open and unmerged. Everything else is in Backlog.
- The SDE routine's 17:00 UTC run (MYPA-16) was in progress while this was written.
- The TPM's roadmap commits are local only and not on GitHub `main` yet. See [lessons.md](lessons.md) L6.

## Relationship to older process docs

This repo also has process docs from before Paperclip, when one human rotated through PM/PE/TPM "hats" with one coding agent: `tpm/team-mechanisms.md`, `prompts/*.md`, `docs/agents/*.md`. Where they disagree with this folder, **this folder describes the live Paperclip setup**. [practices.md § Stale documents](practices.md#stale-documents) lists the specific conflicts.
