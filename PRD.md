# PRD — ClaimAtlas *(working name)*

> Lite version, 2026-12-20: ClaimAtlas Lite, a browser-only edition that runs over the user's own papers with an in-browser model, is specified in [pm/lite-prd.md](pm/lite-prd.md). The scope update below still applies to this full version.
>
> Scope update, 2026-12-15: the in-browser WebLLM model is out of scope. Claim extraction and evidence judging for every user run on the Ollama model `deepseek-v4.1-flash:cloud` through the Ollama server on the host machine, with no API key and no per-tier model placement. Any section below that describes WebLLM, a hosted-model trial or `OLLAMA_API_KEY` is superseded.

**Status:** Draft v1.1 (senior-PM review folded in) · **Owner:** [you] · **Companion docs:** [PR-FAQ.md](PR-FAQ.md) (why this product exists), [storyboard.html](storyboard.html) (UX flow this PRD specifies)

---

## 1. Overview

ClaimAtlas turns a claim into a navigable map of supporting and contradicting evidence across academic papers. A student uploads one seed paper; the system extracts its claims, maps them to the references they cite, and — with approval — recursively crawls and parses those references to build a cross-document argument map. Every edge in the map is evidence-linked (exact quoted passage + page) so the user can verify the AI instead of trusting it.

**Beachhead user:** college students in computer sciences writing literature reviews.
**Monetization:** freemium (5 hosted-model papers free, no crawl; paid unlocks the crawl) → B2B (university site licenses) + B2B2C (labs/publishers) in year two.

### Goals

| # | Goal |
|---|---|
| G1 | Land the magic moment: seed paper in → watch the map assemble itself |
| G2 | Earn trust via evidence-linked edges + a one-click verify/reject loop |
| G3 | Convert free users at the reference crawl (the paid line) |
| G4 | Ship with extraction accuracy ≥95% on top-3-claim edges |

### Non-goals (v1)

- Reading/comprehension of a single PDF (summaries exist; we are not ChatPDF)
- General web search or discovery of papers outside the crawl
- Collaboration/multiplayer editing
- Non-CS disciplines (later beachheads), mobile apps
- Writing the paper for the user — we produce maps, summaries, and a lit-review *draft scaffold*, not prose to submit

---

## 2. Users & personas

| Persona | Description | Primary jobs |
|---|---|---|
| **Priya — CS undergrad, lit review** | Writing a course paper; needs to know if her claim is defensible; has library access but $0 budget | Build a defensible evidence base fast; avoid citing papers she hasn't actually read |
| **Sam — MS/PhD student** (beachhead expansion) | Deeper claims, more papers, snowballing is routine work | Cross-document synthesis; contradiction hunting; gap discovery |

Priya is the v1 target. Sam validates depth but is not the launch bar.

---

## 3. Success metrics

### North star & targets

| Metric | Definition (precise) | Target (launch +90d) |
|---|---|---|
| **North star: edge-verification rate** | verified-or-rejected edges ÷ edges *viewed in the inspector*, on maps active in the trailing 7 days | ≥40% *(hypothesis — revisit after M2 beta data; no derivation exists yet)* |
| Maps completed / week | User reaches the workspace with ≥1 claim mapped (FR-9 → FR-18), counted at first workspace render | 500 |
| Free→paid conversion | Users who exhaust 5 free hosted papers → first paid transaction | ≥5% |
| W4 map retention | Maps with ≥1 session in week 4 after creation | ≥30% |
| Extraction precision | Golden-set precision on top-3-claim edges | ≥95% at launch |

### Guardrail (counter-)metrics

| Metric | Why it guards |
|---|---|
| False-verify rate | % of user-verified edges later contradicted by re-checks — blind "✓ everything" gaming of the north star |
| Time-to-first-map | Onboarding friction; magic moment must land in minutes |
| Crawl failure rate | FR-8 graceful failure actually working |
| Paid D30 churn / refund rate | Trust damage shows up here before it shows in reviews |

### Instrumentation (event schema, minimal set)

`account_created` · `paper_uploaded` · `extraction_completed` (duration, model) · `extraction_failed` (reason) · `claims_presented` · `claims_selected` · `crawl_offered` · `crawl_started` (depth, n_refs) · `edge_viewed` · `edge_verified` / `edge_rejected` (edge_id, confidence) · `map_completed` · `export_clicked` (format). Every north-star and guardrail metric derives from this list; owners assigned at M1.

Edge-verification rate is the north star because the product's differentiation *is* verifiability; if it trends to zero, the product has collapsed into another trust-the-black-box tool.

---

## 4. Feature requirements

Priorities: **P0** = MVP launch blocker · **P1** = fast follow · **P2** = later.
Storyboard frames are referenced as [SB1–SB8].

### 4.1 Onboarding & seed upload

| ID | Requirement | Pri | SB |
|---|---|---|---|
| FR-1 | Landing page states the promise, shows a sample map preview, CTA with explicit free-tier quantity ("5 papers") | P0 | 1 |
| FR-2 | PDF upload via drag-drop or browse; client-side file-type/size validation (≤50 MB) | P0 | 2 |
| FR-3 | Free-tier counter ("N of 5 free hosted papers remaining") visible on upload screen | P0 | 2 |
| FR-4 | arXiv ID / URL input as alternative to file upload | P1 | 2 |
| FR-31 | **Anonymous access:** non-registered visitors can use free-tier features (WebLLM pipeline, per §5.1) without an account; hosted-model trial features are locked behind registration | P0 | 2 |
| FR-32 | **Registration gate:** the 5-paper hosted trial and every other tier/function require a registered account. Sign-up/sign-in is **email + 6-digit login PIN** (code sent to the user's mailbox; expires, single-use, attempt-capped). No OAuth/OpenID providers. Minimum input: an email address — no password, no profile fields | P0 | 1 |
| FR-33 | **Payment gate:** payment information is collected only when the user selects a paid tier (pay-as-you-go or Professional); never during registration and never for free-tier usage | P0 | 5 |

### 4.2 Extraction & the magic moment

| ID | Requirement | Pri | SB |
|---|---|---|---|
| FR-5 | Parse seed paper: extract claims, cited references, and claim→reference candidate relations | P0 | 3 |
| FR-6 | Real-time map assembly view: nodes/edges appear as parsing progresses; in-progress nodes visually distinct (dashed) | P0 | 3 |
| FR-7 | Honest progress status (papers parsed / total); no fake completion states | P0 | 3 |
| FR-8 | Graceful failure: unparseable PDFs or failed fetches surface as explicit "failed" states with retry — never silently dropped or hallucinated | P0 | 3 |

### 4.3 Claim selection

| ID | Requirement | Pri | SB |
|---|---|---|---|
| FR-9 | Auto-select up to 3 strongest claims (ranking: citation density + evidence quality); show selection rationale | P0 | 4 |
| FR-10 | User can override auto-selection (pick different claims, up to 3) before mapping | P0 | 4 |
| FR-11 | Per-claim extraction-strength indicator, clearly labeled as extraction strength — not truth | P1 | 4 |

### 4.4 Reference crawl (the paid line)

| ID | Requirement | Pri | SB |
|---|---|---|---|
| FR-12 | Crawl consent modal: list references with access status (OPEN / PAYWALLED / +N more) before any download | P0 | 5 |
| FR-13 | Crawl gated to paid plans; free users see the modal with upgrade CTA | P0 | 5 |
| FR-14 | Open-access-first acquisition: arXiv, Unpaywall-resolved open versions, publisher open APIs | P0 | 5 |
| FR-15 | Optional institutional-access assist: user-authorized use of the user's own library proxy; off by default | P1 | 5 |
| FR-16 | Recursive crawl depth **user-configurable per map (1–2 hops)**, default 1 hop, with cost estimate shown before confirm | P1 | 5 |
| FR-17 | Per-source ToS compliance register; a source may be disabled without shipping code (config flag) | P0 | — |
| FR-17a | **Sample map:** pre-built, curated demo map available from landing page and on first login — no upload or account required to view | P1 | 1 |

### 4.5 Map workspace (WYSIWYG)

| ID | Requirement | Pri | SB |
|---|---|---|---|
| FR-18 | Interactive map canvas: claim/paper nodes; edge semantics = **supports / contradicts / extends / background**. **Relevance gate:** only claim-relevant relations render as argument edges; background citations are held in a collapsed "cited but unmapped" tray per paper (visible, count-labeled, one-click to promote if the user disagrees with the gate) | P0 | 6 |
| FR-18a | Gate decisions are auditable: an edge exists only if the model can attach a quoted passage; unmapped references must be explainable ("cited as background, p. 7") | P0 | 6 |
| FR-19 | Confidence rendering per PR/FAQ: solid = high, dashed = medium, dotted = low/unverified; contradicts = distinct color in product | P0 | 6 |
| FR-20 | Edge inspector: exact quoted passage + page/section + source paper; opens on edge click | P0 | 6 |
| FR-21 | Verify / Reject buttons on every edge; rejected edges visually struck and excluded from exports; corrections logged for model improvement | P0 | 6 |
| FR-22 | Uncertain edges default to "unverified" state — never silently high-confidence | P0 | 6 |
| FR-23 | Prune branch (soft-delete: hidden, restorable); add user-authored claim nodes; drag to arrange | P0 | 7 |
| FR-24 | Map autosave + versioned undo | P1 | 7 |
| FR-25 | Map sharing (read-only link) | P2 | 3/6 |

### 4.6 Summary & export

| ID | Requirement | Pri | SB |
|---|---|---|---|
| FR-26 | Plain-language relationship summary of the mapped papers, each sentence traceable to ≥1 edge | P0 | 8 |
| FR-27 | Export map to Markdown (graph structure preserved) | P0 | 8 |
| FR-28 | Export lit-review scaffold (.docx) with claim → evidence structure | P1 | 8 |
| FR-29 | Export BibTeX/BibLaTeX containing **only verified or high-confidence edges' papers** | P0 | 8 |
| FR-30 | **Import existing libraries:** BibTeX/RIS file import and Zotero connector — selected papers become additional seed or crawl sources | P1 | 2 |

---

## 5. Non-functional requirements

| ID | Requirement |
|---|---|
| NFR-1 | **Accuracy:** ≥95% golden-set precision on top-3-claim edges at launch (see §6) |
| NFR-2 | **Performance:** seed-paper parse + claim extraction P50 ≤60s, P95 ≤3min; map interaction (pan/zoom/edge-click) ≤100ms |
| NFR-3 | **Privacy:** user papers and maps are private by default; not used for training without explicit opt-in; deletion removes derived artifacts |
| NFR-4 | **Sustainability:** free tier runs in-browser WebLLM where feasible; hosted-model spend per free user capped (the 5-paper allowance *is* the cap) |
| NFR-5 | **Reliability:** crawl failures degrade gracefully (§FR-8); no partial-map corruption; autosave RPO ≤30s |
| NFR-6 | **Legal:** no scraping in violation of publisher ToS (FR-17 register); DMCA-safe storage of fetched PDFs (cache, not redistribute) |
| NFR-7 | **Accessibility:** WCAG 2.1 AA; confidence semantics must not rely on color alone (solid/dashed/dotted carries the signal) |
| NFR-8 | **Student-data compliance:** FERPA-aligned handling and GDPR (DPA, deletion, data residency) required *before* any university site license; SSO (SAML/OIDC) and admin seat management are M3 B2B-pilot blockers |

### 5.1 Model placement matrix *(decision: free tier is WebLLM-only after the 5 hosted papers)*

| Pipeline stage | Anonymous (no account) | Free tier — first 5 papers (registered) | Free tier — after 5 (registered) | Paid tiers |
|---|---|---|---|---|
| PDF parse (non-LLM) | Hosted, rate-limited | Hosted | Hosted | Hosted |
| Claim/reference extraction + relation mapping | **In-browser WebLLM only** | Hosted (Ollama cloud, flash-tier) | **In-browser WebLLM only** | Hosted (Ollama cloud, flash-tier) |
| Reference crawl | — (paid line) | — (paid line) | — (paid line) | Hosted |
| Edge quote attribution | WebLLM (quality floor risk, R1) | Hosted | WebLLM (quality floor risk, R1) | Hosted |
| Relationship summary | WebLLM | Hosted | WebLLM | Hosted |

Free-tier WebLLM output is watermarked in-product ("on-device model — upgrade for lab-grade extraction") so degraded quality is explained, not silently suffered.

---

## 6. Trust & accuracy plan

- **Golden set:** ~100 hand-labeled claim–edge pairs from arXiv CS papers, stratified by claim type; maintained as a versioned eval fixture.
- **Launch bar:** ≥95% precision on edges attached to top-3 claims; recall reported, not gated.
- **Regression gate:** golden-set eval runs in CI on every extraction-model change; a drop blocks release.
- **Live eval:** user verify/reject events stream into a labeled set; edge-verification rate monitored as the #1 metric and as a production quality alarm.
- **Uncertainty policy:** below-threshold relations render low-confidence + "unverified"; the model never guesses silently (FR-22).

---

## 7. Pricing & packaging (v1)

| Tier | Price | Includes |
|---|---|---|
| Anonymous | $0, no account | Free tier via WebLLM pipeline only (FR-31); no hosted trial, no crawl |
| Free (registered) | $0, email + 6-digit PIN sign-in (FR-32) | 5 hosted-model papers (single-paper maps, **no crawl**), then unlimited in-browser WebLLM processing |
| Pay-as-you-go | prepaid credits, **payment info collected at selection (FR-33)** | Hosted extraction + reference crawl, metered |
| Professional | ~$12/mo *(validate)*, **payment info collected at selection (FR-33)** | Unlimited hosted extraction, crawl depth, exports |

Year-two motions: university/library site licenses (B2B) and lab/publisher API integration (B2B2C). Prepayment before compute on all paid tiers to control abuse/cost.

### 7.1 Unit economics *(inference hosted on Ollama cloud; prices from ollama.com/pricing, Dec 2026)*

**Model choice:** flash-tier open models on Ollama pay-as-you-go — default `gpt-oss:120b` ($0.15/M input, $0.60/M output; cached input $0.014/M). Off-peak pricing (~50% discount outside 12:00–18:00 UTC weekdays, all weekend) applies to crawls, which are batch by nature. No service fees on pay-as-you-go; concurrency 3 (sufficient at beta scale; Max plan $100/mo buys 10 concurrent when needed).

**Token assumptions per paper** (12-page CS paper, stated for challenge): ~8k tokens input (text + schema prompt) / ~3k output (claims, references, candidate relations with quotes) ≈ **$0.006/paper** with `gpt-oss:120b`. Relation-gating pass included. Summary generation ≈ $0.002/map. Parsing and storage ≈ $0.01/map. WebLLM (free tier post-5) marginal cost ≈ $0 (user's browser).

| Scenario | COGS |
|---|---|
| Seed-only map (hosted) | ≈ $0.02 |
| Full map: seed + 24-ref crawl, peak pricing | ≈ $0.18 |
| Full map, crawl batched off-peak (−50%) | ≈ $0.11 |
| Free-tier exposure per signup (5 hosted seed maps) | ≈ $0.10 one-time |

**Margin check at the $12/mo Professional tier:** a heavy user (10 full maps/mo, peak-priced) costs ≈ $1.90 → **~84% gross margin**. Break-even on a $10 prepaid credit pack at ~50 full maps. Free-tier CAC-inference cost ≈ $0.10 per *registered* signup (5 hosted seed maps); anonymous usage is WebLLM-only at ≈ $0 marginal inference — the crawl paywall and registration gate keep it there. Ollama's no-logging/zero-retention policy also satisfies NFR-3 for the hosted path.

**Sensitivity:** self-hosting Ollama on rented GPUs (~$2/hr) beats pay-as-you-go only above ~3k papers/day — a post-GA decision, not a launch one.

---

## 8. Release plan

| Milestone | Scope | Go/no-go criteria |
|---|---|---|
| **M0 — Wizard-of-Oz (4 wks)** | Seed upload → hosted extraction → static map render for arXiv-only papers; 20 user interviews | **Pivot gate:** if <8/20 college students report claim-evidence pain unprompted, reposition to PhD/researcher beachhead before M1 |
| **M1 — Private alpha (8 wks)** | FR-1–FR-11, FR-18–FR-23, FR-26, FR-27, FR-29, FR-30, FR-17a on arXiv corpus; golden set v1 | **Launch gate:** golden-set precision ≥95%; WebLLM floor measured (R1); time-to-first-map <5 min in testing |
| **M2 — Public beta (12 wks)** | + crawl with consent modal and paid line (FR-12–FR-17), verify/reject live-eval (FR-21), pricing live | **GA gate:** edge-verification rate ≥25% (stepping stone to 40%), false-verify rate <10%, conversion ≥3%, unit economics within 2× of §7.1 model |
| **M3 — GA** | + docx export, institutional-access assist, non-arXiv open-access sources; B2B pilot conversations open | NFR-8 compliance complete before first university contract |

---

## 9. Risks & open questions

| # | Item | Type | Mitigation / decision needed |
|---|---|---|---|
| R1 | WebLLM quality floor on long PDFs (free-tier UX after 5 papers) | Risk | Measured in M1 against golden set; in-product watermark sets expectations (§5.1); fallback: smaller free crawl quota on hosted model |
| R2 | Beachhead wrong (college vs PhD) | Risk | M0 pivot gate (§8) |
| R3 | Publisher ToS changes / access friction | Risk | FR-17 config-flagged sources; CS/arXiv density is the hedge |
| R4 | scite/Elicit ship mapping + workspace | Risk | User-claim-centric workflow + verification flywheel; speed |
| R5 | Relation gate too aggressive — real evidence edges hidden as "background" | Risk | FR-18a auditability + one-click promote from tray; precision/recall of gate added to golden set |
| Q1 | Product name | Open | ClaimAtlas is a placeholder |
| Q3 | Crawl depth default (1 hop) — right cost/value tradeoff? | Open | Instrument in beta (§7.1 gives the cost curve) |
