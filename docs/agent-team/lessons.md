# Lessons so far

**Covers:** 2026-12-21 06:12 UTC, when the company was created, to 2026-12-22 15:46 UTC. That is Paperclip tasks MYPA-1 to MYPA-81, Linear issues LRR-2 to LRR-11, and pull requests #22 to #26.

Each lesson says what happened, what fixed it, and what is still open. Numbers L1 to L16 are the same as in the first version of this file. Nothing was changed in Paperclip, Linear or GitHub to write this.

## Open decisions for the owner

| # | Decision | Recommendation |
|---|---|---|
| L1 | Update Claude Code on the server? Paperclip lists 2.1.354 as the minimum for Opus 5.6; the server has 2.1.353. | Yes, at a quiet moment. |
| L12 | Add an `AGENTS.md` to the repository, and a "Blocked" status in Linear? | `AGENTS.md`: yes. "Blocked": optional. |
| L14 | Should some rules be enforced by Paperclip or GitHub instead of by wording? | Start with requiring passing checks on `main`. |
| L26 | How long should Paperclip run from an unreleased branch? | Until both fixes are in a release, and check for them before every switch. |
| L34 | Replace the `gh pr edit` command in the SDE instructions? It fails on this server. | Yes, with the command shown in L34. |
| L29 | Try the GLM and Minimax SDEs on a small task before a real story reaches them? | Yes. The next new story will probably go to GLM. |

## All lessons

| # | Lesson | Status |
|---|---|---|
| L1 | Paperclip's own Claude Code was too old for the model | Worked around; update due |
| L2 | A finished task that isn't marked done gets restarted | No repeat |
| L3 | Agents can't open pull requests through the GitHub connection | Worked around; upstream open |
| L4 | Two sessions worked on the same issue | Mostly fixed |
| L5 | All sessions share one folder | Fixed by rule |
| L6 | The roadmap never reached GitHub | Fixed |
| L7 | The TPM's prompt and schedule disagreed | Fixed |
| L8 | The prompt named labels that didn't exist | Fixed |
| L9 | "Nothing changed, stop" also skipped unfinished work | Fixed |
| L10 | Linear's sign-in lasts 24 hours | Unverified |
| L11 | Old process documents contradict the setup | Open |
| L12 | Instructions name things that don't exist | Open |
| L13 | A dead session went unnoticed for 6 hours | Fixed by a check |
| L14 | Almost every rule is only wording | Open question |
| L15 | PM and TPM had no job description | Fixed |
| L16 | Names matter | Fixed, one mismatch |
| L17 | The prompt editor changes pasted text | Fixed; check after each edit |
| L18 | `gh` was missing on the server | Fixed |
| L19 | QA was granted Linear but never received it | Fixed on the branch that runs here |
| L20 | Cancel can't end sessions from before a restart | Open |
| L21 | Full temporary storage broke sessions | Can return |
| L22 | The third send-back hands the review to the user | Fixed for new tasks |
| L23 | An agent without a tool looked for another way in | Fixed by rule |
| L24 | A click on a card doesn't let an agent edit another agent's routine | Know it |
| L25 | A sandbox refusal looked like missing access | Fixed by rule |
| L26 | Paperclip runs from an unreleased branch, and restarts cut sessions | Open |
| L27 | Building in parallel caused conflicts, and merging caused new defects | Improved by rule |
| L28 | Some checks need a real computer | Fixed by rule |
| L29 | Two SDEs have never run | Open |
| L30 | The PM checks work by an agent on the same model | Know it |
| L31 | Handing a task on ends the session at once | Fixed by rule |
| L32 | Prompts keep steps that no longer apply | Open |
| L33 | This playbook was out of date within three hours | Open |
| L34 | `gh pr edit` fails on this server | Open |

## The numbers

217 agent sessions started in this period: 183 succeeded, 20 failed, 13 were cancelled and 1 was still running. Six of the 13 cancelled ones are normal hand-offs (L31). The failures:

| Cause | Sessions | Lesson |
|---|---|---|
| Paperclip restarted during the session | 7 | L26 |
| The model was "unavailable" because Paperclip ran a version that can't drive OpenCode 2 | 7 | L26 |
| Claude Code too old | 3 | L1 |
| Temporary storage full | 2 | L21 |
| QA's session asked for input nobody could give | 1 | – |

---

## Setup and tools

### L1. Paperclip's own Claude Code was too old for the model

- **What happened:** the first session of the chief of staff, and MYPA-6 and MYPA-8, failed at once: "claude-opus-5-5 requires Claude Code 2.1.280 or newer; the ACP lane runs the bundled Claude Code 2.1.257."
- **Fix:** every Claude agent has `CLAUDE_CODE_EXECUTABLE`, which points to the Claude Code installed on the server ([agents.md](agents.md#required-on-every-claude-agent)).
- **Still open:** with that setting, Paperclip skips its version check. The agents moved to Opus 5.6 on 2026-12-22. Paperclip lists 2.1.354 as its minimum and the server has 2.1.353. Every session since has worked, so this is a precaution.

### L3. Agents can't open pull requests through the GitHub connection

- **What happened:** the connection's tool shows a form that a person must submit. Nobody saw the form, and the task waited (MYPA-10, MYPA-14).
- **Fix:** agents use `gh pr create`. Pull requests #22 and #24 to #26 were opened by agents this way.
- **Upstream:** [paperclipai/paperclip#21480](https://github.com/paperclipai/paperclip/issues/21480), still open.

### L10. Linear's sign-in lasts 24 hours

- Paperclip renewed Notion's sign-in by itself. For Linear it hasn't been seen yet, because the user reconnected it by hand before the first one ran out.
- **Check:** the current one runs out on 2026-12-23 at 05:40 UTC. If Linear tools fail after that, reconnect it.

### L18. `gh` was missing on the server

- **What happened:** the first pull request needed a downloaded copy of `gh` that disappeared after the session.
- **Fix:** `gh` 2.46.0 was installed on the server on 2026-12-21 at 17:53 UTC. All agents now use it. One command doesn't work in this version (L34).

### L34. `gh pr edit` fails on this server

- **What happened:** found while updating this playbook's own pull request on 2026-12-22. `gh pr edit 23 --body-file …` stopped with "Projects (classic) is being deprecated" and changed nothing. Ubuntu's `gh` 2.46.0 still asks GitHub for a feature that GitHub has removed.
- **Why it matters:** the SDE instructions use this command to keep a pull request's description current. That description becomes the commit message and the source of the QA issue. The next fix on LRR-3 will reach that step.
- **What works:** `gh api -X PATCH repos/<owner>/<repo>/pulls/<n> -F body=@<file>`
- **Recommendation:** put that command in the SDE instructions. A current `gh` from GitHub's own packages should also solve it, but that is untested here.

### L19. QA was granted Linear but never received it

- **What happened:** from 22:58 UTC on 2026-12-21, every QA run stopped because it had no Linear tools, although Paperclip showed the connection as usable. Reconnecting and granting access again changed nothing.
- **Cause:** Paperclip's OpenCode adapter never passed connected apps into a session. "Usable" only means that access was granted.
- **Fix:** a change to the adapter ([paperclipai/paperclip#26705](https://github.com/paperclipai/paperclip/pull/26705), not merged yet), running here since 06:44 UTC on 2026-12-22. QA read Linear for the first time at 06:47 UTC and passed its first story at 08:15 UTC.
- **Lesson:** test a new agent's tools with a small read-only task before switching its routine on. MYPA-57 is an example.

### L20. Cancel can't end sessions from before a restart

- **What happened:** two QA sessions hung on MYPA-51 and MYPA-56. After a restart, Paperclip was no longer attached to them, so Cancel marked one as cancelled but its process kept running, and Retry waited for it.
- **Fix:** the user allowed the chief of staff to end the leftover processes on the server. Retry then started by itself.
- **Lesson:** if Retry doesn't start, look for "The previous provider process is still running" on the task. An agent may not end processes without the user's permission.
- **Also seen:** editing a routine while its task is open lets the next run open a second task.

### L21. Full temporary storage broke sessions

- **What happened:** folders left by earlier sessions filled `/tmp`, which is held in memory (3.9 GB). Each user may fill only 80% of it, so it was full when it showed 80%. Sessions then failed with "Unknown system error -122", which means the disk quota was exceeded, or hung.
- **Now:** 4% used. What cleared it is **unverified**.
- **Still open:** it can fill up again. A warning in the SDM's hourly run was offered to the user in chat.

### L24. A click on a card doesn't let an agent edit another agent's routine

- **What happened:** the chief of staff was refused several times on MYPA-20 and MYPA-34, although the user had approved the change on a card. It cost about an hour.
- **What works:** a message typed by the user in the chief of staff's chat. An agent also can't create a routine for another agent. It creates one under its own name, paused, and hands it over.
- **Lesson:** when a change touches another agent's routine, ask for a typed reply from the start.

### L25. A sandbox refusal looked like missing access

- **What happened:** the PM's first run (MYPA-45) stopped because `git fetch` failed with "Read-only file system". Paperclip restarted it three times with the same result.
- **Fix:** the prompt says to run a blocked command again with escalated permissions, and that a sandbox refusal isn't missing access.

### L26. Paperclip runs from an unreleased branch, and restarts cut sessions

- **What happened:** the server runs Paperclip from its source code, on a branch with two fixes that upstream hasn't merged: [#26648](https://github.com/paperclipai/paperclip/pull/26648) (OpenCode 2) and [#26705](https://github.com/paperclipai/paperclip/pull/26705) (connected apps for OpenCode). At 02:43 UTC on 2026-12-22 it was switched to `master`, which has neither. QA couldn't start until it was switched back, and seven sessions failed.
- **Restarts:** each one ends every running session. Paperclip retries them once by itself. No work was lost, because agents commit and push as they go.
- **Also:** the installed packages are older than the branch asks for. `pnpm install` was last run before the branch changed.
- **Rule:** before switching versions, check that both fixes are in the new one. Restart when no agent is working. [reproduce.md](reproduce.md) step 1 builds exactly the version that runs here.

## How agents work together

### L2. A finished task that isn't marked done gets restarted

- **What happened:** the TPM finished MYPA-5 but left it "in progress". Paperclip restarted it five times and then gave up.
- **Fix:** the PM and QA prompts end with "mark this run's task done". It hasn't happened again.

### L4. Two sessions worked on the same issue

- **What happened:** MYPA-10 and MYPA-14 both picked up LRR-2.
- **Fix:** the SDM hands out work now, with one task per issue and at most two builds at once.
- **Still open:** `maxConcurrentRuns` is 20, so one agent can still run several tasks at once. On 2026-12-21 the Codex SDE built LRR-4 while reviewing LRR-3, and the server ran short of memory.

### L5. All sessions share one folder

- **Fix:** every instruction makes the agent work in its own worktree and only read in the shared folder ([practices.md](practices.md#working-copies)).
- **Left over:** the shared folder still has early uncommitted TPM files. They are on `main` now, so they can be deleted.

### L6. The roadmap never reached GitHub

- **Fix:** the TPM pushes `tpm/` changes to `main` itself. The roadmap arrived on 2026-12-21 at 22:01 UTC.

### L9. "Nothing changed, stop" also skipped unfinished work

- **Fix:** the TPM stops early only when the last run left nothing missing, blocked or postponed.

### L13. A dead session went unnoticed for 6 hours

- **What happened:** MYPA-10 claimed LRR-2 and died. Paperclip was probably down too, because no routine ran from 09:31 to 15:01 UTC on 2026-12-21.
- **Fix:** the SDM reports any task that nobody has worked on for 60 minutes.

### L22. The third send-back hands the review to the user

- **What happened:** the reviewer sent LRR-3 back three times. Paperclip then made the user the reviewer, as it does by default. LRR-5 to LRR-9 depend on LRR-3, so no new story has started since LRR-4 merged at 22:21 UTC on 2026-12-21. The findings are purely technical.
- **Fix:** new build tasks have `maxReviewRounds: 50`, and every third send-back goes to the SDM for a decision.
- **Still open:** MYPA-25 was created before the fix. It needs "Request changes" from the user.
- **Lesson:** "Approve" on such a task closes it without merging the pull request.

### L23. An agent without a tool looked for another way in

- **What happened:** without Linear tools, QA read Paperclip's source code and other sessions' settings, and created an access token. The token was revoked three minutes later and was never used.
- **Fix:** the QA and PM prompts forbid this explicitly: stop, hand it over once, and end the run.
- **Lesson:** agents run without permission prompts, so say what to do when something is missing.

### L27. Building in parallel caused conflicts, and merging caused new defects

- **What happened:** LRR-3 and LRR-4 were built at the same time and changed the same files. After LRR-4 merged, LRR-3 conflicted. The merge that fixed it introduced three new defects, which only the next review found. All automatic checks had passed.
- **Fix:** the builder merges `main` before opening a pull request and on every fix, and reviews its own fix for what it could break.
- **Still open:** the automatic checks don't test Lite under the preview site's address, which is where one of the defects was.

### L28. Some checks need a real computer

- **What happened:** LRR-4 downloads a 2.2 GB model and needs a desktop graphics card. The server has none, and tests with stand-ins don't prove it works.
- **Fix:** QA marks such items "not verified" and hands the steps to the user through the chief of staff (MYPA-63).

### L30. The PM checks work by an agent on the same model

- The TPM writes the issues and the PM checks them against the spec. Both run `gpt-5.6-sol`, so they may misread the spec in the same way. The chief of staff compared the first three verdicts itself and agreed with them.
- **Option:** give the PM a different model.

### L31. Handing a task on ends the session at once

- **What happened:** a reviewer planned to update Linear after returning a task. Paperclip ended its session first, so Linear never got the comment.
- **Fix:** handing on is always the last action. Paperclip shows these sessions as "cancelled" (`issue_reassigned`), which is normal.

## Prompts and documents

### L7. The TPM's prompt and schedule disagreed

- **Fix:** the prompt says "on each run" and no longer names an interval.

### L8. The prompt named labels that didn't exist

- **What happened:** the first TPM run created nothing, because its labels weren't in Linear.
- **Lesson:** create the labels first ([reproduce.md](reproduce.md) step 7).

### L11. Old process documents contradict the setup

- `docs/agents/issue-tracker.md` still sends agents to GitHub Issues. The full list is in [practices.md](practices.md#stale-documents).
- **Recommendation:** put a "superseded" note at the top of each.

### L12. Instructions name things that don't exist

- The SDE instructions and the QA prompt say to read the repository's `AGENTS.md`. There is none.
- They also try a "Blocked" status that Linear doesn't have. They say what to do without it, so nothing breaks.
- **Recommendation:** add a short `AGENTS.md` with the commands to build and test, and where things are.

### L14. Almost every rule is only wording

- Agents have no permission prompts, may hire agents, and can use every connected tool. `main` is unprotected. Agents now also merge and add `paperclip-ready`, so more depends on wording than before.
- **Options, simplest first:**
  1. Turn on branch protection for `main` with required checks. The TPM pushes `tpm/` files straight to `main`, so it would need an exception or pull requests.
  2. Turn off `canCreateAgents` and `canCreateSkills` for all but the chief of staff.
  3. Add a Paperclip tool policy for the riskiest tools.

### L15. PM and TPM had no job description

- **Fix:** both have instructions, and the PM has a daily routine.

### L16. Names matter

- The instructions find the PM, the SDM and the chief of staff by the start of their names. Renaming one breaks the hand-offs without an error ([agents.md](agents.md#three-things-the-workflow-reads-from-this-setup)).
- **Mismatch:** "[SDM] Claude-Opus-5.6-high" runs at effort `xhigh`.

### L17. The prompt editor changes pasted text

- **What happened:** the web editor added backslashes before brackets and turned headings and numbering into something else.
- **Fix:** the TPM prompt was cleaned up on 2026-12-21 at 19:02 UTC. The prompts in [routines.md](routines.md) have no stray backslashes.
- **Lesson:** after saving, read the text back and compare it.

### L29. Two SDEs have never run

- The GLM and Minimax SDEs were added on 2026-12-22 and have had no task. Both models answer a one-line prompt, but neither agent has built anything.
- When several SDEs are free, the SDM picks the one that has never had a build task. The next new story will therefore probably go to GLM.
- **Recommendation:** give each a small task first.

### L32. Prompts keep steps that no longer apply

- The SDM prompt says QA runs every hour. It runs every two hours.
- The SDM's instructions still explain how to open pull requests, which it no longer does.
- The TPM prompt still has its one-time recovery step.
- **Recommendation:** clean these up together. Each edit makes that agent start a fresh session.

### L33. This playbook was out of date within three hours

- The first version described four agents and two routines. A day later there were nine and five, and every prompt had changed.
- **Now:** [reproduce.md](reproduce.md) step 10 compares the copies in this folder with Paperclip.
- **Recommendation:** run it after each change to the team, and update this folder in the same sitting.
