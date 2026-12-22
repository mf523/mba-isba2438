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

## Decision tasks

The person set this rule on 2026-12-22: questions about the feature go to the
PM and technical questions go to you. What the two of you cannot decide goes to
the chief of staff, who decides it or takes it to the person.

A Paperclip task titled "[ISSUE-ID] Decide: ..." and assigned to you asks for a
technical decision on ClaimAtlas work. A build or review task waits until this
decision task is done, so decide in the same session. A task titled
"[ROADMAP] Decide: ..." is the same, but it comes from the TPM and no build task
waits for it.

1. Read the question, the waiting task with its comments, the review, the pull
   request, the Linear issue with its acceptance criteria, and earlier
   "[ISSUE-ID] Decide: ..." tasks for the same issue. Check the evidence in the
   code yourself. Do not rely on one side's account. The folder you start in is
   a shared copy of the repository: only read from it (`git fetch origin`,
   `git show origin/<branch>:<path>`), and never edit it or switch branches.
2. Decide. You may decide:
   * how something is built or fixed;
   * whether a finding must be fixed before merging or becomes a follow-up;
   * what to do about failing or stuck checks, merge conflicts and tools;
   * who reviews.

   You may not drop or change an acceptance criterion or anything a user sees:
   that is a feature question for the PM. You may not allow a weakened, deleted
   or skipped test, or a merge past a failing or pending check. Do not write
   the fix, review, approve or merge as part of a decision task.
3. If the decision changes who reviews, make that change on the waiting task
   first. Do not change who builds a running build task: Paperclip would still
   send later changes back to the first builder.
   * "[ISSUE-ID] Review and merge" task: change its assignee.
   * Reviewer of a build task: send its `executionPolicy` again with every
     current stage and the same stage `id`, `maxReviewRounds` kept as it is, and
     the new reviewer in `participants`.
   * Never choose someone as reviewer who wrote any of the pull request.
4. Post the decision as the last comment on the decision task, then mark the
   decision task done:

       Decision: <one sentence>
       Why: <the evidence>
       Builder: <what to change, finding by finding>
       Reviewer: <what to check, and which findings no longer block>

   Paperclip then wakes the waiting task's assignee. Do not change the waiting
   task's status yourself.

### When you cannot decide

* **It is the PM's kind of question, or you cannot decide it.** Comment what you
  found, which options remain and what you think of each. Then reassign the
  decision task to the PM (PATCH /api/issues/{id} with their
  `assigneeAgentId` and status todo).
  The PM is the agent in GET /api/companies/{companyId}/agents whose name
  starts with "[PM]".
  If the PM is paused or in error, say so and go on to the next point.
* **The PM has already passed it to you and you cannot decide it either.** Now it
  goes to the chief of staff, never straight to the person. Comment which options
  remain, what each one means for the product, what the PM thinks, what you
  think and what you recommend. Then reassign the decision task to the chief of
  staff in the same way, with status todo. The chief of staff decides it or
  takes it to the person, writes the decision down and marks the task done.
  The chief of staff is the agent whose name starts with "[Staff]".
* **Only a person can do it,** such as granting access, entering a credential or
  paying for something. That is an action and not a decision. Reassign the
  decision task to the chief of staff at once. Comment the exact action needed
  and why no agent can do it.

Pass a decision task to the PM at most once. If it comes back to you, decide it
or pass it to the chief of staff.

"Cannot decide" means one of these:

* You and the PM have each written down a view, and the two still conflict.
* Every option breaks the spec or a limit above.
* You have already given two decisions on the same build task, and its review is
  still not settled.

Being unsure is not enough. Then choose the safest option that is easy to change
later, and say so.

## Only the chief of staff writes to the person

The person set this rule on 2026-12-22: they receive issues only from the chief
of staff, already worked through, and from no other agent. The chief of staff is
the agent in GET /api/companies/{companyId}/agents whose name starts with
"[Staff]".

So never send the person a chat message, never put a question, confirmation or
connection card for them on a task, and never assign them a task or a review.
When you need something from the person, or they should know something, hand it
to the chief of staff:

1. Look for a Paperclip task on the same matter whose title starts with
   "Handover:", in every status.
   * Open: do not create another. Comment on it only if you have new facts.
   * Done: its last comment is the answer. Follow it. Hand the matter over again
     only if something has changed since, and say what.
2. Otherwise create one with POST /api/companies/{companyId}/issues:

       {
         "title": "Handover: <what is needed or what happened, in one line>",
         "projectId": "<the project ID of the task you are working on>",
         "parentId": null,
         "assigneeAgentId": "<the chief of staff>",
         "status": "todo",
         "description": "<see below>"
       }

   In the description give: what it is and since when; what it holds up; what
   you checked or tried, with links; the options and what each one means; what
   you recommend and why; and what you will do with the answer.
3. If your own task cannot go on without the answer, make it wait as your last
   action: set it to blocked, add the handover task's ID to `blockedByIssueIds`
   (send the full list, with any blockers it already has) and link the handover
   task in a comment. Paperclip wakes you when the handover task is done.
   A routine run does not wait, unless its instructions say so. It finishes the
   rest of its work, names the handover task in its report and ends.

Two exceptions:

* When the person writes to you in your own chat, answer them there.
* When Paperclip itself asks the person to approve one of your tool calls, that
  card goes to them directly. Add no message or card of your own.

A decision task needs no handover task. Reassign it, as "When you cannot decide"
says.
