# ClaimAtlas Lite roadmap

**Status:** Planned · **TPM reconciliation baseline:** `4c43137` plus this run · **PM source revision:** `bb8fd1a` · **Product decision:** 2026-12-20

This roadmap covers only the separate ClaimAtlas Lite edition defined in
[`pm/lite-prd.md`](../pm/lite-prd.md). It does not replace or reopen the full
ClaimAtlas course build. The December 3 roadmap and work queue remain historical
records, as noted in [`review-2026-12-20.md`](review-2026-12-20.md).

## Reconciliation summary

- **New requirement:** ship a browser-only edition that stores user-created data
  only in the browser and sends no paper text, claims, maps, or quotes over the
  network.
- **Superseded only for Lite:** the full edition's server, PostgreSQL, accounts,
  billing, bundled corpus, and local Ollama architecture are explicitly excluded.
  They remain part of the unchanged full edition and are not proposed for removal.
- **Current implementation evidence:** the repository contains the full server
  edition (`next.config.ts` uses `output: "standalone"`; Prisma, PostgreSQL, API
  routes, and an extraction worker remain required). No WebLLM, WebGPU,
  browser-database, directory-picker, static-export, or Lite-specific privacy
  implementation is present. Some full-edition interaction patterns may be
  reusable, but they do not satisfy the separate-edition acceptance criteria.
- **Tracking evidence:** Linear project `ClaimAtlas` tracks all eight vertical
  deliverables as `LRR-2` through `LRR-9`. This run resumed the three L3
  deliverables deferred by the earlier issue limit and created `LRR-7`,
  `LRR-8`, and `LRR-9` after exact stable-marker rechecks. The required
  labels `tpm-generated` and `agent/SDE` are present on the new issues;
  `paperclip-ready` was intentionally not added.

## Milestone L1 — A private collection works entirely in the browser

### Desired outcome

A person can open ClaimAtlas Lite, add a useful collection of their own PDFs,
and process it locally with an explicitly consented in-browser model or an honest
keyword-only fallback.

### Business or user value

Users can try the core product without installing software, creating an account,
or sending private research material to a server.

### Included scope

- First-screen privacy promise and exact network-call disclosure.
- Browser-local application data with no bundled corpus, seed, sample map, or
  server-side persistence.
- Folder selection with multi-file fallback, incremental re-check where browser
  capabilities permit, local PDF text extraction, background progress, explicit
  failures, and retry.
- One consent-gated WebLLM model with browser caching and removal controls.
- Keyword-only behavior when WebGPU is unavailable or model download is declined.

### Explicitly excluded scope

Accounts, sign-in, server storage, database access, analytics, tracking, error
reporting, mobile support, live paper search, a reference crawl, billing, and
changes to the full ClaimAtlas edition.

### Dependencies

- A browser-supported local persistence design and an in-browser PDF extraction
  path.
- SE selection of one approximately 2–3 GB WebLLM model that reliably returns the
  required structured output.
- Current desktop Chrome and Edge capabilities; graceful fallbacks elsewhere.

### Completion criteria

- From a public browser page, a user can add and process about 30 PDFs while the
  interface stays usable and exposes per-paper state plus aggregate progress.
- Failed PDFs show a reason and can be retried; they are never silently dropped.
- No model downloads until the user sees its size and agrees.
- Without WebGPU or consent, the collection still works and all discovered links
  are presented only as `Related, not judged`.
- Browser network inspection shows no user-paper, extracted-text, claim, map, or
  quote transmission.

### Current evidence or status

**Missing.** The current repository is the full server edition. No Lite runtime,
browser database, folder picker, WebLLM, or keyword-only mode exists.

### Source-document references

- `pm/lite-prd.md` §§1–3, L-1, L-2, §§5–7, §8 steps 1–3 and 10
- Stable milestone marker: `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L1-private-collection|milestone`

### Incremental deliverables

#### L1.1 — Open a local-only Lite shell and preserve browser data

- **Observable outcome:** a separately built Lite page displays the privacy
  promise and network disclosure, makes no product API calls, ships no data, and
  can persist and clear versioned local application state without affecting the
  full edition.
- **Acceptance criteria:** the build contains no bundled corpus or sample map;
  there are no account, billing, analytics, tracking, or error-reporting paths;
  corrupt or incompatible local state fails visibly and can be reset; user data
  survives reload.
- **Validation:** automated storage migration/reset tests; a production-build
  inspection; a browser network assertion that permits only the page load at this
  stage.
- **Dependencies/blockers:** none; this establishes the Lite build boundary and
  storage interface used by later deliverables.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-2`
- **Source:** `pm/lite-prd.md` §§1, 3, 5 and 8
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L1-private-collection|local-only-shell`

#### L1.2 — Process a private PDF collection with honest progress

- **Observable outcome:** a user selects a folder, or multiple PDF files when the
  folder API is unavailable, and can begin using successfully processed papers
  while the rest continue in the background.
- **Acceptance criteria:** Chrome/Edge can remember a folder and add newly found
  PDFs through **Check for new papers**; other browsers prompt again; only
  extracted text, claims, and quotes are retained; waiting, processing, done, and
  failed states plus total progress are visible; unreadable PDFs expose a reason
  and retry; about 30 PDFs remain usable.
- **Validation:** unit tests for discovery, deduplication, failure, retry, and
  retained-data rules; browser tests for folder and multi-file paths; a 30-PDF
  responsiveness check.
- **Dependencies/blockers:** L1.1 local storage interface.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-3`
- **Source:** `pm/lite-prd.md` L-1
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L1-private-collection|private-pdf-collection`

#### L1.3 — Judge locally with consent and fall back without overclaiming

- **Observable outcome:** supported browsers can download and cache one local
  model after consent; users who decline or lack WebGPU still receive useful,
  explicitly unjudged keyword links.
- **Acceptance criteria:** the consent prompt names model size before download;
  canceling makes no model request; the cached model is reused; Settings removes
  it; unsupported/declined paths plainly explain keyword-only mode; keyword links
  never show Supports, Contradicts, or Extends.
- **Validation:** provider contract and structured-output tests; browser tests for
  consent, cancellation, cached reuse, model removal, absent WebGPU, and download
  failure; network assertions for the model-download boundary.
- **Dependencies/blockers:** L1.1; SE must select the single model.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-4`
- **Source:** `pm/lite-prd.md` L-2, §§5–7
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L1-private-collection|consented-local-model`

## Milestone L2 — Users can build and review trustworthy evidence maps

### Desired outcome

Users can start from a paper or their own claim, build a map across their local
collection, and inspect and review every evidence link through an exact source
quote.

### Business or user value

The product answers the literature-review question that motivates ClaimAtlas:
which papers support, contradict, extend, or contextualize a claim, and why the
user should trust each link.

### Included scope

- Claims extracted from each paper's abstract and introduction.
- Paper-first maps using evidence only from other collection papers.
- User-authored root claims up to 500 characters, refresh-safe auto-drafts, and a
  saved-drafts list with reuse, delete, and corrupt-storage recovery.
- Relation, paper title, word-for-word quote, and short model reason on judged
  evidence links.
- Agree, Disagree, Remove link, and Find evidence with persistent choices.

### Explicitly excluded scope

Evidence outside the user's collection, same-paper evidence, judgments without a
verifiable quote, measured model-accuracy targets, and color-only state.

### Dependencies

Milestone L1's collection, persistence, and local judgment/fallback interfaces.

### Completion criteria

- A user can select claims from a processed paper and build a map whose evidence
  comes only from other processed papers.
- A user can create a map from a 500-character-or-shorter claim and recover or
  reuse drafts after reload.
- Every judged link includes a quote found word for word in the stored extracted
  source text; invalid quotes are not shown.
- Relation and review state remain understandable without color, and review
  choices persist.

### Current evidence or status

**Missing.** The full edition implements related map interactions and local draft
helpers, but its data and model paths are server-backed. That code is reusable
evidence, not an implementation of this separate browser-only milestone.

### Source-document references

- `pm/lite-prd.md` L-3 through L-6, §7, §8 steps 4–5 and 9
- Stable milestone marker: `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L2-trustworthy-maps|milestone`

### Incremental deliverables

#### L2.1 — Build and review a map from one collection paper

- **Observable outcome:** after one paper is processed, a user selects its claims,
  builds a map against other collection papers, and reviews evidence with exact
  quotes.
- **Acceptance criteria:** only abstract/introduction claims are offered; initial
  claims are preselected but editable; the root paper cannot evidence itself;
  each judged link shows relation, source title, exact quote, and reason; a quote
  absent from extracted text suppresses the link; Agree, Disagree, and Remove link
  persist; **Find evidence** incorporates newly added papers.
- **Validation:** unit tests for claim-section and exact-quote guards; browser test
  spanning ingest through map review and re-check; accessibility test proving
  relation/review state is not color-only.
- **Dependencies/blockers:** L1.2 and L1.3.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-5`
- **Source:** `pm/lite-prd.md` L-3, L-4, L-6 and §7
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L2-trustworthy-maps|paper-first-map`

#### L2.2 — Build a map from a reusable personal claim

- **Observable outcome:** a user starts from their own claim, preserves it across
  refresh, saves it for later reuse, and builds evidence from the local collection.
- **Acceptance criteria:** input is limited to 500 characters with visible error
  handling; auto-draft survives refresh; **Save draft** adds to a reusable and
  deletable list; corrupt draft storage is reset with a user-facing message; map
  evidence follows the same quote and review rules as L2.1.
- **Validation:** unit tests for bounds, auto-draft, list operations, and corruption;
  browser test covering refresh, save, reuse, delete, and map creation.
- **Dependencies/blockers:** L1.2, L1.3, and the evidence-link interface from L2.1.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-6`
- **Source:** `pm/lite-prd.md` L-5 and L-6
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L2-trustworthy-maps|personal-claim-map`

## Milestone L3 — Users can control, move, erase, and safely try the product

### Desired outcome

Users can manage and move their work without an account, erase browser data,
try a useful on-demand example, and access a verified stable public release.

### Business or user value

The browser-only promise is practical rather than limiting: people can recover,
move, demonstrate, and delete their work while retaining control of their data.

### Included scope

- Map rename/delete, claim removal, paper deletion with cascades.
- Markdown export, map-file save/open, and complete browser-data deletion.
- Click-only example collection of about five arXiv PDFs with retry.
- One stable free public URL, README link, supported-browser verification, and the
  complete privacy/network walkthrough.

### Explicitly excluded scope

Accounts, synchronization, server backups, PDF contents inside map files, bundled
example PDFs, mobile support, live search, and multiple model-size choices.

### Dependencies

Milestone L2's persisted map schema and Milestone L1's collection/model controls.

### Completion criteria

- Map files restore maps, claims, links, quotes, review choices, and paper titles
  without embedding full paper text; Find evidence remains disabled until the
  relevant papers are present.
- Deleting a paper removes its claims and links from every map; **Delete all my
  data** clears all listed browser state after confirmation but leaves the model
  for its separate removal control.
- The example fetches only after a click, demonstrates more than one relation, and
  has an explicit arXiv failure/retry path.
- The complete PM walkthrough passes on current desktop Chrome, and steps 3–8 pass
  without WebGPU in keyword-only mode.
- A stable free URL is linked from the README and network inspection observes only
  the three allowed call classes.

### Current evidence or status

**Missing.** The full edition has Markdown export, map management, and a server-
fetched example-paper flow, but it does not implement browser-local map files,
complete local erasure, a click-only five-paper Lite example, or a static public
Lite release.

### Source-document references

- `pm/lite-prd.md` L-7 through L-9, §§5–8 and §10
- Stable milestone marker: `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L3-control-and-release|milestone`

### Incremental deliverables

#### L3.1 — Manage, export, move, and erase local work

- **Observable outcome:** a user can maintain a collection and maps, export their
  work, move a map through a file, and intentionally erase browser-held data.
- **Acceptance criteria:** rename/delete map, remove claim, and delete paper work;
  paper deletion cascades across every map; Markdown matches the full edition;
  map files exclude full text but include all required map/review fields; opening
  a file without its papers preserves quotes and explains why Find evidence is
  unavailable; confirmed deletion clears maps, text, claims, drafts, remembered
  folder, and settings while model removal stays separate.
- **Validation:** schema round-trip and backward-compatibility tests; cascade and
  deletion tests; browser test for export, file save/open, erase, and restore.
- **Dependencies/blockers:** L1.1, L1.2, L2.1, and L2.2.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-7`
- **Source:** `pm/lite-prd.md` L-7 and L-8
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L3-control-and-release|manage-move-erase`

#### L3.2 — Try a click-only example collection

- **Observable outcome:** a new user can deliberately fetch and process a small
  example that demonstrates multiple evidence relations without the repository
  shipping any PDFs.
- **Acceptance criteria:** no example request happens before the click; only about
  five configured arXiv IDs ship; the PDFs use the same processing path as local
  papers; the set includes *Attention Is All You Need* and responding work and
  yields more than one relation when judged; arXiv failure is visible and retryable.
- **Validation:** request-boundary tests, manifest/content checks, deterministic
  fallback coverage, and a browser test for success plus unreachable-arXiv retry.
- **Dependencies/blockers:** L1.2, L1.3, and L2.1.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-8`
- **Source:** `pm/lite-prd.md` L-9 and §5
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L3-control-and-release|example-collection`

#### L3.3 — Publish and verify the complete private-browser release

- **Observable outcome:** users can open one stable free URL from the README and
  complete the decided Chrome and no-WebGPU walkthrough without an unapproved
  network call.
- **Acceptance criteria:** production hosting serves the Lite artifact without a
  ClaimAtlas application server; the README links the stable URL and identifies
  Chrome/Edge support, other-desktop fallbacks, and mobile exclusion; all ten
  Chrome walkthrough steps and the no-WebGPU variant pass; a network allowlist
  proves only page load, consented model download, and clicked example PDFs occur.
- **Validation:** production-build and deployment checks; Chrome/Edge end-to-end
  suite; WebGPU-disabled suite; automated request allowlist plus a documented
  manual network-tab check.
- **Dependencies/blockers:** L3.1 and L3.2; a hosting target selected by the SE.
- **Agent type:** SDE
- **Classification:** Tracked — Linear `LRR-9`
- **Source:** `pm/lite-prd.md` §§5–8
- **Stable source marker:** `TPM-SOURCE: ClaimAtlas|pm/lite-prd.md|L3-control-and-release|publish-and-verify`

## Linear handoff state

All eight incremental deliverables are **Tracked** in Linear. No deliverable is
yet implemented as the separate Lite edition, and no canceled or archived
duplicate was found.

- `LRR-2` through `LRR-6` track L1 and L2.
- `LRR-7` tracks L3.1 manage/export/move/erase.
- `LRR-8` tracks L3.2 click-only example collection.
- `LRR-9` tracks L3.3 publish and verify.
- The new L3 issues are in Backlog with `tpm-generated` and `agent/SDE`,
  without `paperclip-ready`, another `agent/*` label, priority, or cycle.
- Dependency edges preserve the roadmap order: `LRR-7` and `LRR-8` depend
  on their L1/L2 prerequisites; `LRR-9` depends on both L3 slices.

No Missing or Ambiguous Lite deliverable remains after this handoff. Future
reconciliations should reclassify each item from repository/merged-PR evidence,
not merely from Linear status.
