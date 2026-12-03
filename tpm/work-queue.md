# Work Queue — TPM → Engineer handoff

**The contract:** this file is the **only** channel by which meeting conclusions/todos reach the engineer (SE-hat session). TPM writes work orders here at meeting close; the engineer session **starts every session by reading this file**, claims work by flipping status, and reports back here + in the devlog. Nothing travels through chat memory or any session's "role-playing" — the repo is the message.

**Statuses:** `OPEN` → `CLAIMED` (engineer edits: claimed-by, session ref) → `DONE` (+PR link) → `REVIEW` (PE gate) → `CLOSED` (TPM verifies at next daily).
**Rules:** one engineer session active per increment (claim = lock) · an order without acceptance criteria is invalid — TPM must fix, not the engineer guess.

---

## OPEN work orders

### WO-001 — P1 remainder: corpus seed + provider contract test
- **Assignee:** SE-hat session · **Increment:** M0.4 (TDD §13) · **Blocked by:** PE review of `1cec5f9` (unpushed)
- **Scope:** expand seed from 2-paper sample map to 20-paper arXiv corpus (TDD §10: real metadata+text, licensed, attribution); `HostedOllamaProvider` + `MockProvider` contract test with fixture papers (TDD §11 provider-parity gate)
- **Acceptance:** `docker compose up` on clean machine → seeded 20-paper corpus queryable via Prisma; `npm run test` green incl. contract test with MockProvider; devlog entry per §4

### WO-002 — P1: upload → parse → extract (honest failure states)
- **Assignee:** SE-hat session · **Increment:** M1.2 first half · **Blocked by:** WO-001
- **Scope:** `POST /papers` multipart upload (≤50 MB validation, FR-2), `unpdf` parse + `textNormalized` (TDD §7.1), extraction enqueue via job claimer (D9), `parseStatus=FAILED` with user-visible reason (FR-8), anonymous rate limits (NFR-9)
- **Acceptance:** route integration tests (400/413/422 envelope per §6); upload of a real arXiv PDF produces Paper + normalized text; failure path test green; devlog entry

## DONE / REVIEW / CLOSED

*(none yet — `1cec5f9` predates this queue; treat as pre-queue work pending PE review)*

---

**Queue maintained by [TPM] · last sync: Run 7, 2026-12-03**
