# Work Queue — TPM → Engineer handoff

> **Superseded 2026-12-20 — do not take work from this file.** Its last sync was Dec 3. WO-011 (PIN/Mailpit) was replaced by the email + password accounts that shipped in `ca6641d`, and the other open orders shipped through owner-directed rounds (devlog #13–#32). The current status and next steps are in [review-2026-12-20.md](review-2026-12-20.md).

**The contract:** this file is the **only** channel by which meeting conclusions/todos reach the engineer (SE-hat session). TPM writes work orders (scope + acceptance) here; the engineer **starts every session by reading this file**, claims by branch + commit, and reports via **PR + devlog**. Status-line flips may be done by SE or TPM; **scope text is single-writer [TPM]**. Nothing travels through chat memory — the repo is the message.
**Workspace (§9 schema):** SE session works in the `../mba-isba2438-se` worktree on `feat/wo-<id>-<slug>` branches; TPM session works in `mba-isba2438/` on `docs/tpm`. Never switch another role's branch.

**Statuses:** `OPEN` → `CLAIMED` → `DONE` (+PR) → `REVIEW` (PE gate) → `CLOSED` (TPM verifies at next daily).
**Rules:** one engineer session per work order (claim = lock) · an order without acceptance criteria is invalid · **every order names its DL target** (demo ledger, requirement-register).

---

## OPEN work orders

### WO-011 🔴 — **remove Google OAuth → email + 6-digit PIN auth** *(PM decision 2026-12-03 evening, FR-32/D5 addendum)* — **TOP PRIORITY**
- **Assignee:** SE-hat session · **Unblocked** · **Replaces** the ungated OAuth increment (`95b785f`) on `main`
- **Scope:** remove `src/app/api/auth/google/*` + `src/lib/oauth.ts`; email + 6-digit login PIN per D5 addendum: hashed, 10-min expiry, single-use, 5-attempt cap, 60s resend cooldown, per-email/IP rate limits (NFR-9 pattern); **Mailpit** service in compose (`SMTP_URL` in, `AUTH_GOOGLE_*` out); registration-upgrade merge preserved; **WO-007's D2 home→sample-map link ships in this PR** (third request — it's demo shot 1)
- **Acceptance:** registration/sign-in via email+PIN e2e; PIN never logged outside MOCK; regression: device-cookie identity paths (WO-002 uploads, NFR-9 limits) green; **PE re-gate before recording**; devlog entry

### WO-010 🔴 — README mandated bullets + diagrams *(real WO-008 scope — closure claim rejected)*
- **Assignee:** SE-hat session · **Unblocked**
- **Scope:** README refreshed past "M0 skeleton": quickstart, W1+W2 walkthrough, persistence section, mandated bullets; ERD from `schema.prisma` + architecture diagram (M7); include email+PIN auth setup (Mailpit) once WO-011 merges
- **Acceptance:** clean-machine quickstart verbatim; diagrams render in GitHub; devlog entry

### WO-007 🔴 — D2 home→sample-map link *(folded into WO-011 — ships there)*
- **Status:** still unshipped after 3 passes; folds into WO-011's PR; acceptance unchanged (fresh compose → home link → canvas with real quotes; e2e assertion)

### WO-007 🔴 — D2 fix: home-page cold-start link → seeded sample map *(PM D2, REVIEW-gate item)*
- **Assignee:** SE-hat session · **Increment:** small · **Unblocked**
- **Scope:** home page (`page.tsx`, workspace list) gains a prominent cold-start entry linking the seeded sample map (`/maps/<demo-id>`) — PM decision D2, verified by PM-2/PE-3 at REVIEW
- **Acceptance:** fresh `compose up` → home shows the link → target renders the canvas with real corpus quotes; e2e assertion added; devlog entry

### WO-008 🔴 — README refresh + architecture diagram *(audit M7/M8)*
- **Assignee:** SE-hat session · **Increment:** P3 · **Unblocked** (structure only — PM-3 persona section merges into it by Dec 10)
- **Scope:** README updated past "M0 skeleton" status: quickstart (`docker compose up`), W1+W2 walkthrough with screenshots, persistence-restart section (links WO-005 script), mandated bullets (features, stack, run instructions); one architecture diagram (from TDD §3/§4, mermaid or PNG) — submission.md bullet
- **Acceptance:** clean-machine quickstart follows README verbatim; diagram renders in GitHub; devlog entry

### WO-009 🔴 — Evidence curation for submission *(audit M9 groundwork)*
- **Assignee:** SE-hat session · **Increment:** P3 · **Unblocked**
- **Scope:** curate `docs/ai-devlog/` per §4 (CI run URL per merged PR), collect PR links + e2e/integration outputs into `claimatlas/docs/evidence/`; WO-005 restart script copied there
- **Acceptance:** evidence index page lists every DL-0…DL-4 artifact with a link; devlog entry

### WO-005 🟢 CLOSED — Persistence restart demo *(audit M5)* → **DL-4 partial** *(PR #11 → `main` `b0fe487`; restart script + README section; PE REVIEW pending — twice-green run evidence at gate)*

### WO-006 🔴 — static map render: `GET /maps/:id` visible page → **DL-1** *(PE G4 thin slice — TOP PRIORITY)*
- **Assignee:** SE-hat session · **Increment:** closes P1 exit · **Unblocked:** WO-001 corpus + sample map are on `main`
- **Scope:** `GET /maps/:id` route handler (single Prisma query: Map → MapClaims → Claims → Edges → evidence Papers — func 3.4 related-data retrieval) + server-rendered page showing claim nodes, evidence edges with quote + page, confidence styling; home page links the sample map (PM R-2)
- **Acceptance:** visit `/maps/<seeded-id>` at :3000 → real quotes from the 20-paper corpus visible; integration test for the route; devlog entry

### WO-002 🟢 CLOSED — upload → parse → extract → **DL-2 backend** *(PR #4 → `main` `280ca37`; POST /papers + mock/hosted providers + normalize + ratelimit + identity; devlog updated)*

### WO-003 🟢 CLOSED — CRUD API surface + validation envelope *(audit M3)* → **DL-3 backend** *(PR #6 → `main` `af1050a`; devlog updated; PE REVIEW pending — 30-min gate per §2.1)*
**Delivered:** maps CRUD + `GET /maps/[id]` (116-line related-data retrieval, func 3.4c API), claims U/D, edges + verify, billing stubs (topup/ledger), idempotency store, cursor pagination, 197-line integration suite. **WO-004 + WO-005 UNBLOCKED.**

### WO-004 🟢 CLOSED — Workflows W1+W2 UI *(audit M4 — the graded core)* → **DL-1 + DL-3 + DL-4 partial** *(PR #8 → `main`; devlog updated; PE REVIEW pending — combined gate with WO-003)*
**Delivered:** /upload (W1: PDF→poll→claim-pick→build→expand→canvas), /maps/new (W2 claim-first), /maps/[id] (canvas + inspector verify/reject, prune, promote-from-tray, export, 2s polling); extraction orchestrator (mock/hosted) wired into worker; GET /maps/[id] returns tray; e2e suite + FK-safe fix. ** REVIEW-gate fix item: home page is a maps-workspace list — PM D2 cold-start link to the seeded sample map not present (PM-2/PE-3 to verify). **WO-005 UNBLOCKED.**
- **Assignee:** SE-hat session · **Increment:** covers func 3.1/3.4 · **Unblocked** (WO-003 merged)
- **Scope:** W1 upload→extract→claim-pick→corpus expansion→progress→canvas map→inspector→verify/reject→export Markdown; W2 claim-first map (user-authored Claim root, prune, promote-from-tray); poll-based progress acceptable v1 (flag in PR). **Acceptance frozen to func 3.1/3.4 verbatim + PM D1/D2:** inspector renders a real quoted passage + page from a seeded corpus paper (normalized-substring verifiable); **Reject visibly strikes the edge**; home page links the seeded sample map
- **Acceptance:** Playwright W1 + W2 + one failure path green (TDD §11); UI reachable at :3000 without console errors; devlog entry

### WO-005 🟡 UNBLOCKED — Persistence restart demo *(audit M5)* → **DL-4**
- **Assignee:** SE-hat session · **Increment:** covers func 3.5 · **Unblocked** (WO-003 merged)
- **Scope:** scripted demo: create map → `docker compose down` (keep volume) → `up` → records intact; captured as script/asciinema + README section
- **Acceptance:** demo script runs green twice consecutively; README updated; devlog entry

## DONE / CLOSED

| WO | 🚦 | Evidence |
|---|---|---|
| WO-001 | 🟢 | PR #2 → `main` (`ce2222b`/`35a3569`): 20-paper corpus seed + provider contract test; devlog session #3 |
| WO-002 | 🟢 | PR #4 → `main` (`280ca37`/`96f701b`): POST /papers, unpdf parse + textNormalized, extraction enqueue (D9), rate limits (NFR-9); mock+hosted providers |
| WO-003 | 🟢 | PR #6 → `main` (`af1050a`): maps CRUD + GET /maps/[id] related-data, claims U/D, edges verify, billing stubs, idempotency + cursor pagination, 197-line integration suite; PE REVIEW pending |
| WO-004 | 🟢 | PR #8 → `main` (`d480a74`): W1+W2 UI (upload/canvas/inspector/verify-reject/export), extraction orchestrator, tray, e2e suite; D2 home-link gap noted at REVIEW; PE REVIEW pending |

---

**Queue maintained by [TPM] (scope) · last sync: Run 30, 2026-12-03**
