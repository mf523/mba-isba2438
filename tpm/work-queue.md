# Work Queue — TPM → Engineer handoff

**The contract:** this file is the **only** channel by which meeting conclusions/todos reach the engineer (SE-hat session). TPM writes work orders (scope + acceptance) here; the engineer **starts every session by reading this file**, claims by branch + commit, and reports via **PR + devlog**. Status-line flips may be done by SE or TPM; **scope text is single-writer [TPM]**. Nothing travels through chat memory — the repo is the message.
**Workspace (§9 schema):** SE session works in the `../mba-isba2438-se` worktree on `feat/wo-<id>-<slug>` branches; TPM session works in `mba-isba2438/` on `docs/tpm`. Never switch another role's branch.

**Statuses:** `OPEN` → `CLAIMED` → `DONE` (+PR) → `REVIEW` (PE gate) → `CLOSED` (TPM verifies at next daily).
**Rules:** one engineer session per work order (claim = lock) · an order without acceptance criteria is invalid · **every order names its DL target** (demo ledger, requirement-register).

---

## OPEN work orders

### WO-006 🔴 — static map render: `GET /maps/:id` visible page → **DL-1** *(PE G4 thin slice — TOP PRIORITY)*
- **Assignee:** SE-hat session · **Increment:** closes P1 exit · **Unblocked:** WO-001 corpus + sample map are on `main`
- **Scope:** `GET /maps/:id` route handler (single Prisma query: Map → MapClaims → Claims → Edges → evidence Papers — func 3.4 related-data retrieval) + server-rendered page showing claim nodes, evidence edges with quote + page, confidence styling; home page links the sample map (PM R-2)
- **Acceptance:** visit `/maps/<seeded-id>` at :3000 → real quotes from the 20-paper corpus visible; integration test for the route; devlog entry

### WO-002 🔴 — upload → parse → extract (honest failure states) → **DL-2**
- **Assignee:** SE-hat session · **Increment:** M1.2 first half · **Unblocked** (WO-001 merged)
- **Scope:** `POST /papers` multipart upload (≤50 MB validation, FR-2), `unpdf` parse + `textNormalized` (TDD §7.1), extraction enqueue via job claimer (D9), `parseStatus=FAILED` with user-visible reason (FR-8), anonymous rate limits (NFR-9); fake-job E2E for enqueue→claim→DONE path (PE G11)
- **Acceptance:** route integration tests (400/413/422 envelope per §6); upload of a real arXiv PDF produces Paper + normalized text; failure path test green; devlog entry

### WO-003 🔴 — CRUD API surface + validation envelope *(audit M3)* → **DL-3 backend**
- **Assignee:** SE-hat session · **Increment:** covers func 3.3/3.6 · **Blocked by:** WO-002
- **Scope:** pre-step (PM row-3): drop `--passWithNoTests` (real vitest config), add Playwright + auth deps. Routes per TDD §6 — papers GET/DELETE, maps full CRUD (+MapClaim), claims U/D, edges GET/PATCH-verify. **Acceptance frozen to func 3.3/3.6 text verbatim (PM row-5).** Stretch, cut-on-slip in order: `Idempotency-Key` on mutations → cursor pagination on lists → billing depth beyond plan field + simulated top-up
- **Acceptance:** route integration tests per TDD §11 (ledger concurrency + idempotent PATCH only while their features exist); error envelope statuses 400/401/402/403/404/409/422; devlog entry
- **Tripwire (PM):** not closed Dec 9 EOD ⇒ WO-004 ships W1 full-depth + W2 guided-creation fallback

### WO-004 🔴 — Workflows W1+W2 UI *(audit M4 — the graded core)* → **DL-3 + DL-4**
- **Assignee:** SE-hat session · **Increment:** covers func 3.1/3.4 · **Blocked by:** WO-003
- **Scope:** W1 upload→extract→claim-pick→corpus expansion→progress→canvas map→inspector→verify/reject→export Markdown; W2 claim-first map (user-authored Claim root, prune, promote-from-tray); poll-based progress acceptable v1 (flag in PR). **Acceptance frozen to func 3.1/3.4 verbatim + PM D1/D2:** inspector renders a real quoted passage + page from a seeded corpus paper (normalized-substring verifiable); **Reject visibly strikes the edge**; home page links the seeded sample map
- **Acceptance:** Playwright W1 + W2 + one failure path green (TDD §11); UI reachable at :3000 without console errors; devlog entry

### WO-005 🔴 — Persistence restart demo *(audit M5)* → **DL-4**
- **Assignee:** SE-hat session · **Increment:** covers func 3.5 · **Blocked by:** WO-003
- **Scope:** scripted demo: create map → `docker compose down` (keep volume) → `up` → records intact; captured as script/asciinema + README section
- **Acceptance:** demo script runs green twice consecutively; README updated; devlog entry

## DONE / CLOSED

| WO | 🚦 | Evidence |
|---|---|---|
| WO-001 | 🟢 | PR #2 → `main` (`ce2222b`/`35a3569`): 20-paper corpus seed + provider contract test; devlog session #3 |

---

**Queue maintained by [TPM] (scope) · last sync: Run 30, 2026-12-03**
