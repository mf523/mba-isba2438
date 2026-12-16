# PR/FAQ — ClaimAtlas *(working name)*

> Scope update, 2026-12-15: the in-browser WebLLM model is out of scope. Claim extraction and evidence judging for every user run on the Ollama model `deepseek-v4.1-flash:cloud` through the Ollama server on the host machine, with no API key and no per-tier model placement. Any section below that describes WebLLM, a hosted-model trial or `OLLAMA_API_KEY` is superseded.

## Press Release

---

### ClaimAtlas turns a single paper into a map of the evidence behind it

**For college students in computer sciences writing literature reviews, ClaimAtlas is an argument-mapping workspace that turns a claim into a navigable map of supporting and contradicting evidence across papers.** Unlike chat-based tools (NotebookLM) or search tools (Elicit, scite), every edge in the map links to the exact quoted passage it came from — so students can verify the AI instead of trusting it.

---

**Problem**

Students and researchers read papers daily and build their own documents from citations, excerpts, and their own ideas. The bottleneck isn't reading a single paper — it's reconstructing the *argument structure* buried across many papers: which claim is supported by which evidence, in which paper, and how those papers relate to each other. Today the only way to do this is manually: find papers that are *close* to the evidence you need, snowball through their references, and stitch the relationships together by hand in notes and diagrams. Tools that promise help are chat boxes — you prompt, they answer, and the structure evaporates back into plain text.

**Solution**

ClaimAtlas is a WYSIWYG workspace where the argument map is the product — not a chat transcript.

**The 10-second magic moment:** A student uploads one paper. ClaimAtlas parses it, extracts its claims, and maps each claim to the references it cites. With one approval, it downloads and parses those references — and does the same to them. The snowball builds itself. ClaimAtlas then surfaces the three strongest or most important claims (or lets the student pick), and presents an interactive map plus a plain-language summary of how the papers relate.

**What the map looks like:**

- **Claims** are nodes. **Evidence relationships** (supports / contradicts / extends) are edges.
- **Every edge is clickable** and opens the exact quoted passage, with page number, that justifies the relationship. Colors express the model's confidence (high / medium / low) — but the quote is what proves it.
- Students keep only the branches relevant to *their* argument and prune the rest. The map is a living artifact they can drag, expand, and export into their lit review.

> "I used to spend a full weekend tracing citations across fifteen PDFs just to know whether my claim was defensible. With ClaimAtlas I uploaded one survey paper, approved the reference crawl, and had a verified map of who supports what — with the actual quotes — before dinner. I found two papers that *contradict* the claim I was about to build my whole section on." — *hypothetical customer, 3rd-year CS undergraduate*

**Why now**

Three things changed recently:

1. **LLM structured extraction got good enough** to reliably pull claims, evidence, and relationships out of dense academic text — the step that previously required a human reading every PDF.
2. **Computer science literature is unusually open-access** (arXiv, ACM open, author preprints), so the reference-download-and-parse loop is legally and technically feasible without a licensing deal.
3. **The volume problem exploded.** Papers are too many, too inter-connected, and too interdependent to structure by hand. The need isn't reading faster — it's building structures of evidence across studies.

---

## FAQ

### Product & scope

**Q: Is this a map of one document or across many?**
Across many. One paper is just the seed. The product's core value is the cross-document map: claims in paper A, evidence in papers B–K, and the relationships between them.

**Q: What does "WYSIWYG" actually mean here, concretely?**
The map is the primary object, directly manipulable: drag claims, click edges to see source quotes, add your own claim nodes, delete branches you don't care about. The chat/prompt is secondary, not the interface. This is the deliberate inversion vs. NotebookLM, where the document is primary and structure only exists inside the conversation.

**Q: Why start with college students in CS?**
CS lit reviews are claim-heavy and evidence-dense, and the field's open-access density (arXiv) makes the reference crawl work without publisher agreements. *(Open risk: undergrads may have shallower mapping needs than PhD students — see Risks.)*

### Trust & accuracy — the make-or-break questions

**Q: What happens when the AI extracts a wrong relationship?**
Every edge is evidence-linked: the quoted passage + page that justifies it. The student verifies in one click. A wrong edge is caught by reading one quote, not one paper.

**Q: What does the product do when it's unsure?**
It doesn't guess silently. Uncertain edges get a low-confidence color and an explicit "unverified" state; the student resolves them (confirm / reject / mark needs-review). Rejected corrections feed the extraction model.

**Q: What's the accuracy bar, and how is it measured?**
Launch bar: ≥95% precision on evidence edges attached to a paper's top-3 claims, measured against a hand-labeled golden set of ~100 claim–edge pairs drawn from arXiv papers, re-run weekly as the extraction model changes. After launch, user verify/reject actions double as a continuous live eval set; a drop in edge-verification rate is treated as an extraction regression alert.

### Competition

**Q: How is this different from NotebookLM / ChatPDF?**
Those are prompt-driven readers; the structure lives in a chat transcript and dies there. ClaimAtlas is a workspace where the cross-paper argument map is the persistent, editable artifact.

**Q: How is this different from Elicit / scite / ResearchRabbit?**
Elicit: search-and-extract tables, not navigable argument maps. scite: citation *statements* (supporting/contrasting) but no user-directed claim-first mapping and no WYSIWYG workspace. ResearchRabbit: citation-graph discovery, no claim/evidence semantics. ClaimAtlas starts from *the student's claim* and maps evidence around it — none of them put the user's argument at the center.

**Q: What stops a well-funded competitor from copying this?**
The demo is copyable; the flywheel is not obvious to copy: every user verification (confirm/reject of an edge) is labeled training data for claim–evidence extraction in a domain-specific format competitors would have to reconstruct. *(Open: this is a hypothesis that must be validated.)*

### Access, legal & business model

**Q: How do you download the references without violating paywalls?**
Open-access sources first (arXiv, Unpaywall, publisher open APIs); for paywalled papers, the product uses the student's own institutional access with their consent. No scraping that violates publisher terms. *(Open: needs a legal review of ToS for each source.)*

**Q: How much does it cost, and who pays?**

*The free/paid line:*

- **Free tier — the magic moment on the good model:** each new user gets **5 papers processed by the hosted model** (the real extraction quality, the real "whoa"), but **no reference crawling** — single-paper maps only. After that, unlimited processing on an in-browser WebLLM (zero inference cost, keeps free tier sustainable).
- **Paid tiers (pay-as-you-go + professional, prepaid before compute):** unlimited hosted-model extraction, the reference crawl, exports, larger maps.

*Who pays in year two: B2B + B2B2C.* Students alone are loose change; the real motions are **university/library site licenses** (B2B — seats, admin, LMS/library integration) and **labs/publishers** (B2B2C — API and workflow integration). The student-facing product is the top of the funnel and the proof of the trust flywheel.

**Q: What's the #1 metric?**
**Edge-verification rate** — the % of map edges users actually click open and confirm/reject. It is the only number that proves the trust thesis: if it goes to zero, users are blindly trusting a black box and the differentiation is fiction. Supporting metrics: maps completed per week (engagement), week-4 map retention (habit), and conversion from the 5 free hosted papers (the magic moment working).

### Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Extraction accuracy below trust bar | High | Evidence-linked edges; confidence colors; human verification loop |
| Undergrad pain too shallow to pay; PhDs are the real users | Medium | Revisit beachhead after 20 user interviews; the map format serves both, positioning may not |
| Paywalled references break the crawl | Medium | Open-access-first beachhead (CS); institutional access opt-in |
| Parse failures on messy PDFs | Medium | Start with arXiv LaTeX sources; degrade gracefully to "upload failed" over silent wrong maps |
| scite/Elicit add mapping + workspace | High | User's-claim-centric workflow + verification flywheel; speed |

---

## Open questions for next grilling round

1. Product name (ClaimAtlas is a placeholder).
2. Beachhead check: college vs. PhD — validate with ~20 user interviews.
3. WebLLM quality floor: does in-browser extraction hold up on a 60-page PDF, and what's the graceful-failure path mid-crawl?
4. Legal review of download/ToS terms for each open-access source.
