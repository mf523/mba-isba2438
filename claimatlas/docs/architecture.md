# ClaimAtlas architecture

ClaimAtlas turns one paper (or one of your own claims) into a verifiable map of
supporting and contradicting evidence against a curated arXiv corpus. This page
reflects the code as it stands (see `prisma/schema.prisma`, `src/app/api/`,
`src/lib/`, and `docker-compose.yml`).

## System architecture

```mermaid
flowchart LR
    subgraph browser["Browser"]
        UI["Next.js 16 App Router pages<br/>/ · /upload · /maps/new · /maps/[id]"]
    end

    subgraph webapp["Web container (next start, :3000)"]
        subgraph pages["React client components"]
            Canvas["Canvas parent fetches via props<br/>(MapHeader, ClaimCard, Inspector, Tray)"]
        end
        subgraph api["Route handlers (/api/v1, /api/auth)"]
            HTTP["http envelope<br/>ApiError + parseJsonBody (Zod)<br/>withIdempotency + withLogging"]
            AUTH["identity: device cookie +<br/>signed session + Google OIDC"]
            RT["papers · claims · maps · edges<br/>billing · session · health"]
            SSE["GET /maps/:id/events (SSE)"]
        end
        ORCH["extraction-orchestrator<br/>queues ExtractionJob"]
        PDF["unpdf text extraction"]
    end

    subgraph worker["Worker container (tsx loop)"]
        LOOP["claim → run → heartbeat →<br/>requeue-stale → fail job"]
        HOSTED["Ollama hosted gpt-oss:20b<br/>(JSON-in-prompt + Zod repair)"]
        MOCK["MockProvider stand-in"]
    end

    PG[("PostgreSQL 16<br/>prisma 7 · pgdata volume")]
    UPLOADS[("uploads shared volume")]
    OLLAMA["Ollama Cloud<br/>ollama.com"]
    ARXIV["arXiv (crawl budget,<br/>CrawlJob — stub)"]

    UI --> Canvas
    Canvas -->|"fetch + EventSource"| RT
    Canvas --> SSE
    RT --> HTTP
    RT --> AUTH
    RT --> PG
    RT --> PDF
    PDF --> UPLOADS
    RT --> ORCH
    ORCH --> PG
    LOOP --> PG
    LOOP -->|"tier allows"| HOSTED
    LOOP --> MOCK
    HOSTED <--> OLLAMA
    ARXIV -.-> LOOP
    WEBSTORAGE["localStorage<br/>auto-draft + saved drafts"]:::optional
    UI <--> WEBSTORAGE
```

Request flow highlights:

- **W1 (upload → verify):** the upload page posts multipart form data to
  `POST /api/v1/papers`; the server extracts PDF text (unpdf), normalizes it,
  queues an `ExtractionJob`, and the worker produces claims + candidate edges.
  The user assembles a map from the extracted claims, expands it against the
  corpus, verifies/rejects edges, and exports Markdown.
- **W2 (claim-first):** `POST /api/v1/claims {text}` creates a user-authored
  claim with no paper; the map is created with `rootClaimId` and the corpus is
  matched by expansion. Drafts (auto + saved list) live in browser
  localStorage.
- **Live updates:** `GET /maps/:id/events` pushes `map`/`deleted` SSE events;
  the canvas falls back to 2s polling when the stream closes.
- **Errors** always use the uniform envelope
  `{error: {code, message, fieldErrors?}}` (400/401/402/403/404/409/413/422/501/500)
  via `parseJsonBody` + `handleApiError`; every request logs
  `[api] METHOD /path -> STATUS Xms`.
- **Entitlements** (`src/lib/entitlements`): anonymous and post-trial tiers run
  the mock provider; the 5-paper registered trial and paid plans use hosted
  extraction, charged as `GRANT`/`USAGE` ledger rows, idempotent per key.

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
        int strengthScore "0-100, LLM-scored"
        bool isUserAuthored
    }
    EDGE {
        string id PK
        string claimId FK
        string evidencePaperId FK
        enum relation "SUPPORTS | CONTRADICTS | EXTENDS | BACKGROUND"
        float confidence
        text quote
        enum verifyState "UNREVIEWED | VERIFIED | REJECTED"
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
one replay record per client `Idempotency-Key` per user.)
