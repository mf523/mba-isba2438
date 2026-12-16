# TDD — ClaimAtlas *(working name)* — Technical Design Document

> Scope update, 2026-12-15: the in-browser WebLLM model is out of scope. Claim extraction and evidence judging for every user run on the Ollama model `deepseek-v4.1-flash:cloud` through the Ollama server on the host machine, with no API key and no per-tier model placement. Any section below that describes WebLLM, a hosted-model trial or `OLLAMA_API_KEY` is superseded.

**Status:** v1.1 (principal-engineer review folded in) · **Owner:** [you] · **Companions:** [PR-FAQ.md](PR-FAQ.md) (why) · [PRD.md](PRD.md) (what) · [storyboard.html](storyboard.html) (UX)
**Hard constraints:** [tech_arch.md](course_requirements/tech_arch.md) · [func.md](course_requirements/func.md) · [design_arch.md](course_requirements/design_arch.md)

---

## 1. Context & scope

ClaimAtlas turns a claim into a verifiable map of supporting/contradicting evidence across papers (see PRD §1). This TDD specifies the **full-scope implementation** (per PRD v1.1, no MVP cuts) on the course-mandated stack, runnable locally via Docker Compose.

**Scope:** upload/corpus/crawl paper ingestion, hosted + on-device + mock extraction pipeline, relevance-gated argument maps with evidence-linked edges, verify/reject loop, entitlement tiers (anonymous / free-trial / paid via simulated billing), BibTeX/Markdown export, golden-set eval harness.

**Out of scope (documented deviations from PRD):** real payment processing (simulated ledger, §4-D6); multi-tenant deployment hardening; publisher API contracts beyond arXiv (FR-14's other sources are config-gated off).

---

## 2. Mandated stack & constraints

| Layer | Choice (mandated) | Notes |
|---|---|---|
| Framework / UI | Next.js (App Router) + React + TypeScript | Server Components for read paths; client components for canvas/interactive views |
| Server-side | Next.js Route Handlers (`app/api/...`) | All DB access via Prisma; UI never touches PostgreSQL (course req 3.3) |
| ORM / DB | Prisma + PostgreSQL 16 | Migrations checked in; seed script populates corpus (course req 3.2, 3.5) |
| Runtime | Docker Compose: `web`, `worker`, `postgres` (+ `migrate` one-shot) | Postgres uses named volume for persistence (course req 3.5) |
| VCS | Git + GitHub | Trunk-based, PR reviews |
| AI-assisted dev | Viber Coding Agent | Session logs in `docs/ai-devlog/`; prompts for non-trivial modules kept per course policy |
| LLM inference | **Ollama Cloud** (`https://ollama.com/api`) | Remote API, Bearer API key, server-side only (§4-D1) |

---

## 3. System architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (client)"]
    UI["React UI\n(map canvas, inspector)"]
    WLLM["WebLLM runtime\n(WebGPU, on-device)"]
  end
  subgraph NextJS["Next.js server (container 'web')"]
    API["Route Handlers /api/v1/*\n(Zod validation)"]
    AUTH["Auth.js (OIDC)\nGoogle / demo SSO"]
    GATE["Entitlements &\ncredit ledger"]
    PRISMA["Prisma Client"]
  end
  subgraph WORKER["Job runner (container 'worker')"]
    ORCH["Extraction Orchestrator\n(job claimer + heartbeat)"]
    CRAWL["Crawl Service\n(arXiv client, budget)"]
  end
  DB[("PostgreSQL 16\nDocker volume")]
  OLLAMA["Ollama Cloud API\nollama.com/api\n(OLLAMA_API_KEY)"]
  ARXIV["arXiv API\nexport.arxiv.org"]

  UI -->|"REST, SSE"| API
  UI --> WLLM
  API --> AUTH
  API --> GATE --> PRISMA
  API -->|"enqueue jobs"| PRISMA
  ORCH -->|"claim jobs, write progress"| PRISMA
  ORCH -->|"chat completions"| OLLAMA
  CRAWL -->|"paper fetch"| ARXIV
  CRAWL --> ORCH
  CRAWL --> PRISMA
  PRISMA --> DB
```

**Information flow (course req 3.4 / design req):** UI actions hit validated route handlers → handlers authorize via session + entitlements → **route handlers only enqueue jobs**; the `worker` container claims and executes them (D9) → results persist to Postgres → UI reads back via REST/SSE. The canvas is a client component; every mutation round-trips the API.

**PDF parsing:** server-side `unpdf` text extraction at upload; text stored with the Paper record. Uploads are written to a Compose volume (`/data/uploads`), not the DB (bytea avoided deliberately — D8).

---

## 4. Key decisions & alternatives (ADR-style)

**D1 — LLM integration via provider abstraction.**
`ExtractionProvider` interface with three implementations: `HostedOllamaProvider` (Ollama Cloud `/api/chat`, Bearer key from `OLLAMA_API_KEY`, default model `gpt-oss:120b` per PRD §7.1), `WebLlmProvider` (runs **in the browser** via `@mlc-ai/web-llm`; results POST back to the API — the server never needs a key for free work), `MockProvider` (deterministic fixture output for tests and offline demo).
*Alternative rejected:* local Ollama container in Compose — GB-scale model pulls and CPU-only laptops make every demo a gamble; cloud key + WebLLM + mock covers paid, free, and offline.
*Critical constraint:* **Ollama Cloud models do not support structured outputs** (docs, Dec 2026). Extraction therefore uses JSON-in-prompt + strict Zod parse + one repair round-trip on parse failure + fallback to `MockProvider` in dev only (never silently in prod).

**D2 — Entitlements enforced server-side, matrix-driven.**
One `Entitlements` module owns the tier matrix (PRD §5.1, updated per PRD review Q2): hosted extraction = paid tiers *and* the registered 5-paper trial (uploads only); **reference download/crawl = paid only, no exceptions**; corpus expansion allowed for all tiers; WebLLM = anonymous + post-trial free. Providers and the crawl service check entitlements at call time; the UI's disabled states are cosmetic only.

**D3 — Corpus as a first-class source; crawl = arXiv only (v1).**
A seeded corpus of ~20 real CS papers (arXiv metadata + full text) lives in Postgres. Non-paid tiers "expand" maps exclusively against the corpus (no network, no download — per PRD review Q2 decision). Paid crawl fetches real PDFs from the arXiv API, budget-capped at 50 papers/crawl (PRD FR-16 + review item 3), deduplicated by arXiv ID.
*Alternative rejected:* generic web crawler — ToS exposure for zero course value; arXiv API is clean and rate-limit friendly.

**D4 — Map assembly is SSE, not WebSockets.**
Crawl/extraction progress streams to the map canvas via Server-Sent Events from a route handler (`/api/v1/crawls/:id/events`). SSE is one-way, survives Next.js route handlers without extra infra, and matches the one-directional "watch it build" UX (storyboard frames 3/6).
**Replay semantics:** progress events are *derived, not logged* — on (re)connect the stream sends a catch-up snapshot built from `CrawlJob` + Paper/Edge state, then live deltas; `Last-Event-ID` is honored by re-snapshotting, not by event replay. Heartbeat comment every 15s; `X-Accel-Buffering: no` and flushed headers to survive proxy buffering.

**D5 — Auth: email + 6-digit login PIN (magic code); OAuth/OpenID disabled.** *(ADR addendum 2026-12-03: replaces the original OIDC decision; Google OAuth implementation removed.)*
Sign-up/sign-in = email address → server generates a 6-digit PIN, emails it, user enters it to complete registration/login. **PIN security rules:** hashed at rest (same one-way hashing as passwords), 10-minute expiry, single-use, max 5 attempts per code, 60-second resend cooldown, per-email + per-IP rate limits (NFR-9). Sessions are JWTs (no adapter tables — documented trade-off). Anonymous identity remains a synthetic `User` row with `isAnonymous=true` keyed by a signed device-cookie; **registration upgrade merges device-owned maps into the account** (verified by matching the emailed address).
**Email delivery:** a **Mailpit container in Compose** catches all mail locally (no external SMTP in the demo path — deliverability is a demo-flake risk we refuse); `SMTP_URL` env points at real SMTP only in deployment. A `Mailer` interface separates PIN generation/sending from transport; in `MOCK` mode the PIN is logged server-side instead of emailed.
*Alternatives rejected:* Google OAuth (already shipped, removed) — external IdP dependency, requires presenters to have accounts, flake risk in graded demos; university SSO was a mock story anyway.

**D6 — Payments: simulated billing with a real ledger; balance integrity is transactional.**
Full pay-as-you-go flow: plans, checkout page, `CreditEntry` ledger (TOPUP/USAGE/GRANT), prepayment-before-compute (FR-33, PRD §7.1). A `PaymentGateway` interface with a `SimulatedGateway` impl (no card data ever collected or stored); swapping in Stripe is an adapter away but out of scope.
**Concurrency rules:** every deduction runs in a transaction that locks the user row (`SELECT … FOR UPDATE`), re-checks balance, writes the ledger entry with `balanceAfter`, then commits; USAGE entries carry an **idempotency key** (`jobId:step`) so worker retries can never double-charge. `User.creditBalance` is a read cache of the ledger, updated only inside that transaction.
*Alternative rejected:* Stripe test mode — still introduces card-form compliance surface with no grading value.

**D7 — Relevance gate & confidence (PRD FR-18/18a).**
Stage-2 pass classifies each candidate citation as `SUPPORTS | CONTRADICTS | EXTENDS | BACKGROUND` **only when a verifiable quote can be attached**; no quote ⇒ the reference is forcibly `BACKGROUND` with an explanation string. **Quote verification is normalization-aware:** both paper text and the model's quote are normalized (Unicode NFC, de-hyphenation, whitespace collapse) before the substring check — raw verbatim matching false-negatives on PDF line breaks and ligatures. **Confidence is single-run:** quote-similarity score + gate-threshold margin map to high/med/low (FR-19/22) — two-sample agreement was rejected as ~2× LLM cost against PRD §7.1 economics for marginal signal. User verify/reject overrides are stored as state; re-extraction preserves them (see D10).

**D8 — Files on a volume, not in Postgres.**
Uploads and crawled PDFs live under the `web` container's `/data/uploads` named volume with a `storagePath` on Paper. Postgres keeps metadata + extracted text. Backup/restore story stays DB-only; files are reproducible from arXiv for crawled papers.

**D9 — Long-running work runs in a dedicated worker, DB-claimed.**
Route handlers **enqueue**; a `worker` container (same repo, `tsx` entry, shares Prisma client) claims jobs atomically — `UPDATE jobs SET status='RUNNING', claimedBy, claimedAt WHERE id=? AND status='QUEUED'` — with a heartbeat column; stale claims (no heartbeat >60s) are re-queued. A partial unique index (one `QUEUED/RUNNING` job per map) makes double-crawl races impossible. Extraction passes are individual claimable job steps, so a crash mid-crawl resumes at the paper boundary, not from zero.
*Alternative rejected:* in-process async tasks in `web` — die on restart, no retry story, uncontrolled concurrency (Next.js makes no durability promises for request-scoped continuations).

**D10 — Re-extraction is edge-stable.**
Re-running extraction on a paper replaces `Claim`s but matches new `Edge`s onto old ones by the natural key `(claimText-similarity, evidencePaperId)`; preserved edges keep `verifyState` and `gateExplanation` (D7's "overrides survive"), unmatched old edges are soft-deleted. Never cascades away user verification silently.

---

## 5. Data model (Prisma / PostgreSQL)

```mermaid
erDiagram
  User ||--o{ Map : owns
  User ||--o{ CreditEntry : has
  User ||--o{ VerificationEvent : performs
  Map ||--o{ MapClaim : contains
  Claim ||--o{ MapClaim : "included in"
  Claim }o--|| Paper : "extracted from"
  Edge }o--|| Claim : "about claim"
  Edge }o--|| Paper : "evidence from"
  Map ||--o{ CrawlJob : runs
  Paper ||--o{ Paper : "cites / deduped-by"
```

Core models (full schema in `prisma/schema.prisma`, ≥3-course-req satisfied many times over, every relation used by a workflow):

| Model | Key fields | Relationships & purpose |
|---|---|---|
| `User` | id, email (unique, nullable for anonymous), plan (`FREE`/`PAYG`/`PRO`), creditBalance, **isAnonymous**, mergedIntoUserId? | owns maps; anonymous = synthetic row per device (D5) |
| `Paper` | id, source (`UPLOAD`/`CORPUS`/`CRAWL`), arxivId (unique in composite with source — Prisma lacks partial indexes, so uniqueness is `@@unique([source, arxivId])` + app-level check), title, fullText, storagePath, parseStatus | the node-level entity |
| `Claim` | id, paperId (nullable for user-authored), text, strengthScore, **isUserAuthored** | user's claim is a Claim with `isUserAuthored=true` (PRD review item 1) |
| `Edge` | id, claimId, evidencePaperId, relation, confidence, quote, quoteNormalized, pageRef, verifyState, gateExplanation, **`@@unique([claimId, evidencePaperId])`** | the product's core entity |
| `Map` | id, ownerId, title, rootClaimId, createdAt | workspace artifact — **budget is *not* stored here**; it's job-scoped (D9) |
| `MapClaim` | mapId, claimId, position, **`@@unique([mapId, claimId])`** | which claims a map includes |
| `CrawlJob` | id, mapId, status, **budget (single source of truth, default from entitlements at enqueue)**, papersDone, papersFailed, claimedBy, claimedAt, heartbeatAt, partial-unique: one active job per map | budget enforcement + SSE progress source (D4/D9) |
| `CreditEntry` | id, userId, kind, amountCents, balanceAfter, **idempotencyKey (unique)** | simulated billing ledger (D6) |
| `LoginCode` | id, email, codeHash, expiresAt, attempts, usedAt | email+PIN auth state (D5); single-use, attempt-capped |
| `VerificationEvent` | id, edgeId, userId, action, createdAt | live-eval feed for the north-star metric (PRD §3); one row per state transition (PATCH is idempotent) |

---

## 6. API surface (all under `/api/v1`, Zod-validated, uniform error envelope)

Errors return `{ error: { code, message, fieldErrors? } }` with proper status codes (400/401/402/403/404/409/422) — course req 3.6. Invalid input never reaches Prisma; related-record integrity is enforced in transactions.

| Method & path | Purpose | CRUD / req mapping |
|---|---|---|
| `POST /papers` (multipart upload) · `GET /papers` · `GET /papers/:id` · `DELETE /papers/:id` | Upload (parse→Paper), list, inspect, delete | **C/R/D** on Paper |
| `POST /papers/:id/extract` | Kick extraction (orchestrator; provider per entitlements) | C (Claim/Edge) |
| `PATCH /claims/:id` · `DELETE /claims/:id` | Edit user-authored claim / remove | **U/D** on Claim |
| `POST /maps` · `GET /maps` · `GET /maps/:id` · `PATCH /maps/:id` · `DELETE /maps/:id` | Map lifecycle incl. claim selection (MapClaim) | full **CRUD** on Map |
| `POST /maps/:id/crawl` | Start crawl job (entitlement check: paid ⇒ arXiv download; free/anon ⇒ corpus-only) | C on CrawlJob |
| `GET /crawls/:id/events` (SSE) | Assembly progress stream (D4) | R (stream) |
| `GET /edges/:id` · `PATCH /edges/:id/verify` `{action: VERIFIED\|REJECTED}` | Edge inspector read; verify/reject loop | **R/U** on Edge + C on VerificationEvent |
| `GET /maps/:id/export?format=bibtex\|markdown` | Export, filtered to verified/high-confidence | R (derived) |
| `POST /billing/checkout` `{plan}` · `GET /billing/ledger` · `POST /billing/topup` | Simulated payment + ledger; **prepay-before-compute** (D6) | **C/R** on CreditEntry, **U** on User.plan/balance |

List endpoints (`GET /papers`, `GET /maps`) take `?cursor=&limit=` (Prisma cursor pagination, default 20) — explicitly in scope, not omitted by accident. All mutating endpoints accept an optional `Idempotency-Key` header honored for 24h.

The **retrieve-related-data** requirement (course req 3.4: "≥1 workflow retrieves and displays related data from multiple models") is satisfied by `GET /maps/:id` — one query plan (via Prisma `include`) returns Map → MapClaims → Claims → Edges → evidence Papers → per-edge VerificationEvents, rendered by the workspace and inspector.

## 7. Core algorithms

**7.1 Extraction pipeline (per paper).**
(1) `unpdf` → text, section-split; **normalize once, store `textNormalized`** (Unicode NFC, de-hyphenation, whitespace collapse). (2) *Claim pass* — one chat completion: "extract declarative claims with supporting sentences"; output JSON → Zod `ClaimsSchema`. (3) *Reference pass* — resolve bibliography to arXiv IDs. (4) *Relation gate* (D7): for each (claim, reference-with-text) pair, a completion returning `{relation, quote, pageRef, explanation}`; the quote must survive **normalized** substring match (D7), else the pair is downgraded to `BACKGROUND` (FR-18a auditable-by-construction). (5) Confidence from quote-similarity + gate-threshold margin, single run (D7).
Parse failures and provider errors mark `Paper.parseStatus=FAILED` with a user-visible reason — the FR-8 guarantee; nothing is silently dropped. Re-extraction follows D10 (edge-stable).

**7.2 Crawl frontier.** BFS from the seed's cited arXiv IDs; budget = `CrawlJob.budget` (max 50, set at enqueue from entitlements); visited-set dedup by arXiv ID; per-paper failure → `CrawlJob.papersFailed` + failed node (storyboard frame 6); **pause/resume** via job claim/heartbeat (D9); entitlement `CORPUS_ONLY` swaps the frontier source from arXiv to the corpus table (D3).

**7.3 Eval harness.** `eval/golden/*.json` — 25 hand-labeled claim–edge pairs (v0, per PRD §6 scaled to scope); `npm run eval` replays them through the active provider, asserts relation + quote-substring correctness, **blocks CI** on precision drop <95%. `VerificationEvent`s are exported weekly as eval extensions.

**7.4 BibTeX export.** Edge filter `verifyState=VERIFIED ∨ confidence=HIGH` → distinct papers → BibTeX with arXiv eprint fields (FR-29).

## 8. Workflows (course req 3.4)

- **W1 — Paper-to-verified-map:** upload paper → extraction (provider per tier) → claim pick (auto-top-3, override) → corpus expansion (free) or arXiv crawl (paid) → map assembles via SSE → user opens edge inspector → verifies/rejects edges → exports BibTeX/Markdown. *Touches:* UI → 6 route groups → Prisma → Paper/Claim/Edge/Map/CrawlJob/CreditEntry/VerificationEvent.
- **W2 — Claim-first map:** user types their own claim (frame 2) → corpus-expanded map with the user claim as root → prune + promote-from-tray edits → export lit-review scaffold. *Demonstrates user-authored Claim path + related-data retrieval.*

## 9. NFR implementation mapping (PRD §5)

| NFR | Implementation |
|---|---|
| NFR-1 accuracy | §7.1 gate + §7.3 CI eval bar ≥95% |
| NFR-2 performance | SSE streaming; canvas interaction is client-side only (100ms budget is render-local); extraction is async by design |
| NFR-3 privacy | `OLLAMA_API_KEY` server-only (docs mandate); paper text sent to Ollama Cloud only for paid/trial users (their data policy: no training/logging); anonymous = WebLLM = on-device; deletes cascade maps/edges |
| NFR-4 sustainability | 5-paper trial cap rows in `CreditEntry` (GRANT); WebLLM offloads free compute |
| NFR-5 reliability | CrawlJob resumable via worker heartbeat/requeue (D9); Prisma transactions on multi-table writes; autosave = PATCH debounce ≤30s with optimistic concurrency (updatedAt CAS on Edge/Map) |
| NFR-6 legal | arXiv API ToS-clean; PDFs cached on volume, never redistributed (D3/D8); corpus text redistributed under arXiv license terms with attribution in the repo |
| NFR-7 a11y | line-style confidence semantics (solid/dashed/dotted/double) independent of color; canvas has keyboard-accessible edge list fallback |
| NFR-8 student data | simulated billing collects no PII beyond IdP email; B2B compliance deferred post-course (documented) |
| NFR-9 abuse control | per-device/IP rate limits (anonymous: 3 uploads/hour, 60 hosted-extract calls/day); anonymous CPU cost is bounded because extraction runs on-device, but hosted *parse* is rate-limited |

## 10. Repo layout, env, compose

```
src/app/(routes)        # UI (server + client components)
src/app/api/v1/         # route handlers (papers, maps, edges, crawls, billing, auth) — enqueue only
src/lib/extraction/     # ExtractionProvider + hosted/webllm/mock impls
src/lib/crawl/          # arXiv client, frontier, budget
src/lib/entitlements/   # tier matrix (D2)
src/lib/billing/        # SimulatedGateway, ledger
src/worker.ts           # job claimer/runner entry (D9)
src/lib/jobs/           # claim/heartbeat/requeue primitives
tests/unit|integration/ # vitest (+ compose test profile)
e2e/                    # Playwright: W1, W2, failure path
prisma/                 # schema.prisma, migrations/, seed.ts (corpus + demo user + sample map)
eval/golden/            # labeled pairs, eval runner
docker-compose.yml      # web :3000, worker, postgres:16 (volume pgdata), migrate (one-shot), test profile
```

**Env:** `DATABASE_URL` · `OLLAMA_API_KEY` (server-only, never `NEXT_PUBLIC_`) · `AUTH_SECRET` · `SMTP_URL` (optional; Mailpit default in dev) · `STORAGE_PATH=/data/uploads`. *(Removed: `AUTH_GOOGLE_ID/SECRET`.)*
**Seed (course req 3.2):** 20 corpus papers (real arXiv metadata+text, licensed for redistribution with attribution), demo user with PRO plan + credits, one pre-built sample map (= FR-17a sample map).
**Compose:** `postgres` (`pg_isready` healthcheck, `pgdata` volume) → `migrate` (one-shot, `prisma migrate deploy` + seed) → `web` (Next standalone, `/api/health` healthcheck) → `worker` (same image, `tsx src/worker.ts` entry, shares the volume mount for `/data/uploads`) → `mailpit` (SMTP catcher, UI at `:8025`).

## 11. Testing strategy

| Layer | Tooling | Coverage |
|---|---|---|
| Unit | `vitest` | entitlement matrix (D2 — every tier × action), quote normalization, confidence mapping, BibTeX filter |
| Provider contract | `vitest` + fixtures | Mock and Hosted providers must produce Zod-valid output for the same fixture papers — parity gate for T1 |
| Route integration | `vitest` + Prisma against a compose test profile (`docker compose --profile test up postgres-test`) | CRUD on every model, error envelope statuses (400/401/402/403/409), credit-ledger concurrency test (parallel deductions never negative), idempotent PATCH verify |
| E2E | Playwright | W1 and W2 happy paths + one failure path (parse-failed node visible, retry works) — the course req 3.4 workflows as executable tests |
| Eval | `npm run eval` | Golden set vs **MockProvider in CI** (no API key in CI — split per review); hosted eval runs manually/nightly with the key |

## 12. Risks & open questions (technical)

| # | Item | Mitigation |
|---|---|---|
| T1 | Ollama Cloud: no structured outputs → brittle JSON parse | Zod + one repair round-trip + schema-versioned prompts; provider-contract tests (§11); eval catches regressions |
| T2 | WebLLM first-run = multi-GB WebGPU download (Safari/Firefox patchy) | size/time disclosure UX; browser support matrix; MOCK provider for demos (D1) |
| T2a | WebGPU/SharedArrayBuffer needs cross-origin isolation (`COOP`/`COEP` headers) — WebLLM may conflict with Next.js asset loading | headers middleware + local verification early in M3; WebLLM stays optional |
| T3 | arXiv API rate limits slow paid crawls in demo | budget pacing + corpus fallback (D3) |
| T4 | Ollama Cloud model deprecations | model name pinned in config, not code |
| T5 | PDF text extraction quality on two-column CS papers | unpdf + section heuristics; FAILED state is honest (FR-8) |
| T6 | Edge-stable re-extraction (D10) matching by claim-text similarity can mis-bind | conservative threshold: unmatched old edges soft-delete rather than guess; VerificationEvent history preserved |
| ~~Q~~ | ~~Demo SSO provider (Keycloak vs mocked OIDC)~~ | **OBSOLETE** — D5 superseded by email+PIN (ADR addendum, 2026-12-03) |

## 13. Milestone → code mapping (course timeline)

| PRD milestone | Ships in code |
|---|---|
| M0 WoZ | Mock provider + seeded corpus + static render of `GET /maps/:id` |
| M1 alpha | Auth (D5), upload+extract (W1 front half), workspace + verify/reject, golden-set CI |
| M2 beta | Entitlement matrix (D2), simulated billing (D6), corpus/arXiv crawl + SSE (D4), exports |
| M3 GA | WebLLM provider, registration-upgrade merge, eval export, polish per storyboard v2 |
