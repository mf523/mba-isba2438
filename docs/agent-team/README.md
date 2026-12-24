# ClaimAtlas agent team: playbook

**Snapshot:** 2026-12-22 15:46 UTC, read from the running Paperclip, this repository, GitHub and Linear.
**Written by:** the chief of staff agent, for Paperclip task MYPA-15.

This folder describes how the agent team that builds ClaimAtlas is set up and how it works, so that the same team can be rebuilt in a new Paperclip company. It records what *is* configured. Suggested changes are in [lessons.md](lessons.md). Whatever could not be read is marked **unverified**.

| File | What it covers |
|---|---|
| [agents.md](agents.md) | The nine agents: job, model, effort, permissions, limits |
| [instructions/](instructions/) | Exact copies of the agents' instructions |
| [routines.md](routines.md) | The five scheduled routines: schedule, settings, full prompts |
| [connections.md](connections.md) | GitHub, Linear and model access; the Linear labels and statuses the workflow needs |
| [practices.md](practices.md) | Working rules: who decides, who writes where, review and merge rules |
| [reproduce.md](reproduce.md) | Rebuilding the team step by step, and checking this folder against Paperclip |
| [lessons.md](lessons.md) | What went wrong, what fixed it, and open decisions |

## The team

| Agent | Job | Starts working when |
|---|---|---|
| **[Staff]** Claude Opus 5.6 | Chief of staff. The only agent that brings issues to the user. | the user writes, or another agent hands something over |
| **[PM]** Codex Sol 5.6 | Checks issues against the spec and releases them for building. Decides feature questions. | daily at 6:45 am, or asked to decide |
| **[TPM]** Codex Sol 5.6 | Keeps the roadmap, creates Linear issues, writes the daily refresh | every 2 hours, and daily at 7:30 am |
| **[SDM]** Claude Opus 5.6 | Hands out building, reviewing and testing. Decides technical questions. | every hour, or asked to decide |
| **[SDE]** Claude Opus 5.6, **[SDE]** Codex Sol 6.2 | Build, and review and merge each other's work | the SDM assigns a task |
| **[SDE]** GLM 5.3, **[SDE]** Minimax M3.1 | Build only. No task so far. | the SDM assigns a task |
| **[QA]** DeepSeek v4.1 | Tests finished stories on `main` | every 2 hours, at half past |

Times are Pacific.

## From spec to tested feature

```mermaid
flowchart TD
    Spec["Spec: pm/lite-prd.md<br/>(the user writes it)"]
    TPM["TPM, every 2 h<br/>roadmap, then Linear issues"]
    PM{"PM, daily<br/>does the issue match the spec?"}
    SDM["SDM, hourly<br/>picks a builder and a reviewer"]
    Build["SDE builds<br/>and opens a pull request"]
    Review{"Another SDE reviews"}
    Merge["The reviewer merges to main<br/>Linear issue: Done"]
    QA{"QA, every 2 h<br/>tests on main"}
    Done["Story tested"]
    Staff["Chief of staff"]
    User(["User"])

    Spec --> TPM -->|"issue in Backlog"| PM
    PM -->|"yes: paperclip-ready"| SDM
    PM -->|"no, or unsure"| Staff
    SDM --> Build --> Review
    Review -->|"changes requested"| Build
    Review -->|"approved, checks pass"| Merge
    Merge -->|"SDM creates a QA issue"| QA
    QA -->|"pass"| Done
    QA -->|"fail: bug issue"| PM
    QA -->|"needs a person"| Staff
    Staff <-->|"one contact"| User
```

1. **The user owns the spec.** No agent may change it.
2. **The TPM** turns the spec into a roadmap and at most five Linear issues per run.
3. **The PM** compares each issue with the spec. A match gets the label `paperclip-ready` and can be built without asking the user. Anything else waits for the user.
4. **The SDM** gives the top ready issue to a builder and names a different SDE as reviewer.
5. **The builder** works on its own branch, runs the checks and opens a pull request.
6. **The reviewer** checks every acceptance criterion, then merges or sends it back.
7. **QA** tests the merged story. A defect becomes a new issue, which goes back to step 3.

## When something needs a decision

```mermaid
flowchart LR
    Agent["Any agent"]
    Agent -->|"what should it do?"| PM["PM"]
    Agent -->|"how do we build it?"| SDM["SDM"]
    PM <-->|"passed on at most once"| SDM
    PM -->|"can't decide"| Staff["Chief of staff"]
    SDM -->|"can't decide"| Staff
    Agent -->|"access, or a check only a person can do"| Staff
    Staff -->|"with a recommendation"| User(["User"])
```

The rules are in [practices.md](practices.md#who-decides).

## Where the work stood at the snapshot

- **Done and tested:** LRR-2 (the app shell).
- **Done, one check left:** LRR-4 (judging papers in the browser). It needs a real computer, so it is with the user (MYPA-63).
- **In review:** LRR-3 (loading your own PDFs), [pull request #24](https://github.com/mf523/mba-isba2438/pull/24). It has three technical defects and waits for the user to press "Request changes" on MYPA-25.
- **Ready, waiting for LRR-3:** LRR-5 to LRR-9.
- **Preview:** [mf523.github.io/mba-isba2438](https://mf523.github.io/mba-isba2438/), rebuilt daily.

For the current state, read the newest file in [`tpm/runs/`](../../tpm/runs/).

## Older process documents

This repository also has process documents from before Paperclip: `tpm/team-mechanisms.md`, `prompts/` and `docs/agents/`. Where they disagree with this folder, this folder is right. [practices.md](practices.md#stale-documents) lists the conflicts.
