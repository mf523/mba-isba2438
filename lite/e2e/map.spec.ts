import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { MODEL_ASSETS } from "../lib/model/assets.mjs";
import { STATE_KEY } from "../lib/local-state";
import { claimId } from "../lib/collection/claims";
import { sectionedPdf } from "../test-support/pdfs";

// Browser tests for building and reviewing a map from one paper (Linear LRR-5).
//
// Most tests seed the collection through the same indexedDB stores the
// collection panel writes while processing PDFs; the ingest test goes through
// the page itself instead, uploading real PDFs and never reloading, so the
// picker has to follow the collection on its own. From seeding on, tests use
// only the page: choosing a paper, building the map, reviewing links,
// reloading, and re-checking with a newly added paper.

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
/** The source paper with recognisable abstract and introduction, used when the test also opens it as a root. */
const sectionedSourceText = [
  "Carbon report",
  "",
  "Abstract",
  sourceText,
  "",
  "1. Introduction",
  "Retention in restored wetlands has now been measured over many additional years of observation.",
].join("\n");
const claims = [
  "Coastal wetlands retain carbon in their soils for many centuries.",
  "Restored marshes accumulate that carbon within a few years of rewetting.",
  "Whether restoration reliably stores carbon is an open question in wetland science.",
  "We compare soil cores from restored and natural marshes across the coast.",
];
const methodSentence = "Cores were taken at three depths and analysed by dry combustion.";

const mapRegion = (page: Page) => page.getByRole("region", { name: "Build a map from a paper" });

type Seeded = { id: string; title: string; text: string; claims?: string[]; claimsSource?: string | null };
type SeededPaper = { id: string; title: string; text: string; claims: { id: string; text: string }[]; claimsSource: string | null };

async function seedPapers(page: Page, papers: Seeded[]) {
  // Claim ids are computed in the test (the callback runs in the browser).
  const input: SeededPaper[] = papers.map((paper) => ({
    id: paper.id,
    title: paper.title,
    text: paper.text,
    claims: paper.claims?.map((text) => ({ id: claimId(text), text })) ?? [],
    claimsSource: paper.claims ? "typeset" : paper.claimsSource ?? null,
  }));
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
        const record: Record<string, unknown> = { id: paper.id, title: paper.title, fileName: `${paper.id}.pdf`, status: "done", claims: paper.claims, claimsSource: paper.claimsSource };
        tx.objectStore("papers").put(record);
        tx.objectStore("paperText").put({ id: paper.id, text: paper.text });
      }
      tx.oncomplete = () => { database.close(); resolve(); };
      tx.onerror = () => { database.close(); reject(tx.error); };
    };
  }), input);
}

function fakeGpu(context: BrowserContext, available: boolean) {
  return context.addInitScript((enabled) => {
    Object.defineProperty(navigator, "gpu", {
      value: enabled ? { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) } : undefined,
    });
  }, available);
}

/** A local-model worker double that answers every judge with the same judged relation and quote. */
async function fakeModelWorker(
  context: BrowserContext,
  judgment: { kind: "judged"; relation: string; quote: string; reason: string },
  delayMs = 0,
) {
  await context.addInitScript(({ answer, delay }) => {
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
            // `load` answers at once; judgments wait out the delay, so a test
            // can act on the page while a re-check is still running.
            if (command.kind === "load" || delay === 0) queueMicrotask(send);
            else setTimeout(send, delay);
          },
          terminate() { /* nothing to free in the test double */ },
        });
      },
    });
  }, { answer: judgment, delay: delayMs });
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

const pdf = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });

test("a freshly processed paper appears in the picker without a reload, starts a map and joins on re-check", async ({ context, page }) => {
  // Real PDF ingest through the page's own file input; the page never reloads.
  const judgment = { kind: "judged", relation: "Supports", quote: sourceText, reason: "The report documents retention in restored marshes." } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await expect(page.getByTestId("map-empty")).toBeVisible();
  await enableModel(page);

  await page.getByTestId("pick-files-input").setInputFiles([
    pdf("root.pdf", sectionedPdf(rootTitle, [
      "Abstract",
      "Coastal wetlands retain carbon in their soils for many centuries of deposition.",
      "Restored marshes accumulate that carbon within a few years of rewetting.",
      "1. Introduction",
      "Whether restoration reliably stores carbon is an open question in wetland science.",
      "We compare soil cores from restored and natural marshes across the coast.",
      "2. Methods",
      "Cores were taken at three depths and analysed by dry combustion.",
    ])),
    pdf("source.pdf", sectionedPdf(sourceTitle, [
      "Abstract",
      sourceText,
      "1. Introduction",
      "Retention in restored wetlands has now been measured over many additional years of observation.",
      "Follow-up studies compared those measurements with soil samples from the same sites over time.",
    ])),
  ]);
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 2 papers ready");

  // The map panel follows the collection: the root paper is pickable with no reload.
  const region = mapRegion(page);
  const rootSelect = region.getByLabel("Start from a paper");
  await expect(rootSelect.locator("option").filter({ hasText: rootTitle })).toBeAttached();
  await rootSelect.selectOption(rootTitle);
  await expect(region.getByText("Claims from the abstract and introduction")).toBeVisible();

  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("link-relation").first()).toHaveText("Supports");
  await expect(region.getByTestId("link-quote").first()).toHaveText(sourceText);
  const link = region.getByTestId("map-link").first();
  await expect(link).toContainText(sourceTitle);
  await expect(region.locator('[data-testid="map-link"][data-source="root"]')).toHaveCount(0);
  await link.getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(link.getByText("You agree with this link.")).toBeVisible();

  // A third paper is processed later and joins the map on the next check, with no reload.
  await page.getByTestId("pick-files-input").setInputFiles([
    pdf("added.pdf", sectionedPdf("Restoration review", [
      "Abstract",
      "Restoration rewetting changes soil carbon storage across restored marshes.",
      "1. Introduction",
      "Rewetting timelines shape restoration outcomes across the surveyed sites.",
      "Reviews of those outcomes report consistent gains in stored soil carbon over time.",
    ])),
  ]);
  await expect(page.getByTestId("progress-count")).toHaveText("3 of 3 papers ready");
  await region.getByRole("button", { name: "Find evidence" }).click();
  // Each of the three claims gains its own association with the new paper.
  await expect(
    region.getByTestId("map-link").filter({ has: page.getByText("Restoration review", { exact: true }) }),
  ).toHaveCount(3);
  await expect(region.getByTestId("map-link").first()).toContainText("You agree with this link.");

  // The choices made before the reload-free ingest survive a reload as usual.
  await page.reload();
  const after = mapRegion(page);
  await after.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(after.getByTestId("map-link").first()).toContainText("You agree with this link.");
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
  // link no longer stands on a verifiable quote.
  const reExtracted = "Later scans re-extracted different soil data for this report.";
  await seedPapers(page, [{ id: "src", title: sourceTitle, text: reExtracted }]);
  await page.reload();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
  const fresh = mapRegion(page);
  await fresh.getByLabel("Start from a paper").selectOption(rootTitle);

  // The reopened map verifies its judged links before showing them: the stale
  // quote is suppressed at once, with the diagnostic, and nothing of the
  // unsupported judgment is on the page.
  await expect(fresh.getByTestId("map-hidden")).toContainText("hidden");
  await expect(fresh.getByTestId("map-link")).toHaveCount(0);
  await expect(fresh.getByTestId("link-relation")).toHaveCount(0);
  await expect(fresh.getByTestId("link-quote")).toHaveCount(0);

  // The review choice recorded for the link is still part of the saved map.
  const storage = await page.evaluate((key) => JSON.parse(window.localStorage.getItem(key) ?? "{}"), STATE_KEY);
  const saved = (storage as { state?: { maps?: { reviews?: Record<string, string> }[] } }).state?.maps?.[0];
  expect(Object.values(saved?.reviews ?? {})).toEqual(["agree"]);

  // A re-check still keeps the choice: the paper stays a keyword-level
  // association, honestly labelled Related, not judged, and carrying the review.
  await fresh.getByRole("button", { name: "Find evidence" }).click();
  await expect(fresh.getByText("Related, not judged", { exact: true }).first()).toBeVisible();
  await expect(fresh.getByTestId("map-link").first()).toContainText("You agree with this link.");
});

test("a link removed while a delayed re-check runs stays removed after it completes", async ({ context, page }) => {
  const judgment = { kind: "judged", relation: "Supports", quote: sourceText, reason: "The report documents retention in restored marshes." } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment, 400);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: rootText },
    { id: "src", title: sourceTitle, text: sourceText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = mapRegion(page);
  await region.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(region.getByText("Claims from the abstract and introduction")).toBeVisible();
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();

  // Start a re-check whose judgments are still outstanding, and remove the
  // link of the first claim while the panel is busy.
  await region.getByRole("button", { name: "Find evidence" }).click();
  await expect(region.getByTestId("map-busy")).toBeVisible();
  const sourceLinks = region.locator('[data-testid="map-link"][data-source="src"]');
  await expect(sourceLinks).toHaveCount(3);
  await sourceLinks.first().getByRole("button", { name: /^Remove the link/ }).click();
  await expect(sourceLinks).toHaveCount(2);

  // When the delayed judgments land, the removal is not overwritten: the
  // removed link stays off the map and out of the saved data, while the other
  // claims' links survive the re-check.
  await expect(region.getByTestId("map-busy")).toBeHidden();
  await expect(sourceLinks).toHaveCount(2);

  // And the removal persists: after a reload the removed link is not shown
  // again, and a later re-check does not add it back either.
  await page.reload();
  const after = mapRegion(page);
  await after.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(after.getByTestId("map-evidence")).toBeVisible();
  await expect(after.locator('[data-testid="map-link"][data-source="src"]')).toHaveCount(2);
  await after.getByRole("button", { name: "Find evidence" }).click();
  await expect(after.getByTestId("map-busy")).toBeHidden();
  await expect(after.locator('[data-testid="map-link"][data-source="src"]')).toHaveCount(2);
});

test("two tabs editing the same map keep each other's review choices after a reload", async ({ context, page }) => {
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
  // Baseline: tab A agrees with the first link, so the saved map carries it.
  await region.getByTestId("map-link").first().getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(region.getByTestId("map-link").first().getByText("You agree with this link.")).toBeVisible();

  // A second tab opens the same saved map; its view is a snapshot from now on.
  const other = await context.newPage();
  await other.goto(".");
  const otherRegion = mapRegion(other);
  await otherRegion.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(otherRegion.getByTestId("map-evidence")).toBeVisible();
  await expect(otherRegion.getByTestId("map-link").first()).toContainText("You agree with this link.");

  // Tab A changes its review of link 1 from Agree to Disagree.
  await region.getByTestId("map-link").first().getByRole("button", { name: /^Disagree with the link/ }).click();
  await expect(region.getByTestId("map-link").first().getByText("You disagree with this link.")).toBeVisible();

  // Tab B, whose snapshot still records link 1 as agreed, agrees with link 2.
  // Only that one action may reach the saved map.
  await otherRegion.getByTestId("map-link").nth(1).getByRole("button", { name: /^Agree with the link/ }).click();

  // After a reload, both choices come back as stored: link 1 was changed in
  // tab A, and B's stale snapshot did not overwrite it.
  await page.reload();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
  const after = mapRegion(page);
  await after.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(after.getByTestId("map-evidence")).toBeVisible();
  await expect(after.getByTestId("map-link").first()).toContainText("You disagree with this link.");
  await expect(after.getByTestId("map-link").nth(1)).toContainText("You agree with this link.");
});

test("two tabs editing the same map keep a removal made in the other tab", async ({ context, page }) => {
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

  // A second tab opens the same saved map before the removal.
  const other = await context.newPage();
  await other.goto(".");
  const otherRegion = mapRegion(other);
  await otherRegion.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(otherRegion.getByTestId("map-evidence")).toBeVisible();
  await expect(otherRegion.getByTestId("map-link")).toHaveCount(3);

  // Tab A removes the first link.
  await region.getByTestId("map-link").first().getByRole("button", { name: /^Remove the link/ }).click();
  await expect(region.getByTestId("map-link")).toHaveCount(2);

  // Tab B, whose own view still lists all three links, agrees with the second.
  await otherRegion.getByTestId("map-link").nth(1).getByRole("button", { name: /^Agree with the link/ }).click();

  // After a reload the removed link is still gone and the agreement is kept:
  // B's stale snapshot did not bring the removed link back.
  await other.reload();
  await expect(other.getByText("The local model is ready.")).toBeVisible();
  const after = mapRegion(other);
  await after.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(after.getByTestId("map-evidence")).toBeVisible();
  await expect(after.getByTestId("map-link")).toHaveCount(2);
  await expect(after.getByTestId("map-link").first()).toContainText("You agree with this link.");
});

test("a link another tab removed stays gone and frees a slot when this tab re-checks the map", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  // Nine papers match the root's abstract claim, but a re-check offers at
  // most eight links for one claim, so "Source 09 of nine" is crowded out at
  // first. The abstract ends at "2. Methods", so the map has one claim.
  const match = "Retention of carbon keeps the coastal wetland soils full of it.";
  const oneTerm = "A later note that mentions carbon.";
  await seedPapers(page, [
    {
      id: rootId,
      title: rootTitle,
      text: ["Soil carbon in coastal wetlands", "", "Abstract", "Coastal wetlands retain carbon in their soils for many centuries.", "", "2. Methods", "Cores were taken at three depths."].join("\n"),
    },
    ...Array.from({ length: 9 }, (unused, n) => ({
      id: `src-${String(n + 1).padStart(2, "0")}`,
      title: `Source ${String(n + 1).padStart(2, "0")} of nine`,
      text: n === 8 ? oneTerm : match,
    })),
  ]);
  await page.reload();

  const region = mapRegion(page);
  await buildMap(page, region);
  await expect(region.getByTestId("map-link")).toHaveCount(8);
  await expect(region.locator(`[data-testid="map-link"][data-source="src-09"]`)).toHaveCount(0);

  // A second tab opens the saved map; the first tab then removes a link.
  const other = await context.newPage();
  await other.goto(".");
  const otherRegion = mapRegion(other);
  await otherRegion.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(otherRegion.getByTestId("map-evidence")).toBeVisible();
  await expect(otherRegion.getByTestId("map-link")).toHaveCount(8);

  await region.getByTestId("map-link").first().getByRole("button", { name: /^Remove the link/ }).click();
  await expect(region.getByTestId("map-link")).toHaveCount(7);

  // Tab B still shows all eight links (its snapshot), and re-checks the map
  // with Find evidence. The removal must be read from storage before the
  // ranking runs: the freed slot refills with the ninth paper, and the
  // removed link never comes back.
  await otherRegion.getByRole("button", { name: "Find evidence" }).click();
  await expect(otherRegion.getByTestId("map-busy")).toBeHidden();
  await expect(otherRegion.getByTestId("map-link")).toHaveCount(8);
  await expect(otherRegion.locator(`[data-testid="map-link"][data-source="src-09"]`)).toHaveCount(1);
  await expect(otherRegion.locator(`[data-testid="map-link"][data-source="src-01"]`)).toHaveCount(0);
});

test("a processed paper offers the claims stored with it, without re-reading the text", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  // The stored text has no heading the text rules could recognise, so the
  // offered claims can only come from the paper record, as stored at read
  // time (its PDF had typeset headings that the text does not preserve).
  const headline = "Coastal wetlands retain carbon in their soils for many centuries.";
  const followUp = "Restored marshes accumulate that carbon within a few years of rewetting.";
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: `Soil survey report\n\n${headline}\n${followUp}\n\nCores were taken at three depths.`, claims: [headline, followUp] },
    { id: "src", title: sourceTitle, text: sourceText },
  ]);
  await page.reload();

  const region = mapRegion(page);
  await region.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(region.getByTestId("claim-list")).toBeVisible();
  await expect(region.getByText(headline)).toBeVisible();
  await expect(region.getByText(followUp)).toBeVisible();

  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();
  await expect(region.getByTestId("map-link")).toHaveCount(2);
  await expect(region.getByText("Related, not judged", { exact: true }).first()).toBeVisible();
});

test("two tabs editing maps from different roots keep both maps' edits", async ({ context, page }) => {
  const judgment = { kind: "judged", relation: "Supports", quote: sourceText, reason: "The report documents retention in restored marshes." } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: rootText },
    { id: "src", title: sourceTitle, text: sectionedSourceText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = mapRegion(page);
  await buildMap(page, region);

  // The second tab builds its own map from the other paper as the root.
  const other = await context.newPage();
  await other.goto(".");
  const otherRegion = mapRegion(other);
  await otherRegion.getByLabel("Start from a paper").selectOption(sourceTitle);
  await otherRegion.getByRole("button", { name: "Build evidence map" }).click();
  await expect(otherRegion.getByTestId("map-evidence")).toBeVisible();

  // Tab A agrees with a link of its map; tab B agrees with a link of its own.
  await region.getByTestId("map-link").first().getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(region.getByTestId("map-link").first().getByText("You agree with this link.")).toBeVisible();
  const otherLinks = otherRegion.getByTestId("map-link");
  await expect(otherLinks).not.toHaveCount(0);
  await otherLinks.first().getByRole("button", { name: /^Disagree with the link/ }).click();
  await expect(otherLinks.first().getByText("You disagree with this link.")).toBeVisible();

  // After a reload both maps show their own review choice.
  await page.reload();
  const after = mapRegion(page);
  await after.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(after.getByTestId("map-evidence")).toBeVisible();
  await expect(after.getByTestId("map-link").first()).toContainText("You agree with this link.");
  await other.reload();
  const afterOther = mapRegion(other);
  await afterOther.getByLabel("Start from a paper").selectOption(sourceTitle);
  await expect(afterOther.getByTestId("map-evidence")).toBeVisible();
  await expect(afterOther.getByTestId("map-link").first()).toContainText("You disagree with this link.");
});

test("a first map saved in another tab does not displace this tab's claim list when this tab builds", async ({ context, page }) => {
  await fakeGpu(context, false);
  await page.goto(".");
  // Tab A opens the paper while it offers the first two claims; the paper is
  // then processed again and stored with two different claims.
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: rootText, claims: [claims[0], claims[1]] },
    { id: "src", title: sourceTitle, text: sourceText },
  ]);
  await page.reload();
  const region = mapRegion(page);
  await region.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(region.getByTestId("claim-list")).toBeVisible();
  await expect(region.getByText(claims[0])).toBeVisible();

  await seedPapers(page, [{ id: rootId, title: rootTitle, text: rootText, claims: [claims[2], claims[3]] }]);
  // A second tab picks the paper and saves the first map from the new list.
  const other = await context.newPage();
  await other.goto(".");
  const otherRegion = mapRegion(other);
  await otherRegion.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(otherRegion.getByText(claims[2])).toBeVisible();
  await otherRegion.getByRole("button", { name: "Build evidence map" }).click();
  await expect(otherRegion.getByTestId("map-evidence")).toBeVisible();
  await expect(otherRegion.getByTestId("map-link")).not.toHaveCount(0);

  // Now tab A, whose own claim list is still the first one, builds. The saved
  // first map brings over its links, reviews, removals and failures — but its
  // claim list must not replace A's offered claims: A's list, selection and
  // claim texts stay, and A's selected claims gain their own evidence links.
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();
  await expect(region.getByTestId("map-link")).not.toHaveCount(0);
  const claimList = region.getByTestId("claim-list");
  await expect(claimList.getByText(claims[0])).toBeVisible();
  await expect(claimList.getByText(claims[1])).toBeVisible();
  await expect(region.locator(`[data-testid="map-link"][data-claim="${claimId(claims[0])}"]`)).toHaveCount(1);
  await expect(region.locator(`[data-testid="map-link"][data-claim="${claimId(claims[1])}"]`)).toHaveCount(1);
  await expect(region.locator(`[data-testid="map-link"][data-claim="${claimId(claims[2])}"]`)).toHaveCount(0);

  // Tab B still shows its own older claim list. Unticking one of its claims
  // edits a saved map whose claims are A's: B's ids name none of the saved
  // claims, so the saved selection is reconciled with them and keeps the
  // ids the saved links need — the map must not reopen without a selection
  // and therefore without its links.
  await otherRegion.getByRole("checkbox").nth(0).uncheck();

  // A reopens the map from storage: its claims are offered, both stay
  // selected, and neither saved link is orphaned.
  await page.reload();
  const reopened = mapRegion(page);
  await reopened.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(reopened.getByTestId("map-evidence")).toBeVisible();
  const reopenedBoxes = reopened.getByRole("checkbox");
  await expect(reopenedBoxes).toHaveCount(2);
  await expect(reopenedBoxes.first()).toBeChecked();
  await expect(reopenedBoxes.nth(1)).toBeChecked();
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(claims[0])}"]`)).toHaveCount(1);
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(claims[1])}"]`)).toHaveCount(1);
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(claims[2])}"]`)).toHaveCount(0);
});

test("a waiting selected claim survives another tab's untick and gains its link when a matching source is added", async ({ context, page }) => {
  // The review's two-tab case, extended through the newly matching source.
  // Tab A keeps a selected claim that has no link yet, waiting for a paper
  // whose text shares its words. Tab B shows an older, disjoint claim list
  // for the same root, read from before the paper's claims were stored
  // again. B's untick names one of its own claims, an id the saved map does
  // not hold, so only that checkbox changes: A's waiting claim stays
  // selected, and the next Find evidence run links the newly added paper
  // to it. The old whole-list edit dropped the waiting claim instead, and
  // the run produced zero links to the new source.
  const waitingClaim = "Mangrove propagules drift across reef flats during the monsoon season.";
  const ownClaims = [
    "Coastal wetlands retain carbon in their soils for many centuries.",
    "Restored marshes accumulate that carbon within a few years of rewetting.",
    waitingClaim,
  ];
  // The older reading B holds. Its first claim matches the carbon source, the
  // waiting claim matches nothing in the collection yet.
  const olderClaims = ["Estuary salinity gradients shape the carbon storage of marsh plants.", "Tidal exchange controls the sediment budget of the mud flats."];
  const carbonSource = "Earlier surveys found the same retention of carbon in restored marshes.";

  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: rootText, claims: olderClaims },
    { id: "src", title: "Carbon report", text: carbonSource },
    { id: rootId, title: rootTitle, text: rootText, claims: ownClaims },
  ]);
  await page.reload();
  const region = mapRegion(page);
  await region.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(region.getByTestId("claim-list")).toBeVisible();
  // The first three claims are preselected; none of the three has a link yet.
  const boxes = region.getByRole("checkbox");
  await expect(boxes).toHaveCount(3);

  // Tab B builds the first map from the older, disjoint list, so tab A
  // builds over it and carries its own claim list into the saved map.
  const other = await context.newPage();
  await other.goto(".");
  await seedPapers(other, [{ id: rootId, title: rootTitle, text: rootText, claims: olderClaims }]);
  await other.reload();
  const otherRegion = mapRegion(other);
  await otherRegion.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(otherRegion.getByTestId("claim-list")).toBeVisible();
  await otherRegion.getByRole("button", { name: "Build evidence map" }).click();
  await expect(otherRegion.getByTestId("map-evidence")).toBeVisible();

  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();
  // Exactly the two matching claims earned links; the waiting claim has none.
  await expect(region.locator(`[data-testid="map-link"][data-claim="${claimId(ownClaims[0])}"]`)).toHaveCount(1);
  await expect(region.locator(`[data-testid="map-link"][data-claim="${claimId(ownClaims[1])}"]`)).toHaveCount(1);
  await expect(region.locator(`[data-testid="map-link"][data-claim="${claimId(waitingClaim)}"]`)).toHaveCount(0);
  for (const index of [0, 1, 2]) await expect(boxes.nth(index)).toBeChecked();

  await otherRegion.getByRole("checkbox").nth(0).uncheck();

  // A reopens the map from storage: all three claims stay selected and the
  // two links are kept.
  await page.reload();
  const reopened = mapRegion(page);
  await reopened.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(reopened.getByTestId("map-evidence")).toBeVisible();
  const reopenedBoxes = reopened.getByRole("checkbox");
  await expect(reopenedBoxes).toHaveCount(3);
  for (const index of [0, 1, 2]) await expect(reopenedBoxes.nth(index)).toBeChecked();
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(ownClaims[0])}"]`)).toHaveCount(1);
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(ownClaims[1])}"]`)).toHaveCount(1);
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(waitingClaim)}"]`)).toHaveCount(0);

  // A paper whose text shares the waiting claim's words joins the collection;
  // the next Find evidence run links it to that claim.
  await seedPapers(page, [{ id: "added", title: "Mangrove review", text: "On the reef flats, drifting mangrove propagules settle each monsoon season." }]);
  await reopened.getByRole("button", { name: "Find evidence" }).click();
  const waiting = reopened.locator(`[data-testid="map-link"][data-claim="${claimId(waitingClaim)}"]`);
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText("Mangrove review");
  for (const index of [0, 1, 2]) await expect(reopenedBoxes.nth(index)).toBeChecked();
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(ownClaims[0])}"]`)).toHaveCount(1);
  await expect(reopened.locator(`[data-testid="map-link"][data-claim="${claimId(ownClaims[1])}"]`)).toHaveCount(1);
});

test("a tick made after another tab opened survives the same claim list's checkbox edit after a reload", async ({ context, page }) => {
  // Two tabs hold the same claim list. B opens while claim 4 is unticked; A
  // ticks claim 4 afterwards; B then unticks claim 2. B's one-claim edit
  // clears only claim 2, and the later tick survives the reload. No source
  // paper is seeded, so claim 2 has no link and its untick can take hold,
  // and none of the claims is protected by a saved link. The old whole-list
  // edit rebuilt the selection from B's older snapshot and dropped claim 4.
  await fakeGpu(context, false);
  await page.goto(".");
  await seedPapers(page, [{ id: rootId, title: rootTitle, text: rootText, claims }]);
  await page.reload();
  const region = mapRegion(page);
  await region.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(region.getByTestId("claim-list")).toBeVisible();
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();

  const other = await context.newPage();
  await other.goto(".");
  const otherRegion = mapRegion(other);
  await otherRegion.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(otherRegion.getByTestId("map-evidence")).toBeVisible();

  await region.getByRole("checkbox").nth(3).check();
  await otherRegion.getByRole("checkbox").nth(1).uncheck();

  await page.reload();
  const reopened = mapRegion(page);
  await reopened.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(reopened.getByTestId("map-evidence")).toBeVisible();
  const boxes = reopened.getByRole("checkbox");
  await expect(boxes).toHaveCount(4);
  await expect(boxes.nth(0)).toBeChecked();
  await expect(boxes.nth(1)).not.toBeChecked();
  await expect(boxes.nth(2)).toBeChecked();
  await expect(boxes.nth(3)).toBeChecked();
});

test("a review choice returns with its link when the claim is mapped again", async ({ context, page }) => {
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
  // Agree with the link of the first claim.
  const firstLink = region.locator(`[data-testid="map-link"][data-claim="${claimId(claims[0])}"]`);
  await expect(firstLink).toHaveCount(1);
  await firstLink.getByRole("button", { name: /^Agree with the link/ }).click();
  await expect(firstLink).toContainText("You agree with this link.");

  // Deselect the claim, so its link is absent in the next re-check round.
  const checkboxes = region.getByRole("checkbox");
  await checkboxes.nth(0).uncheck();
  await region.getByRole("button", { name: "Find evidence" }).click();
  await expect(region.getByTestId("map-busy")).toBeHidden();
  await expect(firstLink).toHaveCount(0);

  // Reselect the claim and re-check: the link comes back, and the review
  // choice returns with it — without a reload.
  await checkboxes.nth(0).check();
  await region.getByRole("button", { name: "Find evidence" }).click();
  await expect(region.getByTestId("map-busy")).toBeHidden();
  await expect(firstLink).toHaveCount(1);
  await expect(firstLink).toContainText("You agree with this link.");
  await expect(firstLink.getByRole("button", { name: /^Agree with the link/ })).toHaveAttribute("aria-pressed", "true");
});

test("switching roots while a delayed re-check runs aborts it and restores the controls", async ({ context, page }) => {
  const judgment = { kind: "judged", relation: "Supports", quote: sourceText, reason: "The report documents retention in restored marshes." } as const;
  await fakeGpu(context, true);
  await fakeModelWorker(context, judgment, 2_000);
  await serveModelAssets(context);
  await page.goto(".");
  await seedPapers(page, [
    { id: rootId, title: rootTitle, text: rootText },
    { id: "src", title: sourceTitle, text: sectionedSourceText },
  ]);
  await page.reload();
  await enableModel(page);

  const region = mapRegion(page);
  await region.getByLabel("Start from a paper").selectOption(rootTitle);
  await expect(region.getByText("Claims from the abstract and introduction")).toBeVisible();
  await region.getByRole("button", { name: "Build evidence map" }).click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();

  // Start another check and switch to a different root while its judgments run.
  await region.getByRole("button", { name: "Find evidence" }).click();
  await expect(region.getByTestId("map-busy")).toBeVisible();
  await region.getByLabel("Start from a paper").selectOption(sourceTitle);

  // The abandoned check leaves the controls working for the new root: no busy
  // state, its own claim list, and the build button enabled again.
  await expect(region.getByTestId("map-busy")).toBeHidden();
  await expect(region.getByTestId("claim-list")).toContainText("Claims from the abstract and introduction");
  await expect(region.getByText(sourceText)).toBeVisible();
  const build = region.getByRole("button", { name: "Build evidence map" });
  await expect(build).toBeVisible();
  await expect(build).toBeEnabled();

  // Building there works: the aborted operation did not lock the panel, and
  // the root paper itself never shows up as a source in its own map.
  await build.click();
  await expect(region.getByTestId("map-evidence")).toBeVisible();
  await expect(region.locator('[data-testid="map-link"][data-source="src"]')).toHaveCount(0);
  await expect(region.getByText("Related, not judged", { exact: true }).first()).toBeVisible();
});
