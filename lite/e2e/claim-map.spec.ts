import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { MODEL_ASSETS } from "../lib/model/assets.mjs";
import { DRAFTS_KEY, MAX_CLAIM_CHARACTERS } from "../lib/drafts/store";
import { STATE_KEY } from "../lib/local-state";

// Browser tests for building a map from a claim of the user's own (Linear LRR-6).
//
// The tests seed the collection through the same indexedDB stores the
// collection panel writes while processing PDFs, then use only the page: typing
// a claim, saving it, reusing it, deleting it, building the map and reviewing
// its links.

const CLAIM = "Restored marshes store more carbon in their soils.";
const OTHER_CLAIM = "Coastal wetlands retain carbon in their soils.";
const sourceTitle = "Carbon report";
const sourceText = "Coastal wetlands retain carbon in their soils for many centuries.";
const otherTitle = "Restoration review";
const otherText = "Earlier surveys found the same retention of carbon in restored marshes.";

const claimRegion = (page: Page) => page.getByRole("region", { name: "Build a map from your own claim" });

type Seeded = { id: string; title: string; text: string };

async function seedPapers(page: Page, papers: Seeded[]) {
  await page.evaluate((input) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("claimatlas-lite", 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const name of ["papers", "paperText"]) {
        if (!database.objectStoreNames.contains(name)) database.createObjectStore(name, { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains("folders")) database.createObjectStore("folders", { keyPath: "key" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const tx = database.transaction(["papers", "paperText"], "readwrite");
      for (const paper of input) {
        tx.objectStore("papers").put({
          id: paper.id,
          title: paper.title,
          fileName: `${paper.id}.pdf`,
          status: "done",
          claims: [],
          claimsSource: null,
        });
        tx.objectStore("paperText").put({ id: paper.id, text: paper.text });
      }
      tx.oncomplete = () => { database.close(); resolve(); };
      tx.onerror = () => { database.close(); reject(tx.error); };
    };
  }), papers);
}

function fakeGpu(context: BrowserContext, available: boolean) {
  return context.addInitScript((enabled) => {
    Object.defineProperty(navigator, "gpu", {
      value: enabled ? { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) } : undefined,
    });
  }, available);
}

/** Replaces the stored text of a paper, as a later re-extraction would. */
async function setPaperText(page: Page, id: string, text: string) {
  await page.evaluate(([paperId, value]) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("claimatlas-lite", 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const name of ["papers", "paperText"]) {
        if (!database.objectStoreNames.contains(name)) database.createObjectStore(name, { keyPath: "id" });
      }
      if (!database.objectStoreNames.contains("folders")) database.createObjectStore("folders", { keyPath: "key" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const tx = database.transaction(["paperText"], "readwrite");
      tx.objectStore("paperText").put({ id: paperId, text: value });
      tx.oncomplete = () => { database.close(); resolve(); };
      tx.onerror = () => { database.close(); reject(tx.error); };
    };
  }), [id, text]);
}

/** Makes the collection unreadable, as a browser that refuses the database would. */
async function breakCollection(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperty(indexedDB, "open", {
      configurable: true,
      value: () => {
        throw new DOMException("The browser refused to open the collection.", "UnknownError");
      },
    });
  });
}

/** Lets the collection be opened again, after it was broken. */
async function mendCollection(page: Page) {
  await page.evaluate(() => {
    delete (indexedDB as unknown as Record<string, unknown>).open;
  });
}

/** Makes the browser refuse to write the workspace, as a full storage would. */
async function refuseWorkspaceWrites(page: Page) {
  await page.evaluate((key) => {
    const prototype = Object.getPrototypeOf(window.localStorage) as Storage;
    const original = prototype.setItem;
    prototype.setItem = function setItem(name: string, value: string) {
      if (name === key) throw new DOMException("The storage is full.", "QuotaExceededError");
      return original.call(this, name, value);
    };
  }, STATE_KEY);
}

/**
 * Holds a write lock on the paper store, as a browser that is busy with the
 * papers would. A read of the papers cannot finish while the lock is held.
 */
async function holdPaperStore(page: Page) {
  await page.evaluate(() => {
    const holder = { open: true };
    (window as unknown as { __paperHold: typeof holder }).__paperHold = holder;
    const request = indexedDB.open("claimatlas-lite", 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      for (const name of ["papers", "paperText"]) {
        if (!database.objectStoreNames.contains(name)) database.createObjectStore(name, { keyPath: "id" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(["paperText"], "readwrite");
      const store = transaction.objectStore("paperText");
      // A request that is asked for again in every answer keeps the
      // transaction alive, so the store stays locked until it is released.
      const keep = () => {
        const held = store.get("__hold__");
        held.onerror = () => {};
        held.onsuccess = () => {
          if (!holder.open) return;
          keep();
        };
      };
      keep();
    };
  });
}

/** Releases the lock on the paper store. */
async function releasePaperStore(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __paperHold: { open: boolean } }).__paperHold.open = false;
  });
}

/** A local-model worker double that answers every judge with the same answer. */
async function fakeModelWorker(
  context: BrowserContext,
  judgment:
    | { kind: "judged"; relation: string; quote: string; reason: string }
    | { kind: "unverified"; reason?: "quote-not-found" },
  judgeDelayMs = 0,
) {
  await context.addInitScript(({ answer, delay }) => {
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (args[1]?.name !== "claimatlas-lite-model") return Reflect.construct(target, args);
        const events = new EventTarget();
        return Object.assign(events, {
          postMessage(command: { id: number; kind: string }) {
            const reply = command.kind === "load"
              ? { id: command.id, kind: "ready" }
              : { id: command.id, kind: "judgment", judgment: answer };
            const send = () => events.dispatchEvent(new MessageEvent("message", { data: reply }));
            if (command.kind === "load" || !delay) queueMicrotask(send);
            else setTimeout(send, delay);
          },
          terminate() { /* nothing to free in the test double */ },
        });
      },
    });
  }, { answer: judgment, delay: judgeDelayMs });
}

/** Serves the model asset requests locally; the page makes no other network call. */
async function serveModelAssets(context: BrowserContext, status = 200) {
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (MODEL_ASSETS.some(({ url: asset }) => asset === url)) {
      await route.fulfill({ status, body: "{}", contentType: "application/octet-stream" });
      return;
    }
    await route.continue();
  });
}

async function enableModel(page: Page) {
  await page.getByRole("button", { name: "Enable local judging" }).click();
  const prompt = page.getByRole("dialog");
  await prompt.getByRole("button", { name: "Download model" }).click();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
}

async function readStorage(page: Page, key: string) {
  return page.evaluate((k) => window.localStorage.getItem(k), key);
}

test("the claim is kept as an auto-draft, survives a reload and can be cleared", async ({ page }) => {
  await page.goto(".");
  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await expect(region.getByTestId("claim-counter")).toHaveText(`${CLAIM.length} / ${MAX_CLAIM_CHARACTERS} characters`);

  // The claim comes back after a reload.
  await page.reload();
  await expect(claimRegion(page).getByLabel("Your claim")).toHaveValue(CLAIM);

  // It can be cleared on purpose, and stays cleared.
  await claimRegion(page).getByRole("button", { name: "Clear draft" }).click();
  await expect(claimRegion(page).getByLabel("Your claim")).toHaveValue("");
  await page.reload();
  await expect(claimRegion(page).getByLabel("Your claim")).toHaveValue("");
});

test("a claim longer than 500 characters is refused with a visible error, and the valid draft is kept", async ({ page }) => {
  await page.goto(".");
  const region = claimRegion(page);
  const input = region.getByLabel("Your claim");

  await input.fill("x".repeat(MAX_CLAIM_CHARACTERS));
  await expect(region.getByTestId("claim-error")).toHaveCount(0);
  await expect(region.getByRole("button", { name: "Save draft" })).toBeEnabled();

  await input.fill("x".repeat(MAX_CLAIM_CHARACTERS + 1));
  const error = region.getByTestId("claim-error");
  await expect(error).toBeVisible();
  await expect(error).toHaveAttribute("role", "alert");
  await expect(error).toContainText(String(MAX_CLAIM_CHARACTERS));
  // The claim cannot be saved or built while it is too long.
  await expect(region.getByRole("button", { name: "Save draft" })).toBeDisabled();
  await expect(region.getByRole("button", { name: "Build evidence map" })).toBeDisabled();

  // The valid claim that was already written is not lost: the stored draft
  // still holds it, and it comes back after a reload.
  const stored = JSON.parse((await readStorage(page, DRAFTS_KEY))!) as { state: { auto: string } };
  expect(stored.state.auto).toHaveLength(MAX_CLAIM_CHARACTERS);
});

test("a saved draft can be reused and deleted, and the same claim is never saved twice", async ({ page }) => {
  await page.goto(".");
  const region = claimRegion(page);
  await expect(region.getByTestId("drafts-empty")).toBeVisible();

  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Save draft" }).click();
  await expect(region.getByTestId("saved-draft")).toHaveCount(1);
  await expect(region.getByTestId("saved-draft").first()).toContainText(CLAIM);
  await expect(region.getByTestId("draft-notice")).toContainText("Draft saved.");

  // The same claim is not saved twice, and the saved draft is not changed.
  await region.getByRole("button", { name: "Save draft" }).click();
  await expect(region.getByTestId("saved-draft")).toHaveCount(1);
  await expect(region.getByTestId("draft-notice")).toContainText("already in your saved drafts");

  // The saved draft survives a reload and can be reused.
  await page.reload();
  const after = claimRegion(page);
  await expect(after.getByTestId("saved-draft")).toHaveCount(1);
  await after.getByLabel("Your claim").fill("");
  await after.getByTestId("saved-draft").getByRole("button", { name: "Use this draft" }).click();
  await expect(after.getByLabel("Your claim")).toHaveValue(CLAIM);

  // It can be deleted, and the empty state is clear.
  await after.getByTestId("saved-draft").getByRole("button", { name: /^Delete the saved draft/ }).click();
  await expect(after.getByTestId("saved-draft")).toHaveCount(0);
  await expect(after.getByTestId("drafts-empty")).toBeVisible();
  await page.reload();
  await expect(claimRegion(page).getByTestId("drafts-empty")).toBeVisible();
});

test("drafts that cannot be read are reset and the page says so, without an uncaught error", async ({ page }) => {
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  await page.goto(".");
  // The workspace is created on the first load; wait for it, so the value
  // read below is the one the page keeps.
  await expect(page.getByTestId("local-state-ok")).toBeVisible();
  const workspace = await readStorage(page, STATE_KEY);
  // The damage is written before the page's own code runs, so the page finds
  // the drafts unreadable when it opens them.
  await page.addInitScript((key) => window.localStorage.setItem(key, "{not json"), DRAFTS_KEY);
  await page.reload();

  const region = claimRegion(page);
  const notice = region.getByTestId("draft-notice");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Your saved drafts could not be read");
  await expect(notice).toContainText("reset");
  // The rest of the workspace is untouched: the papers and the maps stay.
  expect(await readStorage(page, STATE_KEY)).toBe(workspace);
  await expect(region.getByTestId("drafts-empty")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a map is built from the claim, and its review choices survive a reload", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();

  const links = region.getByTestId("claim-map-link");
  await expect(links.first()).toBeVisible();
  expect(await links.count()).toBeGreaterThanOrEqual(2);
  // Every paper of the collection is a source: the root is the claim, so no
  // paper is excluded as the source of its own claim.
  await expect(region.locator('[data-testid="claim-map-link"][data-source="src"]')).toHaveCount(1);
  await expect(region.locator('[data-testid="claim-map-link"][data-source="other"]')).toHaveCount(1);
  // Without a model the matches are keyword matches, labelled as such.
  await expect(region.getByText("Related, not judged", { exact: true }).first()).toBeVisible();
  await expect(region.getByText("Supports", { exact: true })).toHaveCount(0);

  // The review is written out, not shown by colour alone.
  const first = links.first();
  await first.getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(first.getByText("You agree with this link.")).toBeVisible();
  await expect(first.getByRole("button", { name: /^Agree with the link/ })).toHaveAttribute("aria-pressed", "true");

  // The claim and its map are still there after a reload.
  await page.reload();
  const after = claimRegion(page);
  await expect(after.getByLabel("Your claim")).toHaveValue(CLAIM);
  await expect(after.getByTestId("claim-map-link").first()).toContainText("You agree with this link.");
  await expect(after.getByRole("button", { name: "Find evidence" })).toBeVisible();
});

test("a judged link shows its relation and the quote found in the paper", async ({ context, page }) => {
  const judgment = {
    kind: "judged",
    relation: "Supports",
    quote: sourceText,
    reason: "The report documents retention in restored marshes.",
  } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();

  const link = region.getByTestId("claim-map-link").first();
  await expect(link).toBeVisible();
  await expect(link.getByTestId("link-relation")).toHaveText("Supports");
  // The quote is shown word for word as it stands in the stored paper text.
  await expect(link.getByTestId("link-quote")).toHaveText(sourceText);
  await expect(link).toContainText(`Model reason: ${judgment.reason}`);
});

test("a first visit says that a new Lite workspace was just created", async ({ page }) => {
  // The claim panel reads the stored maps while it opens. That read must not
  // create the workspace: the shell looks for one and tells a first-time
  // visitor about it.
  await page.goto(".");
  await expect(page.getByTestId("local-state-ok")).toContainText("A new Lite workspace was just created");
});

test("a link whose quote is gone stays hidden when another link is reviewed", async ({ context, page }) => {
  // Both papers carry the quote, so both links are judged.
  const judgment = {
    kind: "judged",
    relation: "Supports",
    quote: "carbon",
    reason: "The report documents the retention of carbon.",
  } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: "Coastal wetlands retain carbon in their soils." },
    { id: "other", title: otherTitle, text: "Earlier surveys found the same carbon retention." },
  ]);
  await page.reload();
  await enableModel(page);

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("link-relation")).toHaveCount(2);

  // The stored text of one paper changes, so its quote cannot be found any more.
  await setPaperText(page, "src", "Later scans re-extracted different soil data for this report.");
  await page.reload();

  const after = claimRegion(page);
  await expect(after.getByTestId("claim-map-hidden")).toContainText("1 link was hidden");
  await expect(after.getByTestId("claim-map-link")).toHaveCount(1);

  // Reviewing the link that is left must not bring the hidden link back.
  await after.getByTestId("claim-map-link").first().getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(after.getByTestId("claim-map-link")).toHaveCount(1);
  await expect(after.getByTestId("link-relation")).toHaveCount(1);
});

test("no map is shown when the papers cannot be read to verify it", async ({ context, page }) => {
  const judgment = {
    kind: "judged",
    relation: "Supports",
    quote: sourceText,
    reason: "The report documents retention in restored marshes.",
  } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link").first()).toBeVisible();

  // The collection cannot be opened any more, so the quotes of the saved map
  // cannot be checked against the stored text.
  await breakCollection(page);
  await page.reload();

  const after = claimRegion(page);
  await expect(after.getByTestId("claim-map-link")).toHaveCount(0);
  await expect(after.getByTestId("claim-problem")).toContainText("not verified");
});

test("the map belongs to the claim it was built from", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link").first()).toBeVisible();
  await expect(region.getByTestId("claim-status")).toContainText("evidence links for your claim");

  // Another claim: the map of the old claim is not shown under it, and the
  // page no longer says what the old claim found.
  await region.getByLabel("Your claim").fill("Something else entirely about whales.");
  await expect(region.getByTestId("claim-map-link")).toHaveCount(0);
  await expect(region.getByTestId("claim-status")).toHaveCount(0);
});

test("a check that answers after the claim changed is dropped", async ({ context, page }) => {
  const judgment = {
    kind: "judged",
    relation: "Supports",
    quote: "carbon",
    reason: "The report documents the retention of carbon.",
  } as const;
  await fakeGpu(context, true);
  // The judgment takes a moment, so the claim can be changed while it runs.
  await fakeModelWorker(context, judgment, 800);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: "Coastal wetlands retain carbon in their soils." },
    { id: "other", title: otherTitle, text: "Earlier surveys found the same carbon retention." },
  ]);
  await page.reload();
  await enableModel(page);

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-busy")).toBeVisible();

  // The claim changes while the check runs: the check is cancelled, the
  // controls come back, and the answer that comes later is dropped.
  await region.getByLabel("Your claim").fill("Something else entirely about whales.");
  await expect(region.getByTestId("claim-busy")).toHaveCount(0);
  await expect(region.getByRole("button", { name: "Build evidence map" })).toBeEnabled();
  await page.waitForTimeout(2_000);
  await expect(region.getByTestId("claim-map-link")).toHaveCount(0);
});

test("the judgments that were suppressed in a build are reported", async ({ context, page }) => {
  // The model names a quote that is not in any paper: the real worker passes
  // on a sanitized code, and the judgment is suppressed.
  const judgment = { kind: "unverified", reason: "quote-not-found" } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();

  await expect(region.getByTestId("claim-map-hidden")).toContainText("2 links were hidden");
  await expect(region.getByTestId("claim-map-hidden")).toContainText("not found word for word");
  // The keyword matches are still there, labelled as they are.
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);
  await expect(region.getByText("Related, not judged", { exact: true }).first()).toBeVisible();
});

test("Find evidence keeps the removals and the reviews when the workspace cannot be opened", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);

  // One link is agreed with, the other is removed.
  await region.getByTestId("claim-map-link").first().getByRole("button", { name: /^Agree with the link/ }).click();
  await region.getByTestId("claim-map-link").nth(1).getByRole("button", { name: /^Remove the link/ }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);

  // The workspace cannot be opened any more, so the saved map cannot be read.
  await page.evaluate((key) => window.localStorage.setItem(key, "{not json"), STATE_KEY);
  await region.getByRole("button", { name: "Find evidence" }).click();

  // The removal and the review of the map on the screen are kept: the check
  // falls back to the map it is showing.
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);
  await expect(region.getByTestId("review-state").first()).toContainText("You agree with this link.");
});

test("Find evidence keeps the removals and the reviews that storage refused to save", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);

  // The browser refuses to write the workspace from now on, as a browser with
  // a full storage would. The map that is on the screen is all that is left.
  await refuseWorkspaceWrites(page);

  // One link is agreed with, the other is removed. Neither can be stored.
  await region.getByTestId("claim-map-link").first().getByRole("button", { name: /^Agree with the link/ }).click();
  await region.getByTestId("claim-map-link").nth(1).getByRole("button", { name: /^Remove the link/ }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);
  await expect(region.getByTestId("review-state").first()).toContainText("You agree with this link.");

  // The check cannot store its result either, and it must not undo the
  // removal or the review that storage refused to save.
  await region.getByRole("button", { name: "Find evidence" }).click();
  await expect(region.getByTestId("claim-status")).toContainText("evidence links for your claim");
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);
  await expect(region.getByTestId("review-state").first()).toContainText("You agree with this link.");
});

test("a removal and a review made while a check runs are kept when the workspace is damaged", async ({ context, page }) => {
  const judgment = {
    kind: "judged",
    relation: "Supports",
    quote: "carbon",
    reason: "The report documents the retention of carbon.",
  } as const;
  await fakeGpu(context, true);
  // The judgment takes a moment, so the map can be edited while the check runs.
  await fakeModelWorker(context, judgment, 1_500);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);

  // The workspace cannot be opened any more, so the check cannot read or write
  // the saved map.
  await page.evaluate((key) => window.localStorage.setItem(key, "{not json"), STATE_KEY);
  await region.getByRole("button", { name: "Find evidence" }).click();
  await expect(region.getByTestId("claim-busy")).toBeVisible();

  // While the check runs, one link is agreed with and the other is removed.
  await region.getByTestId("claim-map-link").first().getByRole("button", { name: /^Agree with the link/ }).click();
  await region.getByTestId("claim-map-link").nth(1).getByRole("button", { name: /^Remove the link/ }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);

  // When the check finishes, the removal and the review are still there.
  await expect(region.getByTestId("claim-busy")).toHaveCount(0);
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);
  await expect(region.getByTestId("review-state").first()).toContainText("You agree with this link.");
});

test("Use this draft never shows the map of another claim", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();

  const region = claimRegion(page);
  // The map of the first claim, and the draft that keeps it.
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);
  await region.getByRole("button", { name: "Save draft" }).click();

  // The map of the second claim, with a review on it, and its own draft.
  await region.getByLabel("Your claim").fill(OTHER_CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);
  await region.getByTestId("claim-map-link").first().getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(region.getByTestId("review-state").first()).toContainText("You agree with this link.");
  await region.getByRole("button", { name: "Save draft" }).click();

  // The papers cannot be read while the store is locked, so the saved map of
  // the first claim takes a while to be verified.
  await holdPaperStore(page);
  await region.getByTestId("saved-draft").first().getByRole("button", { name: "Use this draft" }).click();
  await expect(region.getByLabel("Your claim")).toHaveValue(CLAIM);

  // The map of the other claim is not shown under this claim, not even while
  // the saved map of this claim is still being verified.
  await expect(region.getByTestId("claim-map-link")).toHaveCount(0);
  await expect(region.getByTestId("review-state")).toHaveCount(0);

  // When the papers can be read again, the map of this claim is shown, and it
  // carries no review of the other claim.
  await releasePaperStore(page);
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);
  await expect(region).not.toContainText("You agree with this link.");
});

test("Use this draft keeps the map on the screen when the workspace cannot be opened", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(2);
  // One link is removed, and the draft of the claim is kept.
  await region.getByTestId("claim-map-link").first().getByRole("button", { name: /^Remove the link/ }).click();
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);
  await region.getByRole("button", { name: "Save draft" }).click();

  // The workspace cannot be opened any more, so the saved map cannot be read.
  await page.evaluate((key) => window.localStorage.setItem(key, "{not json"), STATE_KEY);
  await region.getByTestId("saved-draft").getByRole("button", { name: "Use this draft" }).click();

  // The map on the screen is the map of this claim, so it is kept, and the
  // link that was removed does not come back with the next check.
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);
  await region.getByRole("button", { name: "Find evidence" }).click();
  await expect(region.getByTestId("claim-status")).toContainText("evidence links for your claim");
  await expect(region.getByTestId("claim-map-link")).toHaveCount(1);
});

test("the complaint about a map that was not verified goes when the papers can be read again", async ({ context, page }) => {
  const judgment = {
    kind: "judged",
    relation: "Supports",
    quote: sourceText,
    reason: "The report documents retention in restored marshes.",
  } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: "src", title: sourceTitle, text: sourceText },
    { id: "other", title: otherTitle, text: otherText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = claimRegion(page);
  await region.getByLabel("Your claim").fill(CLAIM);
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("claim-map-link").first()).toBeVisible();
  await region.getByRole("button", { name: "Save draft" }).click();

  // The collection cannot be opened any more, so the quotes of the saved map
  // cannot be checked against the stored text.
  await breakCollection(page);
  await page.reload();
  await expect(claimRegion(page).getByTestId("claim-problem")).toContainText("not verified");

  // The collection can be opened again: the map is verified and shown, and
  // the complaint about the map that was not verified is gone.
  await mendCollection(page);
  await claimRegion(page).getByTestId("saved-draft").getByRole("button", { name: "Use this draft" }).click();
  await expect(claimRegion(page).getByTestId("claim-map-link").first()).toBeVisible();
  await expect(claimRegion(page).getByTestId("claim-problem")).toHaveCount(0);
});
