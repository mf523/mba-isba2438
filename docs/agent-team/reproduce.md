# Reproduce the team from zero

**Matches the setup as of:** 2026-12-21 ~17:05 UTC (see [agents.md](agents.md), [routines.md](routines.md), [connections.md](connections.md)).

Follow the steps top to bottom. Steps marked **👤 HUMAN** need a person in a browser (OAuth sign-ins, Linear admin, reviews). Everything else is a shell command. Commands assume a Linux host with `bash`, `jq`, `git` and Node.js/npm, and that you run them from a clone of this repo (they read `docs/agent-team/routines.md`).

Values that differ in your environment are shell variables (`$CO`, `$PROJ`, …). Each step sets the ones the next steps use.

> **Rebuilding inside a fresh company that points at the same repo and Linear team?** Pause or disable the original company's routines first. Otherwise two TPMs and two SDEs work the same Linear issues.

---

## 0. Host prerequisites

| Need | Version used here | Why |
|---|---|---|
| Paperclip CLI/server | `paperclipai@2026.1214.0` | Runs the board, agents, and routines |
| Claude Code | `2.1.353` (**≥ 2.1.280 required** for `claude-opus-5-5`) | Engine for the SDE and Staff agents. The ACP engine's bundled 2.1.257 is too old ([lessons.md](lessons.md) L1) |
| Codex CLI | `codex-cli 0.156.1` | Engine for the PM and TPM agents |
| GitHub CLI `gh` (optional) | v2.108.0 was used | Agents open PRs with `gh` ([lessons.md](lessons.md) L3). Without it the SDE downloads it per run. |

```bash
# Claude Code: install or upgrade with Anthropic's installer, then confirm the version and path.
claude --version            # must print 2.1.280 or later
CLAUDE_BIN="$(command -v claude)"; echo "$CLAUDE_BIN"   # e.g. /home/ubuntu/.local/bin/claude

# Codex CLI (version used: 0.156.1)
npx -y @openai/codex@0.156.1 --version
```

> The exact Claude Code and Codex install commands depend on your OS. Use each vendor's current instructions. What matters is the version check above and the absolute path in `$CLAUDE_BIN`.

## 1. Start Paperclip and create the company

**👤 HUMAN:** the first run starts an interactive onboarding wizard. It creates the board user (you), the first company, and its first agent.

```bash
npx -y paperclipai@2026.1214.0 run
```

In the wizard:
- Company name: **`my-paperclip`**. Paperclip derived the issue prefix `MYPA` from it.
- Leave the monthly budget at 0 (none) and "require board approval for new agents" **off** (matches the original).
- In the original, onboarding also created the chief-of-staff agent at the same moment as the company. If your wizard doesn't create one, step 5 creates it.

Then, in another terminal, connect the CLI as the board operator (**👤 HUMAN** approves in the browser) and record the company ID:

```bash
P="npx -y paperclipai@2026.1214.0"
$P connect --persona board
CO="$($P company list --json | jq -r '.[] | select(.name=="my-paperclip") | .id')"; echo "CO=$CO"
```

## 2. Connect the AI subscriptions

**👤 HUMAN**, in the Paperclip web UI under AI connections:
1. Connect **Claude** with your Claude subscription (OAuth). Name it "My Claude subscription" and make it the default for Anthropic.
2. Connect **OpenAI** with your ChatGPT/OpenAI subscription (OAuth). Name it "My OpenAI subscription" and make it the default for OpenAI.

Verify:

```bash
$P company get "$CO" --json >/dev/null && echo ok
# In the UI, both connections should show "connected".
```

## 3. Connect GitHub and Linear (tool connections)

**👤 HUMAN**, in the Paperclip web UI under Tools → Apps gallery:
1. **GitHub**: choose the managed connection (Paperclip cloud connector, profile `github.code`). Sign in with the GitHub account that owns or can push to the repo. Install it for the **whole company**.
2. **Linear**: name it **"Linear for the organization"** and choose shared (organization) credentials. Approve the OAuth consent with scopes `read write` for the Linear workspace that holds team LRRM523. Install it for the **whole company**.
3. Make sure both apps' tool profiles are the **company default** and apply to all agents. Don't add any tool policies (the original has none).

Verify: in the Tools page, both connections should show status **active** and health **ok** ("Remote MCP server responded to tools/call"). Under tool profiles, "GitHub" and "Linear for the organization" should be marked company default.

## 4. Create the project and its repo workspace

```bash
PROJ="$($P project create -C "$CO" --name ClaimAtlas --status planned --color '#6366f1' --json | jq -r .id)"; echo "PROJ=$PROJ"

$P project-workspace create "$PROJ" --payload-json '{
  "name": "mf523/mba-isba2438",
  "sourceType": "git_repo",
  "repoUrl": "https://github.com/mf523/mba-isba2438",
  "isPrimary": true
}'
```

No `repoRef`, setup/cleanup command, or execution-workspace policy is set in the original. Paperclip makes a managed checkout and every agent works in it (see [lessons.md](lessons.md) L5 before copying this choice).

## 5. Create the four agents

> **Every Claude agent needs `CLAUDE_CODE_EXECUTABLE`.** On the original host the setting is `CLAUDE_CODE_EXECUTABLE=/home/ubuntu/.local/bin/claude`. Steps 5a and 5b set it from `$CLAUDE_BIN` (step 0). Give the same `env` entry to any Claude agent you add later, before its first run. It is a path, not a credential. Without it the agent's runs fail ([lessons.md](lessons.md) L1). Codex agents don't need it.

Shared runtime config (heartbeat off, wake on demand, the board user's subscription):

```bash
rt() { jq -n --arg prov "$1" '{
  heartbeat: {enabled:false, cooldownSec:10, intervalSec:300, wakeOnDemand:true,
              maxConcurrentRuns:20, skipTimerWhenNoActionableWork:true},
  aiConnection: {mode:"responsible_user", method:"subscription", provider:$prov}}'; }
DEFAULT_MD='You are an agent in a Paperclip company.'
```

### 5a. [Staff] Claude-Opus-5.5 (skip if onboarding already created a chief of staff; then edit it to match with `$P agent update`)

```bash
STAFF_MD="$(cat <<'EOF'
You are Chief of staff, chief of staff for my-paperclip. You are the user's main point of contact for carrying out requests and coordinating the company's work.

Speak to the user in plain language: say what happened, what it means for them, and what comes next. Never narrate internal mechanics (receipts, execution policies, runs, API calls) or show raw IDs; name tasks by their identifier, like PIX-3.

When the user talks about what they are responsible for, or asks you to map or check work against their responsibilities, read their areas and responsibilities first (list_responsibilities, when you have it) instead of asking them to list or locate them.
EOF
)"
STAFF="$($P agent create -C "$CO" --json --payload-json "$(jq -n \
  --arg md "$STAFF_MD" --arg bin "$CLAUDE_BIN" --argjson rt "$(rt anthropic)" '{
  name: "[Staff] Claude-Opus-5.5", role: "general", adapterType: "claude_local",
  adapterConfig: {model:"claude-opus-5-5", effort:"high", graceSec:15, timeoutSec:0, maxTurnsPerRun:1000,
    dangerouslySkipPermissions:true, env:{CLAUDE_CODE_EXECUTABLE:{type:"plain", value:$bin}}},
  runtimeConfig: $rt,
  permissions: {canCreateAgents:true, canCreateSkills:true},
  desiredSkills: ["paperclipai/paperclip/paperclip","paperclipai/paperclip/complain","paperclipai/paperclip/suggestion-box",
    "paperclipai/paperclip/paperclip-board","paperclipai/paperclip/paperclip-converting-plans-to-tasks",
    "paperclipai/paperclip/paperclip-create-agent","paperclipai/paperclip/para-memory-files","paperclipai/paperclip/first-task"],
  instructionsBundle: {entryFile:"AGENTS.md", files:{"AGENTS.md":$md}}}')" | jq -r .id)"; echo "STAFF=$STAFF"
```

In the original, only this agent has `defaultEnvironmentId` set, to the company's `Local` environment. **👤 HUMAN (optional):** set it in the agent's settings in the UI. The others inherit the same `Local` default from the project, so behavior is the same.

### 5b. [SDM] Claude-Opus-5.5-high (the SDE)

```bash
SDE_MD="$(cat <<'EOF'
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
EOF
)"
SDE="$($P agent create -C "$CO" --json --payload-json "$(jq -n \
  --arg md "$SDE_MD" --arg bin "$CLAUDE_BIN" --argjson rt "$(rt anthropic)" '{
  name: "[SDM] Claude-Opus-5.5-high", role: "general", adapterType: "claude_local",
  adapterConfig: {model:"claude-opus-5-5", effort:"high", graceSec:15, timeoutSec:0, maxTurnsPerRun:1000,
    dangerouslySkipPermissions:true, env:{CLAUDE_CODE_EXECUTABLE:{type:"plain", value:$bin}}},
  runtimeConfig: $rt,
  permissions: {canCreateAgents:true, canCreateSkills:true},
  desiredSkills: ["paperclipai/paperclip/paperclip","paperclipai/paperclip/complain","paperclipai/paperclip/suggestion-box"],
  instructionsBundle: {entryFile:"AGENTS.md", files:{"AGENTS.md":$md}}}')" | jq -r .id)"; echo "SDE=$SDE"
```

### 5c. [PM]-Codex-Sol-5.6

```bash
PM="$($P agent create -C "$CO" --json --payload-json "$(jq -n \
  --arg md "$DEFAULT_MD" --argjson rt "$(rt openai)" '{
  name: "[PM]-Codex-Sol-5.6", role: "general", adapterType: "codex_local",
  adapterConfig: {model:"gpt-5.6-sol", search:false, fastMode:false, graceSec:15, timeoutSec:0,
    dangerouslyBypassApprovalsAndSandbox:true},
  runtimeConfig: $rt,
  permissions: {canCreateAgents:true, canCreateSkills:true},
  desiredSkills: ["paperclipai/paperclip/paperclip","paperclipai/paperclip/complain","paperclipai/paperclip/suggestion-box"],
  instructionsBundle: {entryFile:"AGENTS.md", files:{"AGENTS.md":$md}}}')" | jq -r .id)"; echo "PM=$PM"
```

### 5d. [TPM] Codex-Sol-5.6-high

```bash
TPM="$($P agent create -C "$CO" --json --payload-json "$(jq -n \
  --arg md "$DEFAULT_MD" --argjson rt "$(rt openai)" '{
  name: "[TPM] Codex-Sol-5.6-high", role: "general", adapterType: "codex_local",
  adapterConfig: {model:"gpt-5.6-sol", modelReasoningEffort:"high", search:false, fastMode:false,
    graceSec:15, timeoutSec:0, dangerouslyBypassApprovalsAndSandbox:true},
  runtimeConfig: $rt,
  permissions: {canCreateAgents:true, canCreateSkills:true},
  desiredSkills: ["paperclipai/paperclip/paperclip","paperclipai/paperclip/complain","paperclipai/paperclip/suggestion-box"],
  instructionsBundle: {entryFile:"AGENTS.md", files:{"AGENTS.md":$md}}}')" | jq -r .id)"; echo "TPM=$TPM"
```

Check all four against [agents.md](agents.md):

```bash
for a in "$STAFF" "$SDE" "$PM" "$TPM"; do $P agent configuration "$a" --json | jq -c '{name, adapterType, model:.adapterConfig.model, effort:(.adapterConfig.effort // .adapterConfig.modelReasoningEffort)}'; done
```

If `agent create` rejects a field (the API schema can change between Paperclip versions), compare with `$P openapi | jq '.paths["/api/companies/{companyId}/agents"].post'` and set the remaining fields in the agent's settings page.

## 6. Prepare Linear

**👤 HUMAN (Linear admin)**, in Linear:
1. Use or create the team **LRRM523** (key `LRR`).
2. Make sure the team has these statuses: **Backlog, Todo, In Progress, In Review, Done, Canceled, Duplicate**. Add **In Review** if your team lacks it. Don't add "Blocked" unless you also want to change the prompts' behavior ([lessons.md](lessons.md) L12).
3. Create these team labels **before** turning on any routine ([lessons.md](lessons.md) L8): **`tpm-generated`**, **`agent/SDE`**, **`paperclip-ready`**. The original team also has `agent/PM` and `agent/TPM` (unused now) plus Linear's default `Feature`, `Bug`, `Improvement`.

Then let the PM agent create the Linear project, as in the original (MYPA-1):

```bash
$P issue create -C "$CO" --standalone --project-id "$PROJ" --assignee-agent-id "$PM" \
  --title "Create ClaimAtlas project in Linear" \
  --description "use linear connector, create project 'ClaimAtlas'."
```

Wait for the task to finish (it wakes the PM on assignment), then confirm in Linear that project **ClaimAtlas** exists under team LRRM523 with status Backlog.

## 7. Create the two routines

The prompts are copied byte-for-byte from [routines.md](routines.md):

```bash
R=docs/agent-team/routines.md
awk '/^````markdown$/{n++; f=1; next} /^````$/{f=0} f && n==1' "$R" > /tmp/tpm-prompt.md
awk '/^````markdown$/{n++; f=1; next} /^````$/{f=0} f && n==2' "$R" > /tmp/sde-prompt.md
head -1 /tmp/tpm-prompt.md   # "You are the Technical Program Manager for \[ClaimAtlas]."
head -1 /tmp/sde-prompt.md   # "You are a Software Development Engineer responsible for implementing eligible"

mkroutine() {  # $1 title, $2 prompt file, $3 assignee, $4 cron
  local id
  id="$($P routine create -C "$CO" --json --payload-json "$(jq -n \
    --arg t "$1" --rawfile d "$2" --arg a "$3" --arg p "$PROJ" '{
      title:$t, description:($d|rtrimstr("\n")), assigneeAgentId:$a, projectId:$p,
      priority:"medium", status:"active",
      concurrencyPolicy:"coalesce_if_active", catchUpPolicy:"skip_missed",
      activityGatePolicy:"always", activityGateScope:"company"}')" | jq -r .id)"
  $P routine trigger:create "$id" --payload-json "$(jq -n --arg c "$4" \
    '{kind:"schedule", cronExpression:$c, timezone:"America/Los_Angeles", enabled:true}')"
  echo "$1 -> $id"
}
mkroutine "[TPM] bi-hourly-routine" /tmp/tpm-prompt.md "$TPM" "0 */2 * * *"
mkroutine "[SDE] hourly-routine"    /tmp/sde-prompt.md "$SDE" "0 * * * *"
```

Check:

```bash
$P routine list -C "$CO" --json | jq -r '.[] | "\(.title)\t\(.triggers[0].cronExpression)\t\(.triggers[0].timezone)\t\(.status)"'
```

## 8. First runs and the human gates

1. Optional: run the TPM once instead of waiting for the even hour (Pacific time): `$P routine run <tpm-routine-id>`. Its task gets a final-report comment. Expect up to 5 new Linear issues in Backlog labelled `tpm-generated` + `agent/SDE`. The original repo's roadmap had already been reconciled, so on this repo the TPM may report them as already Tracked instead.
2. **👤 HUMAN:** in Linear, review each generated issue and add **`paperclip-ready`** to the ones you want built. Until you do, every SDE run reports "No eligible SDE work". That is expected.
3. The SDE routine picks one ready issue per hour. Expect a branch `linear/<ISSUE-ID>-<slug>`, a PR against `main`, and the Linear issue in **In Review**.
4. **👤 HUMAN:** review and merge the PR on GitHub, then move the Linear issue to **Done**.
5. If a run looks stuck, comment on its MYPA task. That wakes the assigned agent, and the agent replies there.

## 9. Keep the server running

Routines fire only while the Paperclip server is up. Missed hours are skipped, not replayed (`skip_missed`). For an always-on setup, install Paperclip as a background service (`$P service --help`), so the schedule survives logouts and reboots ([lessons.md](lessons.md) L13).

## Not reproduced by these steps (on purpose)

- The original company's task history (MYPA-1 … MYPA-16) and the experiments that shaped the prompts. See [lessons.md](lessons.md).
- Per-agent "Native …" tool profiles. Paperclip created these automatically for each agent.
- Secret values of any kind. Every credential in this setup comes from an OAuth step marked 👤 HUMAN.
