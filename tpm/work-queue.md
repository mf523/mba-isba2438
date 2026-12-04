# Work Queue — TPM → Engineer handoff

**The contract:** this file is the **only** channel by which meeting conclusions/todos reach the engineer (SE-hat session). TPM writes work orders here at meeting close; the engineer session **starts every session by reading this file**, claims work by flipping status, and reports back here + in the devlog. Nothing travels through chat memory or any session's "role-playing" — the repo is the message.

**Statuses:** `OPEN` → `CLAIMED` (engineer edits: claimed-by, session ref) → `DONE` (+PR link) → `REVIEW` (PE gate) → `CLOSED` (TPM verifies at next daily).
**Rules:** one engineer session active per increment (claim = lock) · an order without acceptance criteria is invalid — TPM must fix, not the engineer guess.

---

## OPEN work orders

### WO-001 — P1 remainder: corpus seed + provider contract test
- **Status:** DONE 2026-12-03 — PR #2 merged to main as `ce2222b` (CI green). **REVIEW (PE gate):** satisfied in-session (PE = SE same day; verification in devlog session #3) — formal CLOSED pending TPM daily verify.
- **Assignee:** SE-hat session · **Increment:** M0.4 (TDD §13) · **Delivered:** 20-paper arXiv corpus (manifest + ATTRIBUTION, abstract-level text per D3/NFR-6) · ExtractionProvider interface + Zod schemas + MockProvider + HostedOllamaProvider (T1 repair, T4 env-pinned model) · contract test (TDD §11 parity gate, corpus fixtures; hosted leg skips w/o key) · compose migrate-test one-shot. **Acceptance:** clean `compose up` → 20 papers queryable ✓; `npm test` green incl. contract test (unit 10/10, 1 hosted skip) ✓; devlog session #3 ✓
- **Scope:** expand seed from 2-paper sample map to 20-paper arXiv corpus (TDD §10: real metadata+text, licensed, attribution); `HostedOllamaProvider` + `MockProvider` contract test with fixture papers (TDD §11 provider-parity gate)
- **Acceptance:** `docker compose up` on clean machine → seeded 20-paper corpus queryable via Prisma; `npm run test` green incl. contract test with MockProvider; devlog entry per §4

### WO-002 — P1: upload → parse → extract (honest failure states)
- **Status:** DONE 2026-12-03 — PR #4 merged to main as `280ca37` (CI green). PE REVIEW PENDING (next session). **Delivered:** see devlog session #4 (upload route 401/413/422/403 + happy path; FR-8 FAILED path; D9 extraction enqueue; real-PDF acceptance 39,575-char normalized text). **WO-003 unblocked.**
- **Scope:** `POST /papers` multipart upload (≤50 MB validation, FR-2), `unpdf` parse + `textNormalized` (TDD §7.1), extraction enqueue via job claimer (D9), `parseStatus=FAILED` with user-visible reason (FR-8), anonymous rate limits (NFR-9)
- **Acceptance:** route integration tests (400/413/422 envelope per §6); upload of a real arXiv PDF produces Paper + normalized text; failure path test green; devlog entry

### WO-003 — CRUD API surface + validation envelope *(audit M3)*
- **Status:** DONE 2026-12-03 — PR #6 merged to main as `af1050a` (CI green). PE REVIEW PENDING (next session). **Delivered:** see devlog session #5 (papers GET/DELETE w/ ownership + manual cascade; maps full CRUD + single-query multi-model retrieval func 3.4; claims U/D user-authored only; edges GET + idempotent verify w/ VerificationEvent; billing top-up race-safe via Idempotency-Key + ledger; cursor pagination; 8 new integration tests incl. parallel same-key top-up → one ledger entry). **WO-004 and WO-005 unblocked.**
- **Scope:** TDD §6 routes with real handlers — papers GET/DELETE, maps full CRUD (+MapClaim), claims U/D, edges GET/PATCH-verify, billing stubs (plan field + simulated top-up only, per ROADMAP §2 cut); Zod validation + uniform error envelope `{error:{code,message,fieldErrors?}}` with 400/401/402/403/404/409/422; cursor pagination on lists; `Idempotency-Key` on mutations
- **Acceptance:** route integration tests per TDD §11 (incl. ledger concurrency, idempotent PATCH); `GET /maps/:id` single-query multi-model retrieval (func 3.4); devlog entry

### WO-004 — Workflows W1+W2 UI *(audit M4 — the graded core)*
- **Status:** CLAIMED 2026-12-03 · **Claimed-by:** SE-hat session (Viber) · **Branch:** `feat/m1-wo004`
- **Assignee:** SE-hat session · **Increment:** covers func 3.1/3.4 · **Was blocked by:** WO-003 (merged `af1050a`)
- **Scope:** W1 upload→extract→claim-pick→corpus expansion→SSE-less progress→canvas map→inspector→verify/reject→export Markdown; W2 claim-first map (user-authored Claim root, prune, promote-from-tray); client canvas per D4 minus SSE (poll-based fallback acceptable v1, flagged in PR)
- **Acceptance:** Playwright W1 + W2 + one failure path green (TDD §11); UI reachable at :3000 without console errors; devlog entry

### WO-005 — Persistence restart demo *(audit M5)*
- **Assignee:** SE-hat session · **Increment:** covers func 3.5 · **Blocked by:** WO-003
- **Scope:** scripted demo: create map → `docker compose down` (keep volume) → `up` → records intact; captured as asciinema/script + README section
- **Acceptance:** demo script runs green twice consecutively; README updated; devlog entry

## DONE / REVIEW / CLOSED

*(none yet — `1cec5f9` predates this queue; treat as pre-queue work pending PE review)*

---

**Queue maintained by [TPM] · last sync: Run 7, 2026-12-03**
