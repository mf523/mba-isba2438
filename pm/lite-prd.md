# ClaimAtlas Lite — product spec

**Status:** Decided 2026-12-20 by the human PM seat · **Owner:** PM · **Builder:** SE, working independently from this spec · **Full version:** [PRD.md](../PRD.md), unchanged

This spec says what ClaimAtlas Lite does and for whom. How to build it, where the code lives and how it is published are the SE's call. Where a rule is carried over from the full version, it says so.

---

## 1. What it is

ClaimAtlas Lite is a browser-only edition of ClaimAtlas. A person opens a link, points the app at the papers on their own computer, and gets claim-and-evidence maps across those papers, with nothing to install and no server of ours involved.

- It is a separate edition. The full version (Next.js, PostgreSQL, Docker, local Ollama) stays exactly as it is.
- It ships **no data**: no corpus, no seed, no sample map, no database. Everything a user creates lives only in their own browser.
- The model runs **inside the browser** (WebLLM). The 2026-12-15 decision to drop WebLLM still holds for the full version.

**Headline promise, on the first screen:** "Your papers never leave your computer." A short line under it lists the only network calls (§5).

## 2. Who it is for

Students and researchers writing a literature review who already have a folder of papers and want to know which of those papers support, contradict or extend each claim, with the exact quote for every link. The full version's persona (PRD §2) applies.

## 3. Out of scope

Accounts and sign-in · the sample map and demo user · credits, plans and billing · any server-side storage · the reference crawl · live paper search · mobile devices · analytics, tracking and error reporting.

## 4. Functions

### L-1 Paper collection

- The user picks a **folder** of PDFs on their computer. Where folder picking is not available, a **multi-file picker** does the same job.
- On browsers that can remember a folder (desktop Chrome and Edge), the app remembers it and offers **Check for new papers**, which adds PDFs that appeared since the last check. Elsewhere, the user picks the folder again.
- The app keeps only the **extracted text, claims and quotes**. It never copies the PDFs.
- Target size: up to **about 30 PDFs** per collection. The app stays usable at that size.
- Processing runs in the **background** with honest progress: papers done out of the total, and a state per paper (waiting, processing, done, failed). The user can start mapping as soon as the first papers are done.
- A PDF that cannot be read (scanned, broken, no text) shows as **failed with the reason** and can be retried. It is never dropped silently. *(From the full version.)*

### L-2 In-browser model

- There is **one model**, about 2–3 GB, chosen by the SE for reliable structured output.
- Before the first download, the app shows the **size** and asks the user to agree. Nothing downloads without consent.
- The model is downloaded once and **cached** in the browser. Settings has **Remove downloaded model**.
- **Keyword-only mode.** If the browser has no WebGPU, or the user declines the download, the app says so plainly and still works. Links found this way are labelled **"Related, not judged"** and never show supports, contradicts or extends.

### L-3 Claims

Claims come from each paper's **abstract and introduction**. *(From the full version.)*

### L-4 Start from a paper

The user chooses a paper from the collection. Its claims are listed, with the first ones preselected. The user picks the claims to map and builds the map. Evidence comes from the **other papers in the collection**, never from the same paper. *(From the full version.)*

### L-5 Start from your own claim

- The user states a claim (up to 500 characters). It becomes the map's root, and evidence comes from the collection.
- The claim text is kept as an **auto-draft** that survives a refresh. **Save draft** adds it to a **saved-drafts list** with reuse and delete. If stored drafts are unreadable, they are reset and the page says so. *(From the full version.)*

### L-6 Evidence links

- Each link shows its **relation** (Supports, Contradicts, Extends or Background), the **source paper's title**, the **quote**, and the model's short reason.
- **Quote rule:** the quote must appear **word for word** in the source paper's extracted text. A link whose quote cannot be found there is not shown.
- On each link the user can **Agree**, **Disagree** or **Remove link**. These choices persist.
- **Find evidence** re-checks an existing map against the current collection, including papers added since the map was built.

### L-7 Manage

The user can rename and delete maps, remove a claim from a map, and delete papers from the collection. Deleting a paper removes its claims and links from every map.

### L-8 Keep and move

- **Export Markdown:** the same content as the full version's export.
- **Save map to file / Open map file:** the file carries the map, its claims, links, quotes, review choices and paper titles, but not the full paper text. A map opened on another device shows its quotes without the collection. Find evidence needs the papers to be present.
- **Delete all my data:** after a confirmation, it removes everything the app stored in this browser (maps, paper text, claims, drafts, the remembered folder, settings). The downloaded model is removed separately (L-2).

### L-9 Try an example collection

- **Try an example collection** fetches about **5 arXiv PDFs** only when the user clicks it. The repo holds only their arXiv IDs.
- The example is processed exactly like a user's own collection.
- Choose the papers so the example map shows more than one relation. A good set is *Attention Is All You Need* plus about four papers that respond to its claims.
- If arXiv cannot be reached, the app says so and offers a retry.

## 5. Network and privacy

The app makes exactly three kinds of network call:

1. Loading the page itself.
2. The one-time model download, after consent (L-2).
3. The example papers, only when the user clicks for them (L-9).

Nothing else is called, and no paper text, claim, map or quote is ever sent anywhere. There are no third-party scripts, analytics or error reporting.

## 6. Browsers and devices

- **Supported:** current desktop Chrome and Edge. They have the widest WebGPU support and can remember a folder.
- **Other desktop browsers:** the full app runs where WebGPU is available. Otherwise the app runs in keyword-only mode. Folders are picked again each time.
- **Mobile:** not supported.

## 7. Quality

- There is **no measured accuracy target**. The word-for-word quote rule (L-6) is the guarantee: every judged link can be checked by reading one quote.
- In-browser models are weaker than the full version's model, so the app must never present a judgment without its quote.
- Relation and review state are never shown by **colour alone**. *(From the full version.)*

## 8. Done when

On current desktop Chrome, this walk-through works from start to finish:

1. Open the public link and read the first-screen promise.
2. Agree to the model download and wait for it to finish.
3. Pick a folder of about 10 text PDFs. Progress shows papers done out of 10.
4. Start from a paper and build a map. Each judged link shows a relation and a quote that appears word for word in the source paper.
5. Agree on one link, Disagree on another, and remove a third.
6. Export Markdown.
7. Reload the page. The collection, map and review choices are still there.
8. Save the map to a file, use Delete all my data, then open the file. The map, quotes and review choices come back.
9. Start from your own claim, save a draft, reload, and reuse it.
10. Throughout, the browser's network tab shows only the calls listed in §5.

On a browser without WebGPU, steps 3–8 work in keyword-only mode with links labelled "Related, not judged".

**Publishing:** one stable, free public URL, linked from the README.

## 9. Decisions behind this spec

| Decision | Reason |
|---|---|
| Separate edition; the full version is unchanged | The full version's stack (database, API, Docker) is what makes it the full product; the lite version removes all of it |
| A static site from a link, nothing to install | Anyone can try it without Docker, PostgreSQL or a model server |
| No bundled data, no database; user data only in the browser | "No dataset footprint": the user's own papers are the only data |
| Evidence comes from the user's own paper collection | It needs no outside service and matches the real situation: a folder of PDFs and the question of which ones back a claim |
| WebLLM model in the browser | No key, no install and no server, which keeps the promise that papers never leave the computer |
| Keyword-only mode when there is no model | The link never dead-ends, and unjudged links never claim a relation |
| No accounts; map files and Delete all my data instead | Data lives in one browser, so users need a way to back up, move and erase it |
| Example collection fetched on click | Shows the product in one click without shipping any papers |

## 10. Later (not in this version)

- **Live search for more evidence** beyond the user's own papers. OpenAlex can be called directly from a browser (checked 2026-12-20).
- A choice of model sizes for weaker or stronger devices.
- Collections larger than about 30 papers.
