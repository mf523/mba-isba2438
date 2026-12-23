# ClaimAtlas Lite

ClaimAtlas Lite is the browser-only edition of ClaimAtlas: a static site that works on the papers on your own computer, with no server of ours. Product spec: [pm/lite-prd.md](../pm/lite-prd.md).

The daily browser-accessible build is a **pre-release preview**, not the stable
release governed by LRR-9. Its URL, deployed commit contract, and verification
rules are recorded in [docs/claimatlas-lite-preview.md](../docs/claimatlas-lite-preview.md).

**Your papers never leave your computer.**

What is here so far: the Lite page with the privacy promise and network disclosure, and the browser-local storage contract (Linear LRR-2); picking and reading your own PDF collection (LRR-3); local model settings and discovery across saved paper text (LRR-4); building an evidence map from one paper, with review and re-check (LRR-5); building an evidence map from a claim of your own, with an auto-draft and a list of saved drafts (LRR-6); the example collection (LRR-8); and managing maps and papers, Markdown export, map files and **Delete all my data** (LRR-7).

## Try an example collection

Under **Your papers**, click **Try an example collection** to download five public PDFs directly from arXiv. The collection includes *Attention Is All You Need*, work that extends the Transformer, and a survey that puts its efficiency in context. Lite requests the examples only when you click that button.

Once all five downloads finish, Lite adds the PDFs to your current collection and reads them in your browser. You can use them to build or check a map as soon as each paper is ready. Enable local judging to see what relations the model finds for the selected claims. In keyword-only mode, links are marked **Related, not judged**.

You can add your own PDFs while the examples download. A download times out after 30 seconds without progress. If a download fails, your existing collection and maps are still available. Click **Try an example collection** again to retry the downloads or to resume reading the examples if you reloaded before they were ready. Lite skips PDFs whose contents are already in your collection.

## Your papers: folder or files

Lite reads the PDFs on your computer, in this browser. It keeps the text it reads from each paper (and the claims and quotes found in it). It never keeps a copy of a PDF, and never sends one anywhere.

**Desktop Chrome and Edge: pick a folder.** Click **Pick a folder of PDFs** and choose the folder that holds your papers. Lite reads every PDF in it, including subfolders (hidden files and folders are skipped). The browser remembers the folder for Lite, so on later visits you can click **Check for new papers**: Lite looks in the folder again and adds only the PDFs that are not in your collection yet. A PDF is recognised by its contents (or, in the remembered folder, by where it is), so two different papers with the same file name, for example in different subfolders, are both kept. Sometimes the browser asks you to confirm access again after a restart; Lite then shows **Allow access to “folder name”**. Click **Pick a different folder** to switch folders. Papers already read are kept.

**Other browsers (Firefox, Safari and others): pick files.** These browsers cannot open or remember a folder, so Lite offers **Pick PDF files**. Select all the papers at once in the file dialog. To add papers later, pick the files again: papers already in your collection are recognised by their contents and skipped, whatever their file name; only new ones are added. Two different PDFs with the same file name are both kept. These browsers also cannot keep access to picked files between visits. If you close the page before every paper has been read, Lite says which papers are waiting and asks you to **Pick the files again**. Papers that are already ready are not affected. Chrome and Edge also offer **Or pick PDF files** for one-off additions, with the same rules.

**Progress.** Papers are read one at a time in the background. The page shows papers ready out of the total, and each paper shows **Waiting**, **Reading…**, **Ready** or **Failed**. Ready papers can be used straight away while the rest are read. The page stays responsive with a collection of about 30 papers.

**When a paper fails.** A PDF that cannot be read is never left out silently. It stays in the list as **Failed**, with the reason:

| Reason shown | What to do |
|---|---|
| No text layer; looks like a scanned document | Run text recognition (OCR) on it, then **Retry** |
| No text was found | The PDF has pages but no words in it; use a different copy |
| Damaged or incomplete | Download or export the PDF again, then **Retry** |
| Password-protected | Save a copy without the password, then **Retry** |
| Not a PDF, although its name ends in .pdf | Use the real PDF |
| Empty file | Use a different copy |
| Larger than 50 MB | Use a smaller copy (for example, compressed or split into parts). Lite does not read any of a file this large, so the rest of the collection carries on. |
| Same contents as another paper in your collection | The file in the folder was replaced by a copy of a paper you already have; put back the paper you meant, then **Retry** |
| Could not be read from your computer | The file was moved, renamed or deleted; put it back, then **Retry** |
| Took too long / the reader stopped | **Retry**; if it fails again, the file is likely damaged |

**Retry** for a paper in the remembered folder opens the file in the folder again, so you can fix it there (for example, replace it with the OCR'd version) and click **Retry** without reloading. For papers picked as files, click **Pick a corrected copy** to choose the fixed PDF; **Retry** reads the file picked earlier again. After a reload the browser no longer has the picked file, so the button reads **Pick this PDF again to retry**; you can pick the same file or a fixed copy.

A paper is shown as **Ready** only after its text has been saved in this browser.

## Building a map from a paper

**Build a map from a paper** starts from one ready paper you choose. Everything happens in this browser: the claims, the evidence links, the judgments and the review choices are computed and kept locally.

**Claims from the abstract and introduction.** The claims offered for mapping are read from the chosen paper's abstract and introduction sections (`lib/collection/claims.ts`), in reading order and at most 12 of them. When the paper is read, its PDF's typesetting is read first (`lib/collection/lines.ts`): pdf.js reports the font and size of every written run, each run stays with the line it belongs to, and a line's text size is the size that carries most of its characters — so a stray run inside one line (a large capital set before the rest of a label, a digit of "CH4" set smaller) does not define what the line, or the section, is set like. A section heading is recognised by how it is set — a line typeset unlike the body (bold, larger, small capitals), or a numbered line whose text is only a heading — instead of by what the words say, and a heading's typing is read from the label alone. The section's prose size is read from the first prose after the label: the rest of the heading line for an inline "Abstract: …", otherwise the first line below the heading — a heading may be set smaller than its own text. Lines whose text is set like that size, within a small tolerance, are the section's prose; lines set clearly smaller (an arXiv stamp, footnotes, page footers, a note ending the section) are never read into it however long they run, and a line clearly larger than both heading and prose (an author block) ends the region with it. An inline label set exactly like its prose is read as prose, and a sentence that wraps out of the label line is kept whole, as are bold words at the prose size that open the next line. Two-column pages are read across the gutter: a run that follows the previous one without a column-sized gap stays on that line even when it starts past the gap. Sentences are never split inside a decimal ("28.4") or a citation ("Vaswani et al., 2017"); a fragment that begins with "[" ("[7] was due to…") joins the sentence before it instead of opening one, and a parenthesis that is never closed no longer holds every following sentence in one. How the claims were read is kept on the paper as a tri-state `claimsSource`: `"typeset"` (read by the typesetting, possibly finding no claims), `"text"` (read by the text fallback described below), or nothing (the paper predates this — later reads re-read it by the text rules). The text rules, which bind the abstract and introduction only from what the *text* says, remain the fallback for papers saved before this update and for PDFs whose headings are set exactly like the body: an abstract or introduction heading line (optionally numbered, such as "1. Introduction"), or an inline abstract that starts on its own heading line behind an explicit separator ("Abstract: …"), kept even when it is a single short sentence. A body sentence that merely begins with the word "Abstract" is prose, never the heading, and unnumbered section headings — including punctuated ones, such as "Empirical evaluation." — bound the offered regions. Text the parser cannot identify — the body of a paper that starts at "Materials and Methods", for instance — is never offered as claims. Two known limits remain, named in the review as non-blocking follow-ups: text set exactly like the section text that lies past a section's end can still land in a claim (on 1602.05629 two author names and on 1603.02754 a same-size footnote each join the last offered claim, which is not preselected), and small subscripts and exponents can be missing from claim text, as can the formulas of display mathematics (on 1807.06209 and 1502.03167). The first three claims are preselected; untick any of them or tick more before building.

**Evidence comes from the other papers.** The links in the map come from every other ready paper in the collection. The root paper is never a source for its own claims, however well it matches.

**The exact-quote guarantee.** A judged link is shown only when the model's answer carries a quote that is present, word for word, in the extracted text stored in this browser for its source paper. The local model's own output is checked the same way against the passage it judged: a fresh judgment whose quote the parser cannot find earns only the keyword-level association and a diagnosable failure, never the unsupported relation, quote or reason. Judged links are re-verified once more on every re-check, and a saved map is verified again before it is shown again after reopening. A judgment whose quote cannot be found is never shown: no relation, no quote, no reason. The page reports how many links were hidden and why ("the model's quote was not found word for word in the saved paper text"), so a failure is diagnosable instead of silently showing an unsupported judgment. Keyword-level matches never gain a relation from this rule; they are labelled **Related, not judged**.

**The map picker follows the collection.** The root picker re-reads the collection while the page is open, so a PDF that has just been processed and is shown as **Ready** can start a map without a reload, and papers added later join the map on the next **Find evidence**.

**Review choices persist.** Each link has **Agree**, **Disagree** and **Remove link**. The choice is written to the saved map at once and applied to the map currently in storage — only the action taken — so a second tab editing the same map (or another map) cannot undo a review or bring a removed link back after a reload. A choice counts only for the judgment you saw. If another tab has taken the link off the map, or has replaced its judgment with another one (another relation, quote or reason, or another matching passage), nothing is saved: the page says so, and shows the link as it is on the saved map, so you can read it and choose again. A choice that the browser refused to save stays on the page and is saved by the next **Find evidence** that can be saved, but only if its link still has the judgment you saw and no other tab has saved another choice on it since. Otherwise it is left out, and the page says so. A removal that waits like this is also left out when another tab has replaced the judgment. A claim tick works the same way: the edit is the one claim ticked and whether it is ticked now, applied to the map currently in storage, so another tab — whether it holds the same claim list or an older reading of the same paper — cannot displace the claims you selected. A claim whose evidence is already linked stays selected until the next **Find evidence** rebuilds the links from the current selection. A choice is kept when the collection is re-checked, including a choice or removal made while a re-check is still running, and the choice of a claim whose link is absent for one round (its claim was deselected) returns with the link on the next re-check. A removed link stays removed: "Find evidence" does not add it back, and the removed papers are excluded before evidence is ranked, so removing crowded matches makes room for other papers. The state is written out in words next to each link and on the buttons (`aria-pressed`), so it does not rely on colour alone.

**Find evidence re-checks.** Clicking **Find evidence** reads the whole current collection again, so papers processed after the map was built add their evidence, earlier verified judgments are kept (only while their quotes still verify), and the review choices stay as they are. The claims it looks for are the ones selected in the saved map, with what you ticked or unticked in this tab: a claim that was removed in another tab, before the check or while it runs, stays removed, and the page says that it was left out. Tick it to map it again. Switching to another paper while a check is still running cancels it and restores the controls. The map itself is stored in the workspace envelope in `localStorage` (`state.maps`, validated by `isPaperMap`), alongside the paper collection in IndexedDB.

## Building a map from your own claim

**Build a map from your own claim** starts from a claim you write yourself, instead of from a paper in your collection. The claim is the root of the map, and the evidence is looked for in the papers you already have. Everything happens in this browser: the claim, the evidence links, the judgments and the review choices are computed and kept locally.

**The claim is at most 500 characters.** The counter under the field shows how much of the limit the claim uses, and it counts the claim without the spaces around it — the same rule the store uses, so a claim with a blank line after it is kept. A longer claim is refused with a visible message, and cannot be saved or mapped. The claim you had written before is not lost: a claim that is too long never replaces a valid draft.

**The auto-draft and the saved drafts are two different things.**

| | Auto-draft | Saved drafts |
|---|---|---|
| What it is | the claim as you are writing it | claims you chose to keep for later |
| When it is kept | as you type, while the claim is valid | when you click **Save draft** |
| What a reload does | brings it back | keeps the list, and the list is shown again |
| Clearing it | **Clear draft** empties it | **Delete draft** removes one entry |

The auto-draft is the working copy: it is written to this browser as you type, so a reload brings the claim back and you can carry on. It is cleared on purpose with **Clear draft**; the saved drafts are kept.

**Save draft** adds the claim to the list of saved drafts, which you can reuse (**Use this draft**) and delete (**Delete draft**). The same claim is never saved twice: a second attempt says so and leaves the saved draft exactly as it was. The list starts empty, with a clear "No saved drafts yet" message.

**When the drafts cannot be read.** The drafts live in their own versioned key (`claimatlas-lite:drafts`), apart from the workspace envelope. If the store is damaged, incomplete, or was written by a newer Lite version, it is reset — and only it: your papers and your maps are not touched — and the page says so. If only some of the drafts are damaged, the ones that can be read are kept, the damaged ones are dropped, and the page says that something was removed. Nothing is thrown to the page, and the rest of Lite keeps working.

**Evidence comes from your whole collection.** Every ready paper is a source for your claim: the root of this map is the claim, not a paper, so no paper is excluded as the source of its own claim. The rules are the same as the ones of a map built from a paper:

- **The exact-quote guarantee.** A judged link is shown only when the model's answer carries a quote that is present, word for word, in the extracted text stored in this browser for its source paper. A judgment whose quote cannot be found is never shown: no relation, no quote, no reason. The page reports how many links were hidden and why, so the failure is diagnosable. Keyword-level matches never gain a relation; they are labelled **Related, not judged**. A saved map is verified again before it is shown, and the verified map is saved, so a link that was hidden does not come back with the next review. If the papers cannot be read, the map is not shown at all, and the page says that the map was not verified. The one quote that is shown without a check is one from a map file whose paper is not in your collection; it is marked as not checked (see [Map files](#map-files-keep-a-map-or-move-it-to-another-browser)). That complaint goes when the papers can be read again.
- **Review choices persist.** Each link has **Agree**, **Disagree** and **Remove link**. The choice is written at once and applied to the map currently in storage — only the action taken — so a second tab cannot undo a review or bring a removed link back. As on a map from a paper, a choice on a link that another tab has taken off the map, or whose judgment it has replaced, is not saved, and the page says so. **Find evidence** re-checks the collection and keeps the choices and the removals; a removed link stays removed, also when the saved workspace cannot be opened and the check falls back to the map on the screen. A choice or a removal made while a check was running is kept as well. One that the browser refused to save waits for the next check, under the same rule as on a map from a paper: it is saved if the link still has the judgment you saw, and otherwise the page says that it was left out.
- **The map belongs to its claim.** Writing another claim in the field clears the map of the old claim and what the page said about it, and a check that is running for the old claim is cancelled: the controls come back at once and the answer that arrives late is dropped. **Use this draft** clears the map of the claim it leaves, before the saved map of the chosen draft is verified, so the map of one claim is never shown under another.

The map is stored in the workspace envelope in `localStorage` (`state.maps`), next to the maps built from a paper, and is validated on the way back in (`isClaimMap`). The same claim always leads to the same map: two claims that differ only in spacing or capitalisation are the same claim, the same way the saved list treats them.

## Your maps: rename, delete, export

**Your maps** lists every map saved in this browser, whether it started from a paper or from your own claim. **Open** shows it in the panel it was built in.

- **Rename** gives a map a name of up to 200 characters. Without one, a map is named after its paper or its claim.
- **Delete map** asks first, then deletes the map with its links and review choices. Your papers are kept.
- **Remove claim**, next to each claim of a map built from a paper, takes the claim out of the map with its links, review choices and removed links. The claim stays in the list above the map, unticked: tick it and use **Find evidence** to map it afresh. A map built from your own claim has only that claim, so delete the map instead.
- **Export Markdown** downloads the map as a literature-review scaffold, with the same content as the full edition's export: the name, your own claim if the map starts from one, each claim, and for each link the relation, the review state (`VERIFIED` for Agree, `REJECTED` for Disagree, `UNREVIEWED`), the paper's title, the quote and the model's reason. A keyword match is labelled **Related, not judged** and quotes the first sentence of the paper that has a significant word of the claim, up to 500 characters, as the full edition does; the quote is empty when no sentence has one, as it is there. If the map came from a file and the paper is not in your collection, the export has the excerpt from the file, or says that the text was withheld from it.

**Delete paper**, under **Your papers**, deletes a paper's record, text and claims from this browser. The PDF on your computer is not touched. Its links go from every map, with their review choices. A map that *started* from the paper is deleted too, because all of its claims are the paper's; the confirmation names that map and counts the other links before anything happens. If the browser refuses to delete the paper, the page says so, and the paper and all maps stay as they were. If the PDF is still in the remembered folder, **Check for new papers** adds it again as a new paper.

## Map files: keep a map, or move it to another browser

**Save map to file** downloads one map as a `.claimatlas-map.json` file. **Open map file** adds it to the maps in this browser, or in another browser or on another computer. Both work on your computer only; nothing is uploaded.

| A map file holds | It does not hold |
|---|---|
| the map's name and its claims | the PDFs |
| the links, with relation, quote and the model's reason | the papers' extracted text |
| your Agree and Disagree choices, and which links you removed | your other maps, drafts and settings |
| the title of each paper the map uses | file names and folder names |
| a fingerprint of each PDF (a SHA-256 hash, which cannot be turned back into the paper) | the downloaded model |

A keyword match has no quote. This browser keeps the matching passage, but a file carries only an excerpt of at most 280 characters, and never more than half of the passage.

**Never a paper's whole text.** Every link of the map is in the file, with its paper's title, its relation and your choice. Quotes are written in full, however long. Only with a very short paper, such as a one-paragraph abstract, can a quote be the whole text, or can the quotes, reasons and excerpts in the file add up to it. Then no more is withheld than it takes: first the excerpt of a keyword match, then a quote. A withheld quote is not shortened or replaced. The file holds only its place in the text and its SHA-256 hash, the page says how many links this concerns when you save, and the opened map shows **Exact quote withheld from the map file** on the link. The quote needs the original PDF: add it under **Your papers**, and exactly that quote is read from the paper's text again.

**When a map cannot be saved to a file.** The map's name, the paper titles, the claims and the model's reasons are in every map file, and so is a quote that could not be restored later because its paper is not in your collection. With a very short paper, these can be its whole text without any quote: for example a paper that is only a title and an abstract whose sentences are the claims of the map. No map file can keep all of them without repeating that paper, so Lite saves none. The page names the paper and which of these texts repeat it, nothing is downloaded, and the map in this browser stays as it is. **Export Markdown** still works.

**What counts as the whole text.** Only letters and digits are compared, so missing line breaks or punctuation make no difference. A file holds a whole paper when pieces found in its texts cover all of the paper. A piece is at least 12 letters in a row, a whole phrase between two punctuation marks or line breaks, or everything that is still missing between two covered parts. Pieces may overlap in the paper: after a quote that ends in "Adults", the sentence "Adults only." in a reason covers the missing "only". Each stretch of a text in the file counts once, so a sentence that the paper has twice must be in the file twice. The headings "Abstract" and "Introduction" count as covered. A quote that lacks a real part of the paper is kept, however long it is. A map that is saved again while its papers are not in the collection cannot be checked, because there is no text to compare with.

**Without the papers.** A map opened where its papers are not in the collection shows its quotes and your choices as they were saved, and names the quotes that were withheld. Lite cannot check those quotes there, and says so next to each one. **Find evidence** is off, because looking for evidence means reading the papers, and the page lists which ones are missing.

**To use Find evidence again,** add the same PDF files under **Your papers**. Lite recognises them by their contents, whatever their names. When every paper of the map is ready, **Find evidence** comes back without a reload, and the quotes are checked against the papers' text as usual: a quote that is not there is hidden. A different copy of a paper (another version, or a PDF that was saved again) is not recognised. If you no longer have a paper that is linked as evidence, remove its links instead.

**If you delete all your data while a file is still being opened,** here or in another tab, its map is not added. Open the file again if you want it.

**One map per paper or claim.** If you already have a map of the same paper or claim, Lite asks before the file replaces it.

**When a file cannot be opened,** the page says why and changes nothing: it is not a map file, it is damaged, or it was saved by a newer version of Lite. Files from older versions are brought up to date as they are opened; one that is too old for that is refused with a message.

## Delete all my data

**Delete all my data**, under **Your data in this browser**, asks first and then deletes everything Lite saved in this browser: maps, the papers' text and claims, the claim drafts, the remembered folder and settings. It also empties Lite in other open tabs. It cannot be undone, so save the maps you want to keep to files first. If something could not be deleted, the page says what is left.

It does not touch your PDFs, files you downloaded, or data of other sites, including the full edition.

**The downloaded model is separate.** It holds none of your data and takes a long time to download again, so it is kept. Choose **Remove downloaded model** in Settings to delete it.

## Lite and the full edition

| | Full edition (repo root) | Lite (`lite/`) |
|---|---|---|
| Build | `npm run build` → Next.js standalone server | `npm run lite:build` → static files in `lite/out/` |
| Server, API, database | Next.js API routes, PostgreSQL, worker | none, plain static files |
| Data shipped | seed corpus, demo user, sample map | none: no corpus, seed, PDF or sample map |
| Accounts, billing | sign-in, credits | none |
| Where user data lives | PostgreSQL | only this browser: `localStorage` for workspace state, IndexedDB for papers and their text, and the browser cache for downloaded model files |

Lite runs as a separate Next.js static export (`lite/app`, `lite/next.config.ts`). It uses the repository's `node_modules` to build and stores its own browser data.

## Network calls

Lite may make only these calls (PRD §5). The page lists them under the promise:

1. Loading the page itself.
2. The model download from Hugging Face and GitHub, after the user agrees.
3. Example PDFs from arXiv, only after you click **Try an example collection**.

Reading PDFs makes no network call: pdf.js runs in a Web Worker served with the page, with no font, CMap or WebAssembly downloads. There are no third-party scripts, analytics, tracking or error reporting. The list in `lib/network-policy.ts` drives the first-screen disclosure and its browser test. The browser sends ordinary GET requests for pinned model files and example PDFs. Paper text, search queries and model judgments stay in the browser.

## Local judging

ClaimAtlas Lite uses [Phi-4-mini-instruct in WebLLM's q4f16 format](https://huggingface.co/mlc-ai/Phi-4-mini-instruct-q4f16_1-MLC/tree/c2ecf2bf3a81d201ccdbfb9019d67fb8f0dede52). The pinned files and WebGPU library total about 2.2 GB. The model requires a compatible WebGPU adapter with 16-bit shader support. WebLLM constrains its response to a JSON schema, and Lite checks the relation, the short reason, and the exact quote against the extracted passage.

1. In **Settings**, choose **Enable local judging**. The browser shows the model name and download size before requesting any model files.
2. Choose **Download model** to agree. **Continue with keywords** or Escape skips the download. During a download, **Stop download** cancels the current transfer and keeps any already saved files for an explicitly approved retry.
3. When all model files are available, the browser starts a worker using its local cache. Reloading reuses a complete cache without requesting model files. If files are missing on a later visit, the browser asks again before downloading them.
4. Choose **Remove downloaded model** in Settings to free that space, including any partial download. Lite reports the outcome and keeps the saved workspace, paper database and unrelated browser caches intact.

**Find related papers** searches finished papers using the retained paper records and extracted text from the LRR-3 collection format. Discovery reads the two stores in one read-only transaction. An empty workspace shows that there are no processed papers to search. With compatible WebGPU and a loaded model, a candidate can show a judged relation only when the model returns a valid record with a word-for-word quote from its source. Without a loaded model, or if a particular judgment fails, keyword matches are labeled **Related, not judged**. Declining consent, missing WebGPU, a download failure and a startup failure all leave keyword discovery available.

## Local data

Lite keeps workspace metadata in this browser's `localStorage`, under keys that start with `claimatlas-lite:` (`lib/local-state.ts`):

- `claimatlas-lite:state` holds a versioned envelope: `{ schemaVersion, savedAt, state }`. The current `schemaVersion` is `1`.
- **Reload:** the state is read back on every page load. A first visit creates and saves an empty workspace, and the page says that it was just created. A panel that reads the stored maps while it opens never creates the workspace, so that message is not lost.
- **Upgrades:** an older `schemaVersion` is upgraded one step at a time through `MIGRATIONS`, then saved in the current format. A later slice that changes the shape must bump `CURRENT_SCHEMA_VERSION` and add a migration from the previous version.
- **Damaged or incompatible data:** unreadable data, data in an unexpected shape, or data written by a newer Lite version is never guessed at and never erased automatically. The page shows an alert that explains the problem, with **Reset Lite data in this browser**. Reset removes only `claimatlas-lite:` keys and starts an empty workspace.
- **Blocked or full storage:** the page says that nothing will be kept, and offers **Try again**. No storage error is thrown to the page.
- **Isolation:** Lite never reads, writes or removes keys outside its prefix. The full edition's keys (`claimatlas.*`) are untouched even when both run on the same origin, for example during development.
- `claimatlas-lite:drafts` holds the claim drafts — the auto-draft and the list of saved drafts — in their own versioned envelope (`lib/drafts/store.ts`). They have a key of their own so that drafts that cannot be read can be reset without touching the papers or the maps; a draft longer than 500 characters is never stored. The rules for a claim — the length limit and the way two claims are compared — live in `lib/claim-text.ts`, so the page, the store and the map read the same claim. `state.drafts` in the workspace envelope is not used.

- Maps are in `state.maps`. `lib/map/store.ts` and `lib/map/claim-store.ts` save the edits of one map; `lib/map/manage.ts` renames, deletes and adds maps and takes a deleted paper out of all of them, after the paper itself is gone. A re-check takes time, so its save names the saved map it started from, and the store keeps what other tabs changed in between. A review or a removal is refused when the saved map does not have the link any more, so a tab that still shows it cannot leave a choice behind for a link that is found afresh later; the page says so and stops showing the link. A choice that could not be saved goes with the next check's save (`waiting`), and the store decides there whether it still counts. A map may have a `title`, and a map from a file has `sources`: its papers with their fingerprints. Both fields are optional, so the envelope's version did not change.
- `lib/changes.ts` tells every panel, and through a `BroadcastChannel` every other Lite tab, about a deleted paper, a deleted map or an erasure. Running checks stop, so their results cannot bring deleted data back.
- `lib/erase.ts` is **Delete all my data** and **Reset Lite data in this browser**: it deletes the paper database and every `claimatlas-lite:` key. Cache Storage, where the model is, is not touched.

### Map files (`lib/map/map-file.ts`)

A file is `{ format: "claimatlas-lite-map", formatVersion, savedAt, map, papers }`. The current `formatVersion` is `1`. To change the shape, raise `MAP_FILE_VERSION` and add the step from the previous version to `MAP_FILE_MIGRATIONS`. A file is checked completely before anything is saved, and only known fields are read from it. `encodeMapFile` needs the papers with their text to see whether the file would hold all of it (`lib/map/whole-text.ts` has the definition); the text itself is never written. When the texts that every file holds are a whole paper by themselves, it throws `MapFileRefused`, which carries the message for the page. A judged link whose quote is withheld has it empty, with `withheld: { quote: { start, length, hash } }`; `verifyMapLinks` puts the quote back when the text at that place has that hash, and hides the link like any other unverified one when it has not. A keyword link whose excerpt is withheld has an empty `passage`. Links from a file carry `fromFile`, which is what lets their quotes be shown while their paper is absent.

### Paper collection (`lib/collection/`)

localStorage holds only a few MB, so papers live in IndexedDB, in a database named `claimatlas-lite` (`store.ts`):

- `papers`: one record per PDF: file name, folder path, size and dates (to find the file again), status (`waiting`, `processing`, `done`, `failed`), the failure reason, title, page count, and the paper's `claims` (empty before an abstract or introduction is found) and `claimsSource` (`"typeset"`, `"text"` or absent for older records) and `quotes`.
- `paperText`: the extracted text of each done paper.
- `folders`: the remembered folder's handle, which is the browser's permission to read it, not a copy of anything in it.

**Retained-data rule:** every write passes through `toStoredPaper` / `toStoredText` (`records.ts`). They keep only the fields listed in `RETAINED_PAPER_FIELDS` and reject any `Blob`, `File`, `ArrayBuffer` or typed array, so PDF bytes cannot reach storage. A PDF is read from disk when it is processed (from the remembered folder, or from the file picked in this visit). Its bytes go to the worker and are released when reading ends. `state.papers` in the localStorage envelope is not used.

**Same paper:** a picked or discovered PDF is the same as a kept paper when it has the same contents (a SHA-256 hash of the file), or, in the remembered folder, the same path. File names, sizes and modification times are not used to decide this: different papers can share them, and copies report a new modification time for unchanged contents. Every time a paper is read from the remembered folder, including on Retry, the file is identified from its contents again, so a file replaced by a copy of another kept paper fails as a duplicate instead of being kept twice. A file over the size limit is never read, so it is identified by its place, size and date only.

**Processing** (`collection.ts`, `extractor.ts`, `pdf-worker.ts`, `extract.ts`): one paper at a time in a Web Worker, with a two-minute limit per paper. A paper that was being read when the page closed is read again on the next visit. **Reset Lite data in this browser** also deletes the `claimatlas-lite` database. It also clears **Find related papers**: a running search or judgment is cancelled, and the typed claim and its results are dropped. The model worker is told to stop the running judgment. The downloaded model files and the loaded model stay, so judging works again without another download or start.

Later slices read ready papers through `PaperCollection.readyPapers()` and `readText(id)`, and can `subscribe` to changes as more papers finish.

## Commands

```sh
npm run lite:dev        # dev server on http://localhost:3200
npm run lite:build      # static export to lite/out, prune the worker source copy, then the artifact check
npm run lite:check      # artifact check only (lite/scripts/check-artifact.mjs)
npm run lite:serve      # serve lite/out on http://127.0.0.1:3200, like a static host
npm run lite:test:e2e   # browser tests against the built site (needs lite:build first)
```

Unit tests for storage, claims, the map rules, the collection, the model contract, keyword discovery and the artifact check run with the rest of the repo's unit tests (`npm test`): `tests/unit/lite-local-state.test.ts`, `tests/unit/lite-collection.test.ts`, `tests/unit/lite-claims.test.ts`, `tests/unit/lite-map.test.ts`, `tests/unit/lite-drafts.test.ts`, `tests/unit/lite-claim-map.test.ts`, `tests/unit/lite-model.test.ts`, `tests/unit/lite-map-store.test.ts` (edits from two tabs), `tests/unit/lite-map-file.test.ts` (round trip, versions, damaged files, what counts as a paper's whole text), `tests/unit/lite-markdown.test.ts` (the same map through the full edition's export route and Lite's, compared as text), `tests/unit/lite-manage.test.ts` (rename, delete, the paper cascade, erasure) and `tests/unit/lite-artifact-check.test.ts`. Test PDFs (text, scanned, blank, broken) are generated by `test-support/pdfs.ts`; none are committed.

## What the checks guarantee

- **Artifact check** (`lite:build` / `lite:check`): the output contains only page file types (no PDF, JSON data or database files), a 1 MB limit for regular page files, a 2.5 MB limit for the pdf.js reader script (recognised by its own error text) and a 6.5 MB limit for the deferred WebLLM runtime, no full-edition route, no `/api/` call, no sign-in, account or billing route, no analytics, tracking, beacon or error-reporting code, no corpus paper title from `prisma/corpus/manifest.json`, no demo user, no sample map, and only the pinned model asset URLs plus inert library and framework references (documentation links, XML namespaces, and the placeholder URL bases pdf.js passes to the URL parser). Turbopack also copies each worker's TypeScript source into `_next/static/media/`. Nothing refers to those copies, so `scripts/prune-worker-source.mjs` deletes them before the check, and only when no output file names them.
- **Collection browser tests** (`lite/e2e/collection.spec.ts`): folder path (a real directory handle from the origin-private file system stands in for the folder dialog): pick, remember across reload, **Check for new papers** without duplicates, a different same-named and same-sized PDF in a subfolder added as a new paper, Retry reading a file fixed in the folder during the same visit. Multi-file path (folder API removed): scanned, broken and blank PDFs fail with their reasons; after a reload, waiting and failed papers ask for their files and continue; picking the same files again adds nothing, while a different same-named and same-sized PDF is added; **Pick a corrected copy** retries a failed paper in the same visit. Storage holds records and text only (no binary data, no Cache Storage or OPFS copies). Reset deletes the collection and clears the claim and results under **Find related papers**. No network call beyond the page and its scripts. **30-PDF responsiveness**, for both paths: 30 PDFs of 20 pages, about 1 MB each. The test checks that the first paper's text can be opened before the rest are done and that progress counts up paper by paper. It fails if a 50 ms timer is delayed by 200 ms or more, or if any main-thread task takes 200 ms or more. Measurements are printed and attached to the test result.
- **Browser tests** (`lite/e2e/shell.spec.ts`, `lite/e2e/model.spec.ts`, `lite/e2e/map.spec.ts` and `lite/e2e/claim-map.spec.ts`): the first screen shows the exact promise and disclosure. State survives reloads and leaves full-edition keys alone. Corrupt and newer-version state fail visibly and reset without an uncaught error. Loading the shell uses same-origin GETs. The model tests stage small fixture responses and verify exact request URLs after consent, zero model requests after a decline or when reusing the cache, removal isolation, and keyword links across the fallback paths. They also check that Reset cancels a running search, stops a running judgment in the model worker and can judge again without another download, and that the consent dialog and discovery panel get their styles. The map tests cover the slice end to end: claims offered only from abstract and introduction sections the parser identifies (by the PDF's typesetting or, when the headings are set like the body, by the text fallback), with preselection (including inline abstracts and unnumbered boundaries), the root paper never appearing as a source, keyword-only maps labelled **Related, not judged**, a judged link shown with relation, quote and reason, Agree/Remove persistence across a reload, a link removed in one tab not coming back when the other tab re-checks the map with **Find evidence** (the saved map is read from storage before ranking, so the freed link slot refills from the papers still in the collection), a paper whose stored claims are offered without re-reading its text, a selected claim that waits for its first link surviving another tab's checkbox edit and gaining its link when a matching paper is added, and a tick made in one tab after another opened surviving the same-list edit across a reload, a real PDF ingested through the page that becomes pickable and reviewable without a reload and joins the map on re-check, a delayed re-check where a link removed mid-run stays removed and switching roots restores the controls, and a judgment whose quote no longer matches the stored text being suppressed immediately on reopening with a diagnosable message and its review choice kept. The claim-map tests cover the personal-claim slice: the auto-draft surviving a reload and being cleared on purpose, a claim of 501 characters refused with a visible error while the valid draft is kept, a saved draft reused, deleted and never saved twice, unreadable drafts reset with a message while the workspace is untouched, a map built from the claim with every paper of the collection as a source, keyword-only links labelled **Related, not judged**, a review choice surviving a reload, and a judged link shown with its relation and its exact quote. They also cover the guarantees around that map: a first visit says that a new workspace was just created, a link whose quote is gone stays hidden when another link is reviewed, no map is shown when the papers cannot be read to verify it, the map and the message about it disappear when the claim changes, a check that answers after the claim changed is dropped, the judgments that were suppressed in a build are reported, **Find evidence** keeps the removals and the reviews when the workspace cannot be opened, **Find evidence** keeps the removals and the reviews that the browser refused to save, a removal and a review made while a check runs are kept when the workspace is damaged, **Use this draft** never shows the map of another claim, **Use this draft** keeps the map on the screen when the workspace cannot be opened, and the complaint about a map that was not verified goes when the papers can be read again. Non-colour state (written-out labels, `aria-pressed`) is checked in both paths.
- **Management browser tests** (`lite/e2e/manage.spec.ts`), with real PDFs: rename, Markdown export, save to a file, **Delete all my data** (with a remembered folder, drafts and settings, and the model kept), open the file without its papers, and **Find evidence** coming back when the same PDFs are added. Also a map of the user's own claim, files that cannot be opened, replacing a map only after a confirmation, a quote that is a paper's whole text withheld from the file and restored from the PDF, a map that cannot be saved to a file because its title and claims are a paper's whole text, choices made in a tab that still shows a removed claim or link or a judgment that another tab has replaced (also when an earlier check could not be saved, through the next one that is), deleting a paper or a map while another tab shows it or a check runs, and removing a claim.

The browser tests must also pass below a base path, because the daily preview runs them that way. Set `CLAIMATLAS_LITE_BASE_PATH=/mba-isba2438` for both `npm run lite:build` and `npm run lite:test:e2e`.
