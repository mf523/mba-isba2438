import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Download, type Page } from "@playwright/test";
import { DRAFTS_KEY } from "../lib/drafts/store";
import { STATE_KEY } from "../lib/local-state";
import { MODEL_ASSETS } from "../lib/model/assets.mjs";
import { sectionedPdf } from "../test-support/pdfs";

// Browser tests for managing, moving and erasing local work (Linear LRR-7). Papers are real PDFs
// read by the page, so the papers of a map file are found again by their contents.

const FOLDER = "My Papers";
const ROOT = "Coastal soil survey";
const REPORT = "Carbon report";
const REVIEW = "Restoration review";
const QUOTE = "Earlier surveys found the same retention of carbon in restored marshes.";
const METHODS = "Cores were taken at three depths and analysed by dry combustion.";
const OWN_CLAIM = "Restored marshes keep their carbon.";
const FULL_EDITION_KEY = "claimatlas.claimDraft.v1";

const pdfs = {
  "root.pdf": sectionedPdf(ROOT, [
    "Abstract",
    "Coastal wetlands retain carbon in their soils for many centuries of deposition.",
    "Restored marshes accumulate that carbon within a few years of rewetting.",
    "1. Introduction",
    "Whether restoration reliably stores carbon is an open question in wetland science.",
    "2. Methods",
    METHODS,
  ]),
  "report.pdf": sectionedPdf(REPORT, [
    "Abstract",
    QUOTE,
    "1. Introduction",
    "Retention in restored wetlands has now been measured over many additional years of observation.",
    "Follow-up studies compared those measurements with soil samples from the same sites over time.",
  ]),
  "review.pdf": sectionedPdf(REVIEW, [
    "Abstract",
    "Wetland restoration changes how marshes store carbon over the years after rewetting.",
    "1. Introduction",
    "Studies of coastal soils report carbon stocks that differ widely between sites and seasons.",
    "The methods used in those studies are compared here for the first time in a single overview.",
  ]),
};
type PdfName = keyof typeof pdfs;

const region = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const maps = (page: Page) => region(page, "Your maps");
const paperMap = (page: Page) => region(page, "Build a map from a paper");
const claimMap = (page: Page) => region(page, "Build a map from your own claim");
const links = (page: Page) => paperMap(page).getByTestId("map-link");
const linkTo = (page: Page, title: string) => links(page).filter({ has: page.getByText(title, { exact: true }) });

async function addFiles(page: Page, names: PdfName[] = ["root.pdf", "report.pdf", "review.pdf"]) {
  await page.getByTestId("pick-files-input").setInputFiles(
    names.map((name) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(pdfs[name]) })),
  );
}

async function expectReady(page: Page, count: number) {
  await expect(page.getByTestId("progress-count")).toHaveText(`${count} of ${count} ${count === 1 ? "paper" : "papers"} ready`);
}

/** The folder button opens a real directory handle, as in collection.spec.ts. */
async function useTestFolder(page: Page) {
  await page.addInitScript((name) => {
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }),
    });
  }, FOLDER);
  await page.goto(".");
  for (const [name, bytes] of Object.entries(pdfs)) {
    await page.evaluate(async ({ folder, file, base64 }) => {
      const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
      const writable = await (await directory.getFileHandle(file, { create: true })).createWritable();
      await writable.write(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
      await writable.close();
    }, { folder: FOLDER, file: name, base64: Buffer.from(bytes).toString("base64") });
  }
}

/** A model whose judgments all quote the carbon report: only that paper gets a judged link. */
async function fakeModel(context: BrowserContext, delayMs = 0) {
  await context.addInitScript(({ quote, delay }) => {
    Object.defineProperty(navigator, "gpu", { value: { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) } });
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (args[1]?.name !== "claimatlas-lite-model") return Reflect.construct(target, args);
        const events = new EventTarget();
        return Object.assign(events, {
          postMessage({ id, kind }: { id: number; kind: string }) {
            const data = kind === "load"
              ? { id, kind: "ready" }
              : { id, kind: "judgment", judgment: { kind: "judged", relation: "Supports", quote, reason: "It reports retention." } };
            setTimeout(() => events.dispatchEvent(new MessageEvent("message", { data })), kind === "load" ? 0 : delay);
          },
          terminate() {},
        });
      },
    });
  }, { quote: QUOTE, delay: delayMs });
}

async function enableModel(page: Page) {
  await page.getByRole("button", { name: "Enable local judging" }).click();
  await page.getByRole("button", { name: "Download model" }).click();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
}

async function buildMap(page: Page) {
  await paperMap(page).getByLabel("Start from a paper").selectOption({ label: ROOT });
  await paperMap(page).getByRole("button", { name: "Build evidence map" }).click();
  await expect(links(page)).not.toHaveCount(0);
  await expect(paperMap(page).getByTestId("map-busy")).toBeHidden();
}

async function buildClaimMap(page: Page) {
  await page.getByTestId("claim-input").fill(OWN_CLAIM);
  await page.getByTestId("claim-build-button").click();
  await expect(claimMap(page).getByTestId("claim-map-link")).not.toHaveCount(0, { timeout: 15_000 });
}

async function contents(download: Download) {
  return readFile(await download.path(), "utf8");
}

async function saveFile(page: Page, title: string) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    maps(page).getByRole("button", { name: `Save map to file: ${title}` }).click(),
  ]);
  return { name: download.suggestedFilename(), text: await contents(download) };
}

async function openFile(page: Page, text: string, name = "a.claimatlas-map.json") {
  await page.getByTestId("open-map-input").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(text) });
}

async function confirm(page: Page, action: string) {
  await page.getByRole("dialog").getByRole("button", { name: action, exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

const storedState = (page: Page) => page.evaluate((key) => localStorage.getItem(key), STATE_KEY);

/** Everything kept in the paper database. */
async function storedPapers(page: Page) {
  return page.evaluate(() => new Promise<Record<string, unknown[]>>((resolve, reject) => {
    const request = indexedDB.open("claimatlas-lite");
    request.onerror = () => reject(request.error);
    request.onsuccess = async () => {
      const database = request.result;
      const rows: Record<string, unknown[]> = {};
      for (const name of Array.from(database.objectStoreNames)) {
        rows[name] = await new Promise((done) => {
          const all = database.transaction(name).objectStore(name).getAll();
          all.onsuccess = () => done(all.result.map((row: { id?: string; name?: string }) => row.id ?? row.name));
        });
      }
      database.close();
      resolve(rows);
    };
  }));
}

let unexpected: string[] = [];

test.beforeEach(async ({ context, baseURL }) => {
  unexpected = [];
  const site = new URL(baseURL!);
  const modelUrls = new Set<string>(MODEL_ASSETS.map(({ url }) => url));
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (modelUrls.has(url.href)) {
      await route.fulfill({ body: "{}", headers: { "Access-Control-Allow-Origin": "*" } });
    } else if (url.origin === site.origin && route.request().method() === "GET"
      && [site.pathname, `${site.pathname}favicon.ico`].concat(url.pathname.startsWith(`${site.pathname}_next/static/`) ? url.pathname : []).includes(url.pathname)) {
      await route.continue();
    } else {
      unexpected.push(url.href);
      await route.abort();
    }
  });
});

test.afterEach(() => {
  expect(unexpected, "network calls beyond the page and the model").toEqual([]);
});

test("export, save to a file, delete all data, open the file without its papers, and restore Find evidence", async ({ context, page }) => {
  test.setTimeout(60_000);
  await fakeModel(context);
  await useTestFolder(page);
  await enableModel(page);
  await page.getByRole("button", { name: "Pick a folder of PDFs" }).click();
  await expectReady(page, 3);
  await expect(page.getByTestId("remembered-folder")).toContainText(FOLDER);
  await buildMap(page);

  // Three claims, each linked to the report (judged) and the review (keyword only).
  await expect(linkTo(page, REPORT)).toHaveCount(3);
  await linkTo(page, REPORT).nth(0).getByRole("button", { name: /^Agree/ }).click();
  await linkTo(page, REPORT).nth(1).getByRole("button", { name: /^Disagree/ }).click();
  await linkTo(page, REPORT).nth(2).getByRole("button", { name: /^Remove/ }).click();
  await expect(linkTo(page, REPORT)).toHaveCount(2);
  const linkCount = await links(page).count();

  // Rename.
  await maps(page).getByRole("button", { name: `Rename: ${ROOT}` }).click();
  await maps(page).getByLabel("Map name").fill("Wetlands: my review");
  await maps(page).getByRole("button", { name: "Save name" }).click();
  await expect(maps(page).getByTestId("map-title")).toHaveText("Wetlands: my review");

  // Export Markdown.
  const [markdown] = await Promise.all([
    page.waitForEvent("download"),
    maps(page).getByRole("button", { name: /^Export Markdown/ }).click(),
  ]);
  expect(markdown.suggestedFilename()).toBe("Wetlands-my-review.md");
  const text = await contents(markdown);
  expect(text).toContain("# Wetlands: my review\n\n## Literature review scaffold\n\n### Coastal wetlands retain carbon");
  expect(text).toContain(`- **SUPPORTS** — [VERIFIED] ${REPORT}\n  > ${QUOTE}\n  It reports retention.`);
  expect(text).toContain(`- **SUPPORTS** — [REJECTED] ${REPORT}`);
  expect(text).toContain(`- **Related, not judged** — [UNREVIEWED] ${REVIEW}`);

  // Save to a file: quotes and titles, not the papers' text.
  const file = await saveFile(page, "Wetlands: my review");
  expect(file.name).toBe("Wetlands-my-review.claimatlas-map.json");
  expect(file.text).toContain(QUOTE);
  expect(file.text).not.toContain(METHODS);
  expect(file.text).not.toContain("Retention in restored wetlands has now been measured");

  // A draft, a saved draft and a setting, so that there is something of everything to delete.
  await page.getByTestId("claim-input").fill(OWN_CLAIM);
  await page.getByTestId("claim-save-button").click();
  await page.evaluate(([stateKey, otherKey]) => {
    const envelope = JSON.parse(localStorage.getItem(stateKey)!);
    envelope.state.settings = { example: true };
    localStorage.setItem(stateKey, JSON.stringify(envelope));
    localStorage.setItem(otherKey, "full edition");
  }, [STATE_KEY, FULL_EDITION_KEY]);

  // Cancel changes nothing.
  const before = await storedState(page);
  await page.getByRole("button", { name: "Delete all my data" }).click();
  await expect(page.getByRole("dialog")).toContainText("the remembered folder and your settings");
  await confirm(page, "Cancel");
  expect(await storedState(page)).toBe(before);
  await expectReady(page, 3);

  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("erase-result")).toContainText("Your data was deleted from this browser.");
  await expect(page.getByText("No papers yet.")).toBeVisible();
  await expect(page.getByTestId("maps-empty")).toBeVisible();
  await expect(page.getByTestId("remembered-folder")).toHaveCount(0);
  await expect(page.getByTestId("claim-input")).toHaveValue("");
  await expect(page.getByTestId("drafts-empty")).toBeVisible();
  expect(JSON.parse((await storedState(page))!).state).toMatchObject({ papers: [], maps: [], drafts: [], settings: {} });
  expect(await page.evaluate(() => Object.keys(localStorage).sort())).toEqual([STATE_KEY, FULL_EDITION_KEY].sort());
  expect(await storedPapers(page)).toEqual({ papers: [], paperText: [], folders: [] });

  // The downloaded model is kept, and is still loaded.
  await expect(page.getByText("The local model is ready.")).toBeVisible();
  const cached = () => page.evaluate(async (urls) => (await Promise.all(urls.map((url) => caches.match(url)))).filter(Boolean).length, MODEL_ASSETS.map(({ url }) => url));
  expect(await cached()).toBe(MODEL_ASSETS.length);

  // Open the file, without any paper: the quotes and the choices are back, and Find evidence says why it is off.
  await openFile(page, file.text);
  await expect(maps(page).getByTestId("maps-status")).toHaveText("Opened “Wetlands: my review”.");
  const expectRestored = async () => {
    await expect(links(page)).toHaveCount(linkCount);
    await expect(linkTo(page, REPORT)).toHaveCount(2);
    await expect(linkTo(page, REPORT).nth(0).getByTestId("link-quote")).toHaveText(QUOTE);
    await expect(linkTo(page, REPORT).nth(0).getByTestId("review-state")).toHaveText("You agree with this link.");
    await expect(linkTo(page, REPORT).nth(1).getByTestId("review-state")).toHaveText("You disagree with this link.");
  };
  const findEvidence = paperMap(page).getByRole("button", { name: "Find evidence" });
  await expectRestored();
  await expect(findEvidence).toBeDisabled();
  await expect(findEvidence).toHaveAccessibleDescription(/unavailable because 3 papers.*add the same PDF files under Your papers/);
  await expect(paperMap(page).getByTestId("missing-papers").getByRole("listitem")).toHaveText([ROOT, REPORT, REVIEW]);
  await expect(paperMap(page).getByTestId("link-not-checked")).toHaveCount(linkCount);

  // It survives a reload, and is opened again from the list.
  await page.reload();
  await expect(paperMap(page).getByRole("option", { name: /Wetlands: my review/ })).toBeAttached();
  await maps(page).getByRole("button", { name: /^Open: / }).click();
  await expectRestored();
  await expect(findEvidence).toBeDisabled();

  // One paper is not enough. With all of them, Find evidence is back without a reload.
  await addFiles(page, ["report.pdf"]);
  await expect(paperMap(page).getByTestId("missing-papers").getByRole("listitem")).toHaveText([ROOT, REVIEW]);
  await expect(findEvidence).toBeDisabled();
  await addFiles(page, ["root.pdf", "review.pdf"]);
  await expect(findEvidence).toBeEnabled();
  await expect(paperMap(page).getByTestId("missing-papers")).toHaveCount(0);
  await expect(paperMap(page).getByTestId("link-not-checked")).toHaveCount(0);
  await expect(paperMap(page).getByLabel("Start from a paper").locator("option:checked")).toHaveText(ROOT);
  await expectRestored();

  // The re-check keeps the choices, and the removed link stays removed.
  await findEvidence.click();
  await expect(paperMap(page).getByTestId("map-status")).toContainText("evidence links for 3 claims");
  await expectRestored();
  await expect(maps(page).getByTestId("saved-map")).toHaveCount(1);
});

test("a map of the user's own claim opens from a file without its papers, and finds them again", async ({ context, page }) => {
  await fakeModel(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page, ["report.pdf"]);
  await expectReady(page, 1);
  await buildClaimMap(page);
  const file = await saveFile(page, OWN_CLAIM);

  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("maps-empty")).toBeVisible();
  await page.getByTestId("claim-input").fill("A claim I am still writing.");
  await openFile(page, file.text);

  const panel = claimMap(page);
  await expect(page.getByTestId("claim-input")).toHaveValue(OWN_CLAIM);
  await expect(panel.getByTestId("link-quote")).toHaveText(QUOTE);
  await expect(page.getByTestId("claim-build-button")).toBeDisabled();
  await expect(panel.getByTestId("missing-papers")).toContainText(REPORT);
  // The claim that was being written is still the draft.
  await expect(page.getByTestId("draft-notice")).toContainText("still your draft");
  expect(await page.evaluate((key) => localStorage.getItem(key), DRAFTS_KEY)).toContain("A claim I am still writing.");

  await addFiles(page, ["report.pdf"]);
  await expect(page.getByTestId("claim-build-button")).toBeEnabled();
  await expect(panel.getByTestId("missing-papers")).toHaveCount(0);
  await expect(panel.getByTestId("link-quote")).toHaveText(QUOTE);
});

test("files that cannot be opened say why and change nothing, and a map is replaced only after a confirmation", async ({ page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  const file = await saveFile(page, ROOT);
  await links(page).first().getByRole("button", { name: /^Agree/ }).click();
  const before = await storedState(page);

  const problem = page.getByTestId("maps-problem");
  for (const [text, reason] of [
    ["{not json", "not a ClaimAtlas Lite map file"],
    [JSON.stringify({ ...JSON.parse(file.text), formatVersion: 99 }), "newer version of ClaimAtlas Lite (format 99"],
    [JSON.stringify({ ...JSON.parse(file.text), papers: [] }), "damaged or incomplete"],
  ]) {
    await openFile(page, text);
    await expect(problem).toContainText(reason);
    await expect(problem).toContainText("Nothing was changed.");
  }
  expect(await storedState(page)).toBe(before);
  await expect(links(page).first()).toContainText("You agree with this link.");

  // The file holds a map of a paper that has a map already.
  await openFile(page, file.text);
  await expect(page.getByRole("dialog")).toContainText("You already have a map of the same paper");
  await confirm(page, "Cancel");
  expect(await storedState(page)).toBe(before);
  await openFile(page, file.text);
  await confirm(page, "Replace my map");
  await expect(problem).toHaveCount(0);
  await expect(links(page).first().getByTestId("review-state")).toHaveText("");
  await expect(maps(page).getByTestId("saved-map")).toHaveCount(1);
});

test("deleting a paper takes its claims and links out of every map, here and in another tab", async ({ context, page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  await linkTo(page, REPORT).first().getByRole("button", { name: /^Agree/ }).click();
  await buildClaimMap(page);
  await expect(maps(page).getByTestId("saved-map")).toHaveCount(2);

  const other = await context.newPage();
  await other.goto(".");
  await expectReady(other, 3);
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(linkTo(other, REPORT)).not.toHaveCount(0);

  // A source: its links go from both maps.
  const [reportId] = await page.getByTestId("map-link").filter({ hasText: REPORT }).evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-source")!));
  await page.getByRole("button", { name: `Delete paper: ${REPORT}` }).click();
  await expect(page.getByRole("dialog")).toContainText("links to it in your other maps are removed");
  await confirm(page, "Cancel");
  await expectReady(page, 3);
  await page.getByRole("button", { name: `Delete paper: ${REPORT}` }).click();
  await confirm(page, "Delete paper");
  await expectReady(page, 2);
  for (const tab of [page, other]) {
    await expect(linkTo(tab, REPORT)).toHaveCount(0);
    await expect(linkTo(tab, REVIEW)).not.toHaveCount(0);
    await expect(tab.getByTestId("paper")).toHaveCount(2);
    await expect(paperMap(tab).getByRole("option", { name: REPORT })).toHaveCount(0);
  }
  await expect(claimMap(page).getByTestId("claim-map-link").filter({ hasText: REPORT })).toHaveCount(0);
  expect(await storedState(page)).not.toContain(reportId);
  expect((await storedPapers(page)).papers).not.toContain(reportId);
  expect((await storedPapers(page)).paperText).not.toContain(reportId);

  // The other tab goes on with the map as it is now.
  await linkTo(other, REVIEW).first().getByRole("button", { name: /^Agree/ }).click();
  await paperMap(other).getByRole("button", { name: "Find evidence" }).click();
  await expect(paperMap(other).getByTestId("map-status")).toContainText("evidence links");
  expect(await storedState(page)).not.toContain(reportId);

  // The paper a map starts from: the map goes with it, and the user is told before.
  await page.getByRole("button", { name: `Delete paper: ${ROOT}` }).click();
  await expect(page.getByRole("dialog")).toContainText(`The map that starts from it is deleted too: “${ROOT}”.`);
  await confirm(page, "Delete paper");
  for (const tab of [page, other]) {
    await expect(maps(tab).getByTestId("map-title")).toHaveText([OWN_CLAIM]);
    await expect(paperMap(tab).getByTestId("map-evidence")).toHaveCount(0);
  }
  await page.reload();
  await expectReady(page, 1);
  await expect(maps(page).getByTestId("map-title")).toHaveText([OWN_CLAIM]);
});

test("a paper deleted while a check runs does not come back with the check's result", async ({ context, page }) => {
  await fakeModel(context, 400);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await paperMap(page).getByLabel("Start from a paper").selectOption({ label: ROOT });
  await paperMap(page).getByRole("button", { name: "Build evidence map" }).click();
  await expect(paperMap(page).getByTestId("map-busy")).toBeVisible();
  await page.getByRole("button", { name: `Delete paper: ${REPORT}` }).click();
  await confirm(page, "Delete paper");
  await expect(paperMap(page).getByTestId("map-status")).toContainText("the check was stopped");
  await page.waitForTimeout(1_000);
  await expect(maps(page).getByTestId("maps-empty")).toBeVisible();
  await paperMap(page).getByRole("button", { name: "Build evidence map" }).click();
  await expect(paperMap(page).getByTestId("map-status")).toContainText("evidence links", { timeout: 15_000 });
  await expect(linkTo(page, REPORT)).toHaveCount(0);
  await expect(linkTo(page, REVIEW)).not.toHaveCount(0);
});

test("a claim is removed from a map with its links, and can be mapped again", async ({ page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  const claim = "Restored marshes accumulate that carbon within a few years of rewetting.";
  const remove = paperMap(page).getByRole("button", { name: `Remove claim: ${claim}` });
  const before = await links(page).count();
  await remove.click();
  await expect(remove).toHaveCount(0);
  expect(await links(page).count()).toBeLessThan(before);
  const box = paperMap(page).getByRole("checkbox", { name: claim });
  await expect(box).not.toBeChecked();

  await page.reload();
  await maps(page).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(links(page)).not.toHaveCount(0);
  await expect(remove).toHaveCount(0);
  await box.check();
  await paperMap(page).getByRole("button", { name: "Find evidence" }).click();
  await expect(links(page)).toHaveCount(before);
});

test("a deleted map stays deleted, also when another tab still shows it or is checking it", async ({ context, page }) => {
  await fakeModel(context, 300);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await paperMap(page).getByLabel("Start from a paper").selectOption({ label: ROOT });
  await paperMap(page).getByRole("button", { name: "Build evidence map" }).click();
  await expect(links(page)).not.toHaveCount(0, { timeout: 15_000 });

  const other = await context.newPage();
  await other.goto(".");
  await expect(other.getByText("The local model is ready.")).toBeVisible();
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(links(other)).not.toHaveCount(0);
  await paperMap(other).getByRole("button", { name: "Find evidence" }).click();
  await expect(paperMap(other).getByTestId("map-busy")).toBeVisible();

  await maps(page).getByRole("button", { name: `Delete map: ${ROOT}` }).click();
  await confirm(page, "Delete map");
  for (const tab of [page, other]) {
    await expect(tab.getByTestId("maps-empty")).toBeVisible();
    await expect(paperMap(tab).getByTestId("map-status")).toHaveText("This map was deleted.");
    await expect(links(tab)).toHaveCount(0);
  }
  await other.waitForTimeout(2_500);
  expect(JSON.parse((await storedState(page))!).state.maps).toEqual([]);
  // The papers are kept.
  await expectReady(page, 3);
});

test("Delete all my data also empties another tab, which writes nothing back", async ({ context, page }) => {
  await fakeModel(context, 300);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await buildClaimMap(page);

  const other = await context.newPage();
  await other.goto(".");
  await expect(other.getByText("The local model is ready.")).toBeVisible();
  await expectReady(other, 3);
  await expect(claimMap(other).getByTestId("claim-map-link")).not.toHaveCount(0);
  await other.getByTestId("claim-build-button").click();
  await expect(other.getByTestId("claim-busy")).toBeVisible();

  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("erase-result")).toContainText("Your data was deleted");
  for (const tab of [page, other]) {
    await expect(tab.getByText("No papers yet.")).toBeVisible();
    await expect(tab.getByTestId("maps-empty")).toBeVisible();
    await expect(tab.getByTestId("claim-input")).toHaveValue("");
  }
  await other.waitForTimeout(2_000);
  expect(JSON.parse((await storedState(page))!).state.maps).toEqual([]);
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([STATE_KEY]);
  expect(await storedPapers(page)).toEqual({ papers: [], paperText: [], folders: [] });
});
