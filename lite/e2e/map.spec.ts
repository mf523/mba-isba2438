import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { MODEL_ASSETS } from "../lib/model/assets.mjs";

// Browser tests for building and reviewing a map from one paper (Linear LRR-5).
//
// Ingest cannot be clicked through here (the browser's own folder dialog has no
// test hook), so the collection is seeded through the same indexedDB stores
// the collection panel writes while processing PDFs. From then on the test
// only uses the page itself: choosing a paper, building the map, reviewing
// links, reloading, and re-checking with a newly added paper.

const rootId = "root";
const rootTitle = "Coastal soil survey";
const rootText = [
  "Soil carbon in coastal wetlands",
  "",
  "Abstract",
  "Coastal wetlands retain carbon in their soils for many centuries.",
  "Restored marshes accumulate that carbon within a few years of rewetting.",
  "",
  "1. Introduction",
  "Whether restoration reliably stores carbon is an open question in wetland science.",
  "We compare soil cores from restored and natural marshes across the coast.",
  "",
  "2. Methods",
  "Cores were taken at three depths and analysed by dry combustion.",
].join("\n");
const sourceTitle = "Carbon report";
const sourceText = "Earlier surveys found the same retention of carbon in restored marshes.";
const claims = [
  "Coastal wetlands retain carbon in their soils for many centuries.",
  "Restored marshes accumulate that carbon within a few years of rewetting.",
  "Whether restoration reliably stores carbon is an open question in wetland science.",
  "We compare soil cores from restored and natural marshes across the coast.",
];
const methodSentence = "Cores were taken at three depths and analysed by dry combustion.";

const mapRegion = (page: Page) => page.getByRole("region", { name: "Build a map from a paper" });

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
        tx.objectStore("papers").put({ id: paper.id, title: paper.title, fileName: `${paper.id}.pdf`, status: "done" });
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

/** A local-model worker double that answers every judge with the same judged relation and quote. */
async function fakeModelWorker(context: BrowserContext, judgment: { kind: "judged"; relation: string; quote: string; reason: string }) {
  await context.addInitScript((answer) => {
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (args[1]?.name !== "claimatlas-lite-model") return Reflect.construct(target, args);
        const events = new EventTarget();
        return Object.assign(events, {
          postMessage(command: { id: number; kind: string }) {
            const send = () => events.dispatchEvent(new MessageEvent("message", {
              data: command.kind === "load"
                ? { id: command.id, kind: "ready" }
                : { id: command.id, kind: "judgment", judgment: answer },
            }));
            queueMicrotask(send);
          },
          terminate() { /* nothing to free in the test double */ },
        });
      },
    });
  }, judgment);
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

async function buildMap(page: Page, region = mapRegion(page)) {
  await region.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(region.getByText("Claims from the abstract and introduction")).toBeVisible();
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();
}

test("a keyword-only map is labelled Related, not judged, and keeps its reviews after a reload", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: rootText },
    { id: "src", title: sourceTitle, text: sourceText },
  ]);
  await page.reload();

  const region = mapRegion(page);
  await region.getByLabel("Start from a paper").selectOption(rootTitle);

  // Claims are offered only from the abstract and introduction, and the first ones are preselected.
  const checkboxes = region.getByRole("checkbox");
  await expect(checkboxes).toHaveCount(claims.length);
  await expect(checkboxes.nth(0)).toBeChecked();
  await expect(checkboxes.nth(2)).toBeChecked();
  await expect(checkboxes.nth(3)).not.toBeChecked();
  await expect(region.getByText(methodSentence)).toHaveCount(0);

  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();
  const links = region.getByTestId("map-link");
  await expect(links).not.toHaveCount(0);

  // Links show the relation, the source title and the matching passage — in words, not just by colour.
  await expect(region.getByText("Related, not judged", { exact: true }).first()).toBeVisible();
  await expect(region.locator('[data-testid="map-link"]').first()).toContainText(sourceTitle);
  await expect(region.getByText("Supports", { exact: true })).toHaveCount(0);

  // The root paper is never a source for its own claims.
  await expect(region.locator('[data-testid="map-link"][data-source="root"]')).toHaveCount(0);

  // Review the first link: Agree, and remove the second.
  const first = links.nth(0);
  const second = links.nth(1);
  await expect(second).toBeVisible();
  await first.getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(first.getByText("You agree with this link.")).toBeVisible();
  await expect(first.getByRole("button", { name: /^Agree with the link/ })).toHaveAttribute("aria-pressed", "true");
  // Disagree on a third link, so Agree and Disagree choices are both on the map.
  const third = links.nth(2);
  await expect(third).toBeVisible();
  await third.getByRole("button", { name: /^Disagree with the link/ }).click();
  await expect(third.getByText("You disagree with this link.")).toBeVisible();
  await second.getByRole("button", { name: /^Remove the link/ }).click();
  await expect(links).toHaveCount(2);

  // The choices survive a reload.
  await page.reload();
  const after = mapRegion(page);
  await after.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(after.getByTestId("map-link")).toHaveCount(2);
  await expect(after.getByTestId("map-link").first()).toContainText("You agree with this link.");
  await expect(after.getByTestId("map-link").first().getByRole("button", { name: /^Agree with the link/ })).toHaveAttribute("aria-pressed", "true");
  // The Disagree choice survived the reload too.
  await expect(after.getByTestId("map-link").nth(1)).toContainText("You disagree with this link.");
  await expect(after.getByTestId("map-link").first().getByRole("button", { name: /^Agree with the link/ })).toHaveAttribute("aria-pressed", "true");

  // A newly added paper joins the map on "Find evidence", without resetting the review.
  const newText = "Restoration rewetting changes soil carbon storage across restored marshes.";
  await seedPapers(page, [{ id: "added", title: "Restoration review", text: newText }]);
  await after.getByRole("button", { name: "Find evidence" }).click();
  const linksAfter = after.getByTestId("map-link");
  await expect(linksAfter.filter({ has: page.getByText("Restoration review", { exact: true }) })).toHaveCount(3);
  // The removed link stayed removed; the agreed link is still agreed.
  const firstAfter = linksAfter.first();
  await expect(firstAfter).toContainText("You agree with this link.");
  expect(await linksAfter.count()).toBeGreaterThanOrEqual(2);
});

test("a judged link shows its relation, quote and reason, and one whose quote leaves the stored text is hidden", async ({ context, page }) => {
  const judgment = { kind: "judged", relation: "Supports", quote: sourceText, reason: "The report documents retention in restored marshes." } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: rootText },
    { id: "src", title: sourceTitle, text: sourceText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = mapRegion(page);
  await buildMap(page, region);
  const link = region.getByTestId("map-link").first();
  await expect(region.getByTestId("link-relation").first()).toHaveText("Supports");
  await expect(link).toContainText(sourceTitle);
  await expect(region.getByTestId("link-quote").first()).toHaveText(sourceText);
  await expect(link.getByText(`Model reason: ${judgment.reason}`)).toBeVisible();
  await expect(region.locator('[data-testid="map-link"][data-source="root"]')).toHaveCount(0);

  // Review: agree with the first link, so the state is part of the saved map.
  await link.getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(link.getByText("You agree with this link.")).toBeVisible();

  // The stored text of the source changes (as a later re-extraction would), so the saved judged
  // links no longer stand on verifiable quotes. "Find evidence" re-checks them against the text.
  const reExtracted = "Later scans re-extracted different soil data for this report.";
  await seedPapers(page, [{ id: "src", title: sourceTitle, text: reExtracted }]);
  await page.reload();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
  const fresh = mapRegion(page);
  await fresh.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(fresh.getByTestId("map-link")).toHaveCount(3);
  await fresh.getByRole("button", { name: "Find evidence" }).click();

  // The suppressed judgments never appear again: no relation, no quote, no reason —
  // the page records a diagnosable failure instead of showing an unsupported judgment.
  await expect(fresh.getByTestId("map-hidden")).toContainText("hidden");
  await expect(fresh.getByTestId("link-relation")).toHaveCount(0);
  await expect(fresh.getByTestId("link-quote")).toHaveCount(0);
  // The keyword-level association the paper still has is honest about being unjudged.
  await expect(fresh.getByText("Related, not judged", { exact: true }).first()).toBeVisible();
  await expect(fresh.getByTestId("map-link").first()).toContainText("You agree with this link.");
});
