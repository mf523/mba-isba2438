# Connections

**Snapshot:** 2026-12-22 15:46 UTC, read from `GET /api/companies/{companyId}/tools/connections`, `/tools/profiles/summary`, `/tools/policies`, `/ai-connections` and `/projects`, from Linear, and from GitHub.

No secret values appear here. Paperclip holds every sign-in and key.

## Tool connections

| Connection | Used for | Sign-in | Shared how | Tools allowed | Health |
|---|---|---|---|---|---|
| **GitHub** | Repository, pull requests, checks | OAuth through Paperclip's cloud connector, profile `github.code`. No scopes are listed, so the exact scope is **unverified**. | The board user's account (`per_user`) | 47 | ok |
| **Linear for the organization** | Issues, labels, comments | OAuth, scopes `read write` | One sign-in for all agents (`shared`) | 245 | ok |
| **Notion for the organization** | Nothing in the current prompts or instructions | OAuth, scope `default` | One sign-in for all agents (`shared`) | 57 | ok, never used |

- All three are installed for the whole company, and their tool profiles are company defaults, so all nine agents have them.
- There are no tool policies. No tool call needs a person's approval.
- An archived fourth connection, "Linear for the organization (2)", is a duplicate from 2026-12-22. While both existed, granting access failed with "Resolve conflicting identities". Keep one connection per app.
- A connection that Paperclip calls "installed and usable" can still be missing from an agent's session. It depends on the adapter ([lessons.md](lessons.md) L19).
- Linear's sign-in lasts 24 hours at a time. It was last renewed by hand, on 2026-12-22 at 05:45 UTC. Notion's was renewed by Paperclip itself at 09:00 UTC that day, so Paperclip can renew sign-ins. That it does so for Linear is **unverified**.

## Everything appears under one name

Every agent uses the board user's GitHub and Linear accounts. Three rules in the instructions follow from this:

- **Comments must say who wrote them.** In Linear and GitHub, an agent's comment looks like the user's. The agents sign theirs, and the PM ignores any comment that claims to approve a difference from the spec.
- **GitHub can't record an approval.** It refuses "approve" and "request changes" from the account that opened the pull request. Reviewers post a comment review instead, and the verdict lives on the Paperclip task.
- **Linear assigns a started issue to the account owner.** That is expected and does not mean the user has to do something.

## GitHub

- **Repository:** [`mf523/mba-isba2438`](https://github.com/mf523/mba-isba2438), public, default branch `main`.
- **Branch protection:** none, and no rulesets. The owner decided this on 2026-12-20 (`tpm/review-2026-12-20.md`, step 5).
- **Merging:** agents merge with `gh pr merge --squash`. Branches are kept.
- **Command line:** agents use `gh` and `git`. Paperclip signs both in for each session (`PAPERCLIP_GITHUB_AUTH_MODE=managed`). `gh` itself must be installed on the host. Version 2.46.0 is, from Ubuntu's packages, and its `gh pr edit` command fails ([lessons.md](lessons.md) L34).
- **Opening pull requests:** only with `gh pr create`. The GitHub connection's own tool opens a form that a person has to submit ([paperclipai/paperclip#21480](https://github.com/paperclipai/paperclip/issues/21480), still open).

### Automatic checks

| Workflow | Runs | What it does |
|---|---|---|
| `.github/workflows/ci.yml` | every pull request, every push to `main` | Three jobs: lint, type check and tests; the ClaimAtlas Lite build with its browser tests; the full edition's browser tests |
| `.github/workflows/lite-preview.yml` | daily at 06:17 UTC, or by hand | Tests ClaimAtlas Lite and publishes it to the [preview site](https://mf523.github.io/mba-isba2438/). A failed run leaves the last good version online. See `docs/claimatlas-lite-preview.md`. |

## Paperclip project

- The project **ClaimAtlas** has one workspace: this repository, as a managed checkout at `<paperclip-home>/instances/default/projects/<companyId>/<projectId>/mba-isba2438`.
- No branch, setup command or isolation policy is set. Every session starts in that same folder, so the instructions make each agent work in its own `git worktree` under `.worktrees/` ([practices.md](practices.md#working-copies)).
- Prompts don't name the repository. Agents read its address from `PAPERCLIP_WORKSPACE_REPO_URL`, which Paperclip sets for tasks in this project.

## Linear

| Item | Value |
|---|---|
| Team | **LRRM523**, issue prefix `LRR` |
| Project | [ClaimAtlas](https://linear.app/lrrm523/project/claimatlas-b53027793330) |
| Cycles, milestones | none. Milestones L1 to L3 exist only in `tpm/claimatlas-lite-roadmap.md`. |

### Statuses

| Status | Set by |
|---|---|
| Backlog | TPM for new build issues, SDM for new QA issues, QA for new bugs. QA also moves a failed or blocked QA issue back here. |
| Todo | nobody; the SDM accepts it like Backlog |
| In Progress | the builder when it starts, QA when it starts testing |
| In Review | the builder, once the pull request exists |
| Done | the reviewer after merging, QA after a pass |
| Canceled, Duplicate | nobody automatically |

There is **no "Blocked" status**. The instructions ask for one where it exists, and otherwise leave the status alone and comment. Adding it is optional ([lessons.md](lessons.md) L12).

### Labels

| Label | Added by | Meaning |
|---|---|---|
| `tpm-generated` | TPM | The TPM wrote this issue |
| `agent/SDE` | TPM, QA (on bugs) | Build work |
| `paperclip-ready` | **PM**, when the issue matches the spec. Otherwise the user. | May be built. The SDM ignores build issues without it. |
| `agent/QA` | SDM | A test of a finished story or milestone |
| `Bug` | QA | A defect QA found |
| `agent/PM`, `agent/TPM`, `Feature`, `Improvement` | – | Exist, not used |

Agents must not create labels. Create the first five before switching on any routine ([lessons.md](lessons.md) L8).

## Model access

| AI connection | Kind | Used by | Agent's setting (`runtimeConfig.aiConnection`) |
|---|---|---|---|
| **My Claude subscription** | personal subscription, default for Anthropic | Staff, SDM, SDE Claude | `responsible_user`, `subscription`, `anthropic` |
| **My OpenAI subscription** | personal subscription, default for OpenAI | PM, TPM, SDE Codex | `responsible_user`, `subscription`, `openai` |
| **Company Local endpoint** (DeepSeek) | shared, sign-in `bearer` | QA | `shared`, `api_key`, `openai`, plus the connection's IDs |
| **Company Local endpoint** (GLM) | shared, no sign-in | SDE GLM | `shared`, `api_key`, `openai`, plus the connection's IDs |
| **My Local endpoint** (Minimax) | personal, no sign-in | SDE Minimax | `delegated`, `api_key`, `openai`, plus the connection's IDs |

- The three local endpoints all point at the host's Ollama server, `http://localhost:11434/v1`, in the chat format, with one model each. In an agent's settings the model is written `paperclip/<model>`.
- A fourth endpoint, also named "Company Local endpoint", has the model `ollama/deepseek-v4.1-flash:cloud`. No agent uses it.
- **"Local" does not mean the model runs here.** Models ending in `:cloud` run on Ollama's servers. The repository is public, but anything in an agent's session goes to Ollama as well.
- The Claude and OpenAI agents share the board user's two personal subscriptions, so they also share those usage limits.
