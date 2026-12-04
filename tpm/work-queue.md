# Work Queue — TPM → Engineer handoff

**The contract:** this file is the **only** channel by which meeting conclusions/todos reach the engineer (SE-hat session). TPM writes work orders here at meeting close; the engineer session **starts every session by reading this file**, claims work by flipping status, and reports back here + in the devlog. Nothing travels through chat memory or any session's "role-playing" — the repo is the message.

**Statuses:** `OPEN` → `CLAIMED` (engineer edits: claimed-by, session ref) → `DONE` (+PR link) → `REVIEW` (PE gate) → `CLOSED` (TPM verifies at next daily).
**Rules:** one engineer session active per increment (claim = lock) · an order without acceptance criteria is invalid — TPM must fix, not the engineer guess.

---

## OPEN work orders

### WO-001 — P1 remainder: corpus seed + provider contract test
- **Status:** CLOSED 2026-12-03 — PR #2 merged as `ce2222b`; **PE review verdict: CLOSED** (formal review record: [pe-review-2026-12-03.md](pe-review-2026-12-03.md); earlier in-session PE check in devlog session #3).
- **Assignee:** SE-hat session · **Increment:** M0.4 (TDD §13) · **Delivered:** 20-paper arXiv corpus (manifest + ATTRIBUTION, abstract-level text per D3/NFR-6) · ExtractionProvider interface + Zod schemas + MockProvider + HostedOllamaProvider (T1 repair, T4 env-pinned model) · contract test (TDD §11 parity gate, corpus fixtures; hosted leg skips w/o key) · compose migrate-test one-shot. **Acceptance:** clean `compose up` → 20 papers queryable ✓; `npm test` green incl. contract test (unit 10/10, 1 hosted skip) ✓; devlog session #3 ✓
- **Scope:** expand seed from 2-paper sample map to 20-paper arXiv corpus (TDD §10: real metadata+text, licensed, attribution); `HostedOllamaProvider` + `MockProvider` contract test with fixture papers (TDD §11 provider-parity gate)
- **Acceptance:** `docker compose up` on clean machine → seeded 20-paper corpus queryable via Prisma; `npm run test` green incl. contract test with MockProvider; devlog entry per §4

### WO-002 — P1: upload → parse → extract (honest failure states)
- **Status:** CLOSED 2026-12-03 — PR #4 merged as `280ca37`; **PE review verdict: CLOSED** (see [pe-review-2026-12-03.md](pe-review-2026-12-03.md)). **Delivered:** see devlog session #4 (upload route 401/413/422/403 + happy path; FR-8 FAILED path; D9 extraction enqueue; real-PDF acceptance 39,575-char normalized text). **WO-003 unblocked.**
- **Scope:** `POST /papers` multipart upload (≤50 MB validation, FR-2), `unpdf` parse + `textNormalized` (TDD §7.1), extraction enqueue via job claimer (D9), `parseStatus=FAILED` with user-visible reason (FR-8), anonymous rate limits (NFR-9)
- **Acceptance:** route integration tests (400/413/422 envelope per §6); upload of a real arXiv PDF produces Paper + normalized text; failure path test green; devlog entry

### WO-003 — CRUD API surface + validation envelope *(audit M3)*
- **Status:** CLOSED 2026-12-03 — PR #6 merged as `af1050a`; **PE review verdict: CLOSED with fixes** — findings F1/F2/F4/F5 fixed + regression-tested in the review PR (see [pe-review-2026-12-03.md](pe-review-2026-12-03.md)). **Delivered:** see devlog session #5 (papers GET/DELETE w/ ownership + manual cascade; maps full CRUD + single-query multi-model retrieval func 3.4; claims U/D user-authored only; edges GET + idempotent verify w/ VerificationEvent; billing top-up race-safe via Idempotency-Key + ledger; cursor pagination; 8 new integration tests incl. parallel same-key top-up → one ledger entry). **WO-004 and WO-005 unblocked.**
- **Scope:** TDD §6 routes with real handlers — papers GET/DELETE, maps full CRUD (+MapClaim), claims U/D, edges GET/PATCH-verify, billing stubs (plan field + simulated top-up only, per ROADMAP §2 cut); Zod validation + uniform error envelope `{error:{code,message,fieldErrors?}}` with 400/401/402/403/404/409/422; cursor pagination on lists; `Idempotency-Key` on mutations
- **Acceptance:** route integration tests per TDD §11 (incl. ledger concurrency, idempotent PATCH); `GET /maps/:id` single-query multi-model retrieval (func 3.4); devlog entry

### WO-004 — Workflows W1+W2 UI *(audit M4 — the graded core)*
- **Status:** CLOSED 2026-12-03 — PR #8 merged as `d480a74`; **PE review verdict: CLOSED with fixes** — same findings fixed, e2e 3/3 re-verified (see [pe-review-2026-12-03.md](pe-review-2026-12-03.md)). **Delivered:** see devlog session #6 (extraction orchestrator wired to worker; POST /claims, /maps/[id]/expand, /maps/[id]/export, /session; device-cookie bootstrap in POST /papers; tray in GET /maps/[id]; /upload W1 flow, /maps/new W2 claim-first, canvas with inspector/verify/reject/prune/promote/export + 2s polling; Playwright e2e W1+W2+failure-path 3/3; e2e caught & fixed: stale-UI heuristic caching (no-store), non-deterministic edge order, inspector covering Export link; wo004 integration suite; FK-safe test cleanups). **WO-005 unblocked.**

### WO-005 — Persistence restart demo *(audit M5)*
- **Status:** CLOSED 2026-12-03 — PR #11 merged as `b0fe487`; **PE review verdict: CLOSED** (see [pe-review-2026-12-03.md](pe-review-2026-12-03.md)). **Delivered:** see devlog session #7 (`scripts/demo-restart.sh`: map + user-authored claim via API → `docker compose down` keeping `pgdata` → `up -d postgres` → map, claim, and device identity verified intact; **green twice consecutively**, capture committed as `docs/demo-restart-capture-2026-12-03.txt`; README "Persistence restart demo" section; arrangement divergence for deferred image builds documented in README + script header). **Queue empty — all WOs DONE, backlog clear.**
- **Scope:** scripted demo: create map → `docker compose down` (keep volume) → `up` → records intact; captured as asciinema/script + README section
- **Acceptance:** demo script runs green twice consecutively; README updated; devlog entry

### WO-006 — CI e2e + build job *(follow-up flagged in PR #8)*
- **Status:** CLOSED 2026-12-03 — merged as PR #13; **PE review verdict: CLOSED** (see [pe-review-2026-12-03.md](pe-review-2026-12-03.md)). **Delivered:** Playwright e2e job (own postgres service, chromium install, background worker, artifact upload on failure) + `next build` step in the main CI job.
- **Scope:** close the two CI gaps flagged in PR #8: run the Playwright suite and `next build` on every push/PR
- **Acceptance:** e2e job green on this PR (self-validating); artifacts uploaded on failure

### WO-007 — Hardening follow-ups from PE review *(F3 + rate limit + SSE v2)*
- **Status:** DONE 2026-12-03 — PE-hat directive "fix them now". **Delivered:** `Claim.userId` (migration `20261204120000_claim_user`; claim PATCH/DELETE now 403 unless the caller is the creator — foreign-creator regression test), map-creation rate limit (20/hour/user → 403, mirrors NFR-9 pattern), SSE canvas upgrade: `GET /api/v1/maps/[id]/events` (ownership-checked stream, sha1 change signature, keepalive + heartbeat, `deleted` event on map removal) with `EventSource` client + 2s poll fallback on stream error.
- **Acceptance:** integration **23/23** (+2 regressions) · e2e **3/3** · SSE stream verified live (`event: map` payload) · lint/typecheck/build green.

### WO-008 — Google OAuth sign-in + registration upgrade *(peer request: make "register to continue" real)*
- **Status:** CLOSED 2026-12-04 — PR #18 merged as `95b785f`; **PE review verdict: CLOSED with fixes** — F1 (unverified email accepted), F2 (merge missed VerificationEvent + IdempotencyRecord → spurious post-merge 409 on retries), F3 (dynamic import nit) fixed + regression-tested; pre-queue `1cec5f9` ACCEPTED AS BASELINE (review record: [pe-review-2026-12-04.md](pe-review-2026-12-04.md)). **Delivered:** hand-rolled OIDC Google flow (start/callback/signout; deviation from TDD's Auth.js documented — next-auth v5 doesn't target Next 16), HMAC-signed session cookie (AUTH_SECRET), registration upgrade merge (maps/papers/claims/ledger reassigned, synthetic row retained via mergedIntoUserId), registered users bypass the anon upload cap, SiteHeader sign-in/out + honest authError surfacing, `scripts/e2e-local.sh` CI-parity runner (caught the hosted-vs-mock e2e drift). **Acceptance:** vitest 44/44 (+11) · e2e 5/5 (+2) · lint/typecheck/build green.
- **Scope:** OIDC sign-in with Google (TDD §2: JWT-style signed session, no adapter tables) + **registration upgrade**: signed-in real user claims the device session — synthetic anonymous user's maps/papers/claims/credit ledger reassigned via `mergedIntoUserId`, synthetic row retained (TDD §2 D5). Registered users (`isAnonymous=false`) bypass the anonymous upload cap (NFR-9 message becomes true). Header sign-in/sign-out.
- **Acceptance:** integration tests (callback happy path with mocked Google token+userinfo endpoints: user upserted, anon merged, session cookie honored by `requireUser`, cap bypass; tampered/expired session + state rejected); e2e: sign-in affordance renders; lint/typecheck/build green; devlog entry; README "Enable Google sign-in" with exact console steps.

### WO-009 — Entitlements module: tier matrix + registered 5-paper hosted trial *(D2, FR-31/32; resolves PE F4 note)*
- **Status:** DONE 2026-12-04 — PR #21 merged as `c1fc8bb` (CI green both jobs); PE self-review against the checklist in the same PR — verdict CLOSED (F4 note resolved; interim WebLLM stand-in documented as its own future WO). **Delivered:** entitlements module (tierFor/hostedExtractionAllowed/selectProvider), GRANT-row trial ledger charged on hosted success only, orchestrator subject resolution + provider-override seam, session `trialRemaining` + header badge.
- **Scope:** `src/lib/entitlements/` as the single owner of the PRD §5.1 tier matrix: hosted extraction = paid tiers + registered FREE 5-paper trial (uploads only); anonymous & post-trial = WebLLM (mock stands in for WebLLM until the in-browser pipeline lands — interim, documented); corpus expansion = all tiers (unchanged). Trial consumption rows in `CreditEntry` (kind GRANT, NFR-4), charged on extraction success only. Orchestrator selects provider by paper-owner tier. Session route + header surface trial remaining.
- **Acceptance:** unit matrix tests (all tiers × configured/unconfigured hosted); integration: anonymous extraction writes no GRANT row, registered user's 6th extraction is demoted to the WebLLM stand-in, PRO user never charged a GRANT; vitest + e2e + lint/typecheck/build green; devlog entry.

## DONE / REVIEW / CLOSED

*(All queued WOs CLOSED — PE review 2026-12-03 (WO-001…006) and 2026-12-04 (WO-007, WO-008, pre-queue verdict) — verdicts + findings in [pe-review-2026-12-03.md](pe-review-2026-12-03.md); accepted-as-written follow-ups listed there: Claim.userId ownership, map-creation rate limit, SSE v2. `1cec5f9` predates this queue; treat as pre-queue work pending PE review.)*

---

**Queue maintained by [TPM] · last sync: Run 7, 2026-12-03**
