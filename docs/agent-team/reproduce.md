# Reproduce the team from zero

**Matches the setup of:** 2026-12-22 15:46 UTC ([agents.md](agents.md), [routines.md](routines.md), [connections.md](connections.md)).

Follow the steps from top to bottom in one `bash` terminal, from the root of a clone of this repository. Steps marked **👤 HUMAN** need a person in a browser. Later steps use the shell variables that earlier ones set.

**How far this was tested:** every command and option was checked against the version that runs here, and every JSON payload against Paperclip's own validation. The read-only commands were run. The commands that create things were **not** run from start to finish, because that would have made a second company.

> **Using the same repository and Linear team as the original?** Pause the original's five routines first. Otherwise two teams work on the same issues.

---

## 0. Prepare the host

A Linux machine that stays on. The original has 8 GB of memory and runs short when several agents build at once; more is better.

| Need | Version here | Notes |
|---|---|---|
| Node.js | 24.24.0 | Paperclip needs 24.11 or later |
| pnpm | 9.15.4 | through `corepack` |
| git, jq, Python 3, tmux | any recent | |
| GitHub CLI `gh` | 2.46.0 | install a **current** version from GitHub's own packages; `gh pr edit` fails in 2.46.0 ([lessons.md](lessons.md) L34) |
| Claude Code | 2.1.353 | install **2.1.354 or later**, Paperclip's minimum for `claude-opus-5-6` |
| Codex | 0.179.0 | |
| OpenCode | 2.6.6 | version 2 needs the Paperclip build in step 1 |
| Ollama | 0.40.25 | with an Ollama account, for the `:cloud` models |

Install each with its vendor's current instructions, then check:

```bash
node --version; corepack enable; jq --version; gh --version | head -1
claude --version; codex --version; opencode --version; ollama --version
CLAUDE_BIN="$(command -v claude)"; echo "$CLAUDE_BIN"      # /home/ubuntu/.local/bin/claude here
```

**👤 HUMAN:** sign Ollama in with `ollama signin`. Then add the three models and check that each one answers:

```bash
for m in deepseek-v4.1-flash:cloud glm-5.3-flash:cloud minimax-m3.1-flash:cloud; do
  ollama pull "$m" && ollama run "$m" "Reply with OK"
done
```

## 1. Build and start Paperclip

The team needs two fixes that are not in a Paperclip release yet: OpenCode 2 support ([#26648](https://github.com/paperclipai/paperclip/pull/26648)) and connected apps for OpenCode ([#26705](https://github.com/paperclipai/paperclip/pull/26705)). If your release has both, use it and skip the checkout.

```bash
PC="$HOME/paperclip"
git clone https://github.com/paperclipai/paperclip.git "$PC"
( cd "$PC"
  git fetch origin 6059b389f24ccd753ce399f529a061a05a934068 6e176a2b1d74987dc6626d1a1c20ed8609515491
  git checkout -b claimatlas-team 6059b389f24ccd753ce399f529a061a05a934068
  git cherry-pick 6e176a2b1d74987dc6626d1a1c20ed8609515491
  git rev-parse 'HEAD^{tree}'      # ff4f5a5be074e27f4151365df82d3c3b51f5a1ce = exactly what runs here
  pnpm install && pnpm build )
```

The original's own build commands were not recorded, so `pnpm build` is an assumption (**unverified**). The host has no Rust compiler, and none of the nine agents needs Paperclip's native runner.

Start it in `tmux`, so that it keeps running after you log out:

```bash
tmux new -d -s paperclip -c "$PC" 'pnpm paperclipai run'
tmux attach -t paperclip            # leave with Ctrl-b, then d
```

**👤 HUMAN:** the first start opens a setup wizard.

- Company name: **`my-paperclip`**. The task prefix `MYPA` comes from it.
- No monthly budget, and no approval for new agents.
- If the wizard creates a first agent, that is your chief of staff. Step 5 uses it.

Then define two helpers and find the company:

```bash
API=http://localhost:3100
pc() { ( cd "$PC" && pnpm -s paperclipai "$@" ); }
pc health
CO="$(pc company list --json | jq -r '.[] | select(.name=="my-paperclip") | .id')"; echo "CO=$CO"
```

A local Paperclip accepts these commands from your own terminal without a sign-in. If yours asks for one, run `pc connect --persona user`.

## 2. Connect the models

**👤 HUMAN**, under AI connections in Paperclip:

1. **Claude:** sign in with your subscription. Name it "My Claude subscription" and make it the default.
2. **OpenAI:** sign in with your subscription. Name it "My OpenAI subscription" and make it the default.
3. **Three local endpoints.** Choose "Local endpoint", address `http://localhost:11434/v1`, the chat format, no sign-in, shared with the company. Give each one model: `deepseek-v4.1-flash:cloud`, `glm-5.3-flash:cloud` and `minimax-m3.1-flash:cloud`.

The original's DeepSeek endpoint has a key and its Minimax endpoint is personal. Neither makes a difference to the agents.

Check that all five are there:

```bash
curl -s "$API/api/companies/$CO/ai-connections" |
  jq -r '.connections[] | [.name, .provider, .method, .status, (.routing.models[0].id // "")] | @tsv'
```

## 3. Connect GitHub and Linear

**👤 HUMAN**, under Tools → Apps in Paperclip:

1. **GitHub:** the managed connection. Sign in with the account that owns the repository. Install it for the whole company.
2. **Linear:** name it "Linear for the organization", choose the shared sign-in, and approve `read write`. Install it for the whole company and allow all of its tools.
3. Leave both tool profiles as the company default, and add no tool policy.

Make **one** connection for each app. A second Linear connection blocks granting access. Notion is connected in the original, but nothing uses it.

## 4. Create the project

```bash
PROJ="$(pc project create -C "$CO" --name ClaimAtlas --status planned --color '#6366f1' --json | jq -r .id)"
echo "PROJ=$PROJ"
pc project-workspace create "$PROJ" --payload-json '{
  "name": "mf523/mba-isba2438",
  "sourceType": "git_repo",
  "repoUrl": "https://github.com/mf523/mba-isba2438",
  "isPrimary": true
}'
```

For your own copy of the project, use your repository's address. The prompts read it from the project, but they do name Linear team `LRRM523`, project `ClaimAtlas` and the files under `pm/` and `tpm/`. Change those in the prompts if yours differ.

## 5. Create the nine agents

Keep the names as they are. The agents find each other by the `[PM]`, `[SDM]` and `[Staff]` at the start ([agents.md](agents.md#three-things-the-workflow-reads-from-this-setup)).

```bash
DOCS="$PWD/docs/agent-team"
HB='{"enabled":false,"cooldownSec":10,"intervalSec":300,"wakeOnDemand":true,"maxConcurrentRuns":20,"skipTimerWhenNoActionableWork":true}'

# Runtime settings: a subscription, or the local endpoint that has the given model
sub()   { jq -n --argjson hb "$HB" --arg p "$1" \
            '{heartbeat:$hb, aiConnection:{mode:"responsible_user",method:"subscription",provider:$p}}'; }
local_ai() { curl -s "$API/api/companies/$CO/ai-connections" | jq --argjson hb "$HB" --arg m "$1" \
            '[.connections[] | select(.routing.models[0].id==$m)][0]
             | {heartbeat:$hb, aiConnection:{mode:"shared",method:"api_key",provider:"openai",
                connectionId:.id, grantId:.grantId}}'; }

# Adapter settings
claude()   { jq -n --arg e "$1" --arg bin "$CLAUDE_BIN" '{model:"claude-opus-5-6", effort:$e, graceSec:15,
               timeoutSec:0, maxTurnsPerRun:1000, dangerouslySkipPermissions:true,
               env:{CLAUDE_CODE_EXECUTABLE:{type:"plain", value:$bin}}}'; }
codex()    { jq -n --arg m "$1" --arg e "$2" '{model:$m, search:false, fastMode:false, graceSec:15, timeoutSec:0,
               dangerouslyBypassApprovalsAndSandbox:true}
               + (if $e=="" then {} else {modelReasoningEffort:$e} end)'; }
opencode_() { jq -n --arg m "$1" '{model:("paperclip/"+$m), variant:"high"}'; }

# agent_json NAME ADAPTER ADAPTER_SETTINGS RUNTIME_SETTINGS INSTRUCTIONS_FILE [MANAGER_ID] [EXTRA_SKILLS_JSON]
agent_json() { jq -n --arg n "$1" --arg a "$2" --argjson ac "$3" --argjson rt "$4" \
    --rawfile md "$DOCS/instructions/$5" --arg mgr "${6:-}" --argjson extra "${7:-[]}" '{
    name:$n, role:"general", adapterType:$a, adapterConfig:$ac, runtimeConfig:$rt,
    reportsTo:(if $mgr=="" then null else $mgr end),
    permissions:{canCreateAgents:true, canCreateSkills:true},
    desiredSkills:((["paperclip","complain","suggestion-box"]+$extra) | map("paperclipai/paperclip/"+.)),
    instructionsBundle:{entryFile:"AGENTS.md", files:{"AGENTS.md":$md}}}'; }
hire() { pc agent create -C "$CO" --json --payload-json "$(agent_json "$@")" | jq -r .id; }
```

**Chief of staff.** If the wizard already created it, set these values on that agent's settings page, paste [instructions/staff.md](instructions/staff.md) as its instructions, and set `STAFF` to its ID. Otherwise:

```bash
STAFF="$(hire "[Staff] Claude-Opus-5.6-xhigh" claude_local "$(claude xhigh)" "$(sub anthropic)" staff.md "" \
  '["paperclip-board","paperclip-converting-plans-to-tasks","paperclip-create-agent","para-memory-files","first-task"]')"
```

**The other eight.** The SDM comes before the SDEs, because they report to it.

```bash
PM="$(hire  "[PM]-Codex-Sol-5.6"          codex_local  "$(codex gpt-5.6-sol "")"   "$(sub openai)"    pm.md)"
TPM="$(hire "[TPM] Codex-Sol-5.6-high"    codex_local  "$(codex gpt-5.6-sol high)" "$(sub openai)"    tpm.md)"
SDM="$(hire "[SDM] Claude-Opus-5.6-high"  claude_local "$(claude xhigh)"           "$(sub anthropic)" sdm.md)"

hire "[SDE] Claude-Opus-5.6-high" claude_local "$(claude high)"           "$(sub anthropic)" sde-build-and-review.md "$SDM"
hire "[SDE] Codex-Sol-6.2-high"   codex_local  "$(codex gpt-6.2-sol high)" "$(sub openai)"   sde-build-and-review.md "$SDM"

M=glm-5.3-flash:cloud
hire "[SDE] GLM-5.3-Flash-high"     opencode_local "$(opencode_ $M)" "$(local_ai $M)" sde-build-only.md "$SDM"
M=minimax-m3.1-flash:cloud
hire "[SDE] Minimax-M3.1-Flash-high" opencode_local "$(opencode_ $M)" "$(local_ai $M)" sde-build-only.md "$SDM"
M=deepseek-v4.1-flash:cloud
QA="$(hire "[QA] Ollama-Deepseek-v4.1-Flash-high" opencode_local "$(opencode_ $M)" "$(local_ai $M)" qa.md)"
echo "STAFF=$STAFF PM=$PM TPM=$TPM SDM=$SDM QA=$QA"
```

Check the result against the table in [agents.md](agents.md#at-a-glance):

```bash
pc agent list -C "$CO" --json | jq -r '(map({(.id):.name})|add) as $n | .[] | [.name, .adapterType, .adapterConfig.model,
  (.adapterConfig.effort // .adapterConfig.modelReasoningEffort // .adapterConfig.variant // "-"), ($n[.reportsTo // ""] // "-")] | @tsv'
```

**👤 HUMAN (optional):** in the original, the chief of staff and the Claude and Codex SDEs have the environment `Local` set on the agent. The others get the same one from the project.

If Paperclip rejects a field, your version differs. See what it accepts with `pc openapi | jq '.paths["/api/companies/{companyId}/agents"].post'`.

## 6. Test each kind of agent

Do this before any routine exists. "Usable" in Paperclip doesn't prove that a session gets the tools ([lessons.md](lessons.md) L19).

```bash
for a in "$PM" "$SDM" "$QA"; do
  pc issue create -C "$CO" --standalone --project-id "$PROJ" --assignee-agent-id "$a" \
    --title "Check your tools (read-only)" \
    --description "List the issues of Linear team LRRM523, run 'gh auth status' and 'git fetch origin'. Report what worked and what did not. Change nothing. If something is missing, report it and stop. Then mark this task done."
done
```

Go on when all three report success. They cover the three adapters.

## 7. Prepare Linear

**👤 HUMAN** (Linear admin):

1. Create or use team **LRRM523** (issue prefix `LRR`) and a project named **ClaimAtlas** in it.
2. Check the statuses: Backlog, Todo, In Progress, **In Review**, Done, Canceled, Duplicate. Add In Review if it is missing.
3. Create the labels **`tpm-generated`**, **`agent/SDE`**, **`agent/QA`** and **`paperclip-ready`**. `Bug` comes with Linear; check that it exists. The agents may not create labels.

## 8. Create the five routines

This reads each prompt from [routines.md](routines.md).

```bash
prompt() { awk -v h="## $1" '$0==h{s=1} s&&/^````markdown$/{f=1;next} f&&/^````$/{exit} f' "$DOCS/routines.md"; }

FOLDER="$(curl -s -X POST "$API/api/companies/$CO/folders" -H 'Content-Type: application/json' \
  -d '{"kind":"routine","name":"ClaimAtlas","color":"indigo"}' | jq -r .id)"

routine() {  # TITLE ASSIGNEE_ID CRON — created paused
  local id
  id="$(pc routine create -C "$CO" --json --payload-json "$(jq -n --arg t "$1" --arg d "$(prompt "$1")" \
    --arg a "$2" --arg p "$PROJ" --arg f "$FOLDER" '{title:$t, description:$d, assigneeAgentId:$a, projectId:$p,
      folderId:$f, priority:"medium", status:"paused", concurrencyPolicy:"coalesce_if_active",
      catchUpPolicy:"skip_missed", activityGatePolicy:"always", activityGateScope:"company"}')" | jq -r .id)"
  pc routine trigger:create "$id" --payload-json "$(jq -n --arg c "$3" \
    '{kind:"schedule", cronExpression:$c, timezone:"America/Los_Angeles", enabled:true}')" >/dev/null
  echo "$id  $1"
}
routine "[TPM] bi-hourly-routine" "$TPM" "0 */2 * * *"
routine "[PM] daily-routine"      "$PM"  "45 6 * * *"
routine "[SDM] hourly-triage"     "$SDM" "0 * * * *"
routine "[QA] bi-hourly-routine"  "$QA"  "30 */2 * * *"
routine "[TPM] daily-refresh"     "$TPM" "30 7 * * *"
```

Two prompts have one-time steps that only make sense in the original: "One-time recovery" in `[TPM] bi-hourly-routine`, and step 1.6 about MYPA-25 in `[SDM] hourly-triage`. Remove them in a new company, where MYPA-25 would be another task.

## 9. First runs

Try the routines by hand in the order of the workflow, and read each report before the next. `pc routine run <id>` starts one; its report is a comment on the task it creates.

1. **`[TPM] bi-hourly-routine`:** creates up to 5 issues in Backlog, or reports that all are tracked.
2. **`[PM] daily-routine`:** comments "PM check: …" on each issue and labels the ones that match. **👤 HUMAN:** issues that differ from the spec are yours to decide. The chief of staff brings them to you.
3. **`[SDM] hourly-triage`:** creates one "[LRR-n] Implement: …" task with a builder and a reviewer.
4. **Watch that task** until the pull request is merged. This is the first real test of building and reviewing.
5. **`[SDM] hourly-triage`** again: creates the QA issue.
6. **`[QA] bi-hourly-routine`:** tests the story.
7. **`[TPM] daily-refresh`:** writes the file, and the chief of staff sends you one message.

Then switch them all on:

```bash
pc routine list -C "$CO" --json | jq -r '.[] | select(.status=="paused") | .id' |
  while read -r id; do pc routine update "$id" --payload-json '{"status":"active"}' </dev/null >/dev/null; done
```

From here, the chief of staff's chat is the only place you need to look.

## 10. Compare the team with this folder

Run this after a rebuild, and after every change to the team. It needs `CO`, `DOCS`, `pc` and `prompt` from above. A line that starts with `DIFFERS` means that Paperclip and this folder no longer agree.

```bash
AG="$(pc agent list -C "$CO" --json)"; RO="$(pc routine list -C "$CO" --json)"
same() { [ "$2" = "$3" ] && echo "ok       $1" || echo "DIFFERS  $1"; }
while IFS='|' read -r name file; do
  id="$(jq -r --arg n "$name" '.[] | select(.name==$n) | .id' <<<"$AG")"
  same "$name" "$(pc agent instructions-file:get "$id" --path AGENTS.md --json </dev/null | jq -r .content)" "$(cat "$DOCS/instructions/$file")"
done <<'LIST'
[Staff] Claude-Opus-5.6-xhigh|staff.md
[PM]-Codex-Sol-5.6|pm.md
[TPM] Codex-Sol-5.6-high|tpm.md
[SDM] Claude-Opus-5.6-high|sdm.md
[SDE] Claude-Opus-5.6-high|sde-build-and-review.md
[SDE] Codex-Sol-6.2-high|sde-build-and-review.md
[SDE] GLM-5.3-Flash-high|sde-build-only.md
[SDE] Minimax-M3.1-Flash-high|sde-build-only.md
[QA] Ollama-Deepseek-v4.1-Flash-high|qa.md
LIST
jq -r '.[].title' <<<"$RO" | while read -r t; do
  same "$t" "$(jq -r --arg t "$t" '.[] | select(.title==$t) | .description' <<<"$RO")" "$(prompt "$t")"
done
echo "agents: $(jq length <<<"$AG") (9 here), routines: $(jq length <<<"$RO") (5 here)"
```

## 11. Keep it running

- **Restart only when no agent is working.** A restart ends every running session.
- **Missed runs are not made up.** Routines start only while Paperclip is up.
- **Watch `/tmp`.** Leftover session folders can fill it: `df -h /tmp` ([lessons.md](lessons.md) L21).
- **Before you switch Paperclip's version,** check that it has both fixes from step 1.
- **Back up.** Paperclip writes database backups to `~/.paperclip/instances/default/data/backups` by itself. Copy them to another machine.

## Not covered

- The original's task history, and the drafts that led to the current prompts.
- Secret values. Every sign-in is a 👤 HUMAN step.
