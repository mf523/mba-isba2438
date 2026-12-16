# ClaimAtlas architecture

ClaimAtlas turns one paper (or one of your own claims) into a verifiable map of
supporting and contradicting evidence against a curated arXiv corpus. This page
reflects the code as it stands — see `prisma/schema.prisma`, `src/app/api/`,
`src/lib/`, and `docker-compose.yml`.

## Who the users are

- **Researchers and students** writing a literature review: upload a paper,
  check its extracted claims against the corpus, verify or reject each evidence
  link, and export a Markdown scaffold.
- **Hypothesis-first users**: state a claim of their own (no paper needed) and
  get the corpus evidence for and against it.
- **Anonymous visitors** (device cookie, capped at 3 uploads/hour) and
  **registered users** (email & password sign-up, no
  upload cap); every verification is attributed to the reviewing user.

## Components and responsibilities

| Component | Runs | Responsible for | Not responsible for |
|---|---|---|---|
| Browser UI | React (Next.js App Router) | pages `/`, `/upload`, `/maps/new`, `/maps/[id]`; prop-driven map components; draft + saved-draft lists in `localStorage`; calling the API and the SSE stream | direct DB access; secrets |
| Web container | `next start` (:3000) | all HTTP: route handlers under `/api/v1` + `/api/auth`; PDF text extraction (unpdf, in-memory); uniform error envelope, validation, idempotency, rate limits, request logs; **creating evidence links** (map expansion matches claims against the corpus and writes `Edge` rows); SSE updates; queuing extraction jobs | running LLM extraction; PDF file storage |
| Worker container | `tsx src/worker.ts` loop | claiming `ExtractionJob` rows (lease + heartbeat), running **claim extraction** via the orchestrator: the local Ollama server (`deepseek-v4.1-flash:cloud`, `think: "max"`, JSON-in-prompt + one repair round-trip; the worker heartbeats the job lease during the call and the HTTP request gets a 10-minute ceiling, so long thinking can neither time out nor lose the job) or a deterministic sentence-split fallback; every expand also has the model **judge each evidence link** SUPPORTS / CONTRADICTS / UNRELATED and unrelated links are dropped; when no model is reachable, keyword matches are only labeled RELATED, never SUPPORTS; writing claims | creating evidence links; crawling arXiv (no handler — a queued `CrawlJob` fails honestly); HTTP serving |
| PostgreSQL 16 | container + `pgdata` volume | all persistence (11 Prisma models), unique keys, indexes | — |
| Ollama (this machine) | `127.0.0.1:11434` (`host.docker.internal:11434` from containers) | `deepseek-v4.1-flash:cloud` with `think: "max"` — claim extraction and evidence-link judging; no API key; unreachable ⇒ sentence-split fallback labels keyword matches RELATED | anything else — called only by the worker |

The compose file also defines a shared `uploads` volume; current code never
writes files to it (PDF text is extracted in-memory and stored in the
database), so it is not part of the data flow.

## System architecture

```mermaid
flowchart LR
    subgraph browser["Browser"]
        UI["Next.js 16 App Router pages<br/>/ · /upload · /maps/new · /maps/[id]"]
        STORE["localStorage<br/>auto-draft + saved drafts"]
    end

    subgraph web["Web container (next start, :3000)"]
        RT["Route handlers /api/v1 · /api/auth<br/>http envelope: ApiError + parseJsonBody (Zod)<br/>withIdempotency · rate limits · withLogging"]
        AUTH["identity: device cookie,<br/>signed session,<br/>email + password (scrypt)"]
        PDF["unpdf text extraction (in-memory)"]
        EXPAND["map expansion:<br/>match claims ↔ corpus, write Edge rows"]
        SSE["GET /maps/:id/events (SSE)"]
    end

    subgraph worker["Worker container (tsx loop)"]
        LOOP["claim job → run → heartbeat<br/>→ requeue-stale → fail"]
        ORCH["extraction orchestrator<br/>(runExtractionJob)"]
        HOSTED["Local Ollama deepseek-v4.1-flash:cloud<br/>think max — extract + judge evidence"]
        MOCK["MockProvider stand-in"]
    end

    PG[("PostgreSQL 16<br/>11 models · pgdata volume")]
    OLLAMA["Ollama on this machine<br/>127.0.0.1:11434"]

    UI <--> STORE
    UI -->|"fetch + EventSource"| RT
    UI --> SSE
    RT --> AUTH
    RT --> PDF
    RT --> EXPAND
    RT -->|"read/write"| PG
    PDF -->|"text → Paper rows"| PG
    EXPAND -->|"Edge rows"| PG
    RT -->|"queue ExtractionJob"| PG
    LOOP -->|"claim + heartbeat"| PG
    ORCH -->|"Claim rows"| PG
    LOOP --- ORCH
    ORCH --> HOSTED
    ORCH --> MOCK
    HOSTED <--> OLLAMA
    SSE -->|"map/deleted events + 2s poll fallback"| UI
```

### How a request travels (POST /api/v1/maps — create a map)

1. The map page's parent component calls `api("/api/v1/maps", {method: "POST", body})`
   — a thin `fetch` wrapper carrying the device/session cookies.
2. Next.js routes the request to the handler in `src/app/api/v1/maps/route.ts`;
   `withLogging` notes the arrival time.
3. `requireUser` resolves the caller: the signed session cookie (registered
   user) or, failing that, the device cookie → the anonymous `User` row
   (created on first visit).
4. `parseJsonBody` parses the body with the Zod schema — malformed JSON →
   `400`, schema miss → `422` with `fieldErrors`; a per-user rate-limit check
   (20 maps/hour) follows.
5. `withIdempotency` looks up the `Idempotency-Key`: a seen key replays the
   stored `IdempotencyRecord` response instead of re-executing.
6. Prisma validates the `rootClaimId`, then inserts the `Map` plus its
   `MapClaim` rows in one call and returns the created row.
7. The handler wraps the result as `{map}` with status **201**;
   `withLogging` emits `[api] POST /api/v1/maps -> 201 Xms`.
8. The client receives the JSON envelope, refreshes its state, and the map
   canvas re-renders; concurrent viewers see the change via the SSE stream or
   the 2-second poll fallback.

Error path: any thrown `ApiError` (or stray `ZodError`, or known Prisma
error — P2002/P2003/P2025) is converted by `handleApiError` into the uniform
envelope `{error: {code, message, fieldErrors?}}`; anything unknown logs and
returns `500 INTERNAL`.

## Entity relationship diagram

```mermaid
erDiagram
    USER ||--o{ MAP : owns
    USER ||--o{ PAPER : uploads
    USER ||--o{ CLAIM : authors
    USER ||--o{ CREDIT_ENTRY : "ledger"
    USER ||--o{ VERIFICATION_EVENT : acts
    USER |o--o{ USER : "merges into (mergedIntoUserId)"
    PAPER ||--o{ CLAIM : "extracted from"
    PAPER ||--o{ EDGE : "cited as evidence"
    PAPER ||--o{ EXTRACTION_JOB : "has"
    PAPER |o--o{ PAPER : "references"
    CLAIM ||--o{ EDGE : "supported by"
    CLAIM ||--o{ MAP_CLAIM : "placed on"
    CLAIM |o--o{ MAP : "roots"
    MAP ||--o{ MAP_CLAIM : "contains"
    MAP ||--o{ CRAWL_JOB : "requests"
    EDGE ||--o{ VERIFICATION_EVENT : "verified/rejected"

    USER {
        string id PK
        string email UK "nullable — anonymous users"
        string passwordHash "null for anonymous users"
        enum plan "FREE | PAYG | PRO"
        int creditBalance
        bool isAnonymous
        string mergedIntoUserId FK "anon → registered merge"
    }
    PAPER {
        string id PK
        enum source "UPLOAD | CORPUS | CRAWL"
        string arxivId "unique per source"
        string ownerId FK "null for corpus"
        string title
        text fullText
        text textNormalized
        enum parseStatus "PENDING | OK | FAILED"
    }
    CLAIM {
        string id PK
        string paperId FK "null = user-authored"
        string userId FK
        text text
        int strengthScore "nullable — null with the Ollama model"
        bool isUserAuthored
        enum extractionMethod "MODEL | SENTENCE"
    }
    EDGE {
        string id PK
        string claimId FK
        string evidencePaperId FK
        enum relation "SUPPORTS | CONTRADICTS | EXTENDS | BACKGROUND"
        float confidence
        text quote
        enum verifyState "UNREVIEWED | VERIFIED | REJECTED"
        bool judgedByModel
        datetime deletedAt "soft delete"
    }
    MAP {
        string id PK
        string ownerId FK
        string title
        string rootClaimId FK
    }
    MAP_CLAIM {
        string mapId PK "FK → Map · part of unique (mapId, claimId)"
        string claimId "FK → Claim"
        int position
    }
    CRAWL_JOB {
        string id PK
        string mapId FK
        enum status "QUEUED | RUNNING | DONE | FAILED | CANCELLED"
        int budget
        string claimedBy "worker lease"
        datetime heartbeatAt
    }
    EXTRACTION_JOB {
        string id PK
        string paperId FK
        enum status "QUEUED | RUNNING | DONE | FAILED | CANCELLED"
        string claimedBy "worker lease"
        datetime heartbeatAt
    }
    CREDIT_ENTRY {
        string id PK
        string userId FK
        enum kind "TOPUP | USAGE | GRANT"
        int amountCents
        int balanceAfter
        string idempotencyKey UK
    }
    VERIFICATION_EVENT {
        string id PK
        string edgeId FK
        string userId FK
        enum action "VERIFIED | REJECTED"
    }
    IDEMPOTENCY_RECORD {
        string id PK
        string key UK
        string userId FK
        string method
        string path
        int status
        text responseBody
        datetime expiresAt
    }
```

(11 Prisma models, `prisma/schema.prisma`. `IdempotencyRecord` is standalone —
one replay record per client `Idempotency-Key` per user. `CrawlJob` and the
`CRAWL` paper source exist in the schema for the planned budget-capped crawl;
no crawler runs today.)
