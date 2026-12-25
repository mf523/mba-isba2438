import { readFile } from "node:fs/promises";
import { expect, test, type BrowserContext, type Download, type Locator, type Page } from "@playwright/test";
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

/**
 * A model whose judgments all quote the carbon report: only that paper gets a judged link. `judgeAs` changes the
 * relation, and `holdJudgments` stops the model in the middle of a check.
 */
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
              : { id, kind: "judgment", judgment: { kind: "judged", relation: (window as { relation?: string }).relation ?? "Supports", quote, reason: "It reports retention." } };
            const answer = () => events.dispatchEvent(new MessageEvent("message", { data }));
            const { held } = window as { held?: (() => void)[] };
            if (held && kind !== "load") held.push(answer);
            else setTimeout(answer, kind === "load" ? 0 : delay);
          },
          terminate() {},
        });
      },
    });
  }, { quote: QUOTE, delay: delayMs });
}

const judgeAs = (page: Page, relation: string) => page.evaluate((next) => { (window as { relation?: string }).relation = next; }, relation);

/** Keeps the model's answers back, or gives the ones it kept back. */
const holdJudgments = (page: Page, hold: boolean) => page.evaluate((next) => {
  const model = window as { held?: (() => void)[] };
  const answers = model.held ?? [];
  model.held = next ? [] : undefined;
  for (const answer of answers) answer();
}, hold);
const heldJudgments = (page: Page) => page.evaluate(() => (window as { held?: unknown[] }).held?.length ?? 0);

/** Lets the browser refuse to save the workspace, or allows it again. */
const allowSaving = (page: Page, allowed: boolean) => page.evaluate(([key, ok]) => {
  const page = window as unknown as { setItem?: typeof Storage.prototype.setItem };
  page.setItem ??= Storage.prototype.setItem;
  const original = page.setItem;
  Storage.prototype.setItem = ok ? original : function setItem(this: Storage, name: string, value: string) {
    if (name === key) throw new DOMException("Full.", "QuotaExceededError");
    return original.call(this, name, value);
  };
}, [STATE_KEY, allowed] as const);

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
  // A keyword match quotes the paper's first matching sentence, whole, as the full edition does.
  expect(text).toMatch(new RegExp(`- \\*\\*Related, not judged\\*\\* — \\[UNREVIEWED\\] ${REVIEW}\\n(  > .*\\n)*  > .*rewetting\\.\\n  Related paper only`));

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

  // Links that a check in the other tab saved just as the paper was deleted go when that tab hears of it.
  await other.evaluate(([key, id]) => {
    const envelope = JSON.parse(localStorage.getItem(key)!);
    for (const map of envelope.state.maps) {
      const [first] = map.links;
      map.links.push({ ...first, paperId: id, key: `${first.claimId}|${id}` });
    }
    localStorage.setItem(key, JSON.stringify(envelope));
    const channel = new BroadcastChannel("claimatlas-lite");
    channel.postMessage({ kind: "paper-deleted", paperId: id });
    channel.close();
  }, [STATE_KEY, reportId]);
  await expect.poll(() => storedState(page)).not.toContain(reportId);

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

/** Opens a tab in which `holdMessages` can keep back what other tabs say, as in a tab that is busy. */
async function tabWithHeldMessages(context: BrowserContext) {
  const tab = await context.newPage();
  await tab.addInitScript(() => {
    const { get, set } = Object.getOwnPropertyDescriptor(BroadcastChannel.prototype, "onmessage")!;
    Object.defineProperty(BroadcastChannel.prototype, "onmessage", {
      configurable: true,
      get,
      set(this: BroadcastChannel, handler: (event: MessageEvent) => void) {
        set!.call(this, (event: MessageEvent) => {
          const { messages } = window as { messages?: (() => void)[] };
          if (messages) messages.push(() => handler.call(this, event));
          else handler.call(this, event);
        });
      },
    });
  });
  await tab.goto(".");
  await expect(tab.getByText("The local model is ready.")).toBeVisible();
  await expectReady(tab, 3);
  return tab;
}
const holdMessages = (page: Page) => page.evaluate(() => { (window as { messages?: unknown[] }).messages = []; });
const heldMessages = (page: Page) => page.evaluate(() => (window as { messages?: unknown[] }).messages?.length ?? 0);
/** Gives the tab what was kept back, one message at a time: while all data is deleted, the page is drawn between two. */
const deliverMessages = (page: Page) => page.evaluate(async () => {
  const held = window as { messages?: (() => void)[] };
  const messages = held.messages ?? [];
  held.messages = undefined;
  for (const message of messages) {
    message();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
});

/** Makes the next reads of the papers wait until `finishPaperReads`. */
const holdPaperReads = (page: Page) => page.evaluate(() => {
  const open = IDBFactory.prototype.open;
  const waiting: (() => void)[] = [];
  IDBFactory.prototype.open = function (this: IDBFactory, ...args: Parameters<typeof open>) {
    const request = open.apply(this, args);
    let answer: IDBOpenDBRequest["onsuccess"] = null;
    Object.defineProperty(request, "onsuccess", { set(handler) { answer = handler; } });
    request.addEventListener("success", (event) => { waiting.push(() => answer?.call(request, event)); });
    return request;
  };
  Object.assign(window, { waiting, finishPaperReads() { IDBFactory.prototype.open = open; for (const next of waiting) next(); } });
});
const paperReadsWaiting = (page: Page) => page.evaluate(() => (window as { waiting?: unknown[] }).waiting?.length ?? 0);
const finishPaperReads = (page: Page) => page.evaluate(() => (window as unknown as { finishPaperReads: () => void }).finishPaperReads());

const savedMaps = async (page: Page) => JSON.parse((await storedState(page))!).state.maps as unknown[];
const CHECK_REFUSED = "This map was deleted or replaced while it was being checked, so the result was not saved.";

for (const moment of ["the model judges", "the papers are read"] as const) {
  test(`a map deleted in one tab while ${moment} in another stays deleted, also when the other tab hears of it late`, async ({ context, page }) => {
    await fakeModel(context);
    await page.goto(".");
    await enableModel(page);
    await addFiles(page);
    await expectReady(page, 3);
    await buildMap(page);
    await buildClaimMap(page);

    for (const kind of ["claim", "paper"] as const) {
      const title = kind === "claim" ? OWN_CLAIM : ROOT;
      const other = await tabWithHeldMessages(context);
      await maps(other).getByRole("button", { name: `Open: ${title}` }).click();
      const shown = kind === "claim" ? claimMap(other).getByTestId("claim-map-link") : links(other);
      const busy = kind === "claim" ? other.getByTestId("claim-busy") : paperMap(other).getByTestId("map-busy");
      await expect(shown).not.toHaveCount(0);
      await expect(busy).toBeHidden();
      const before = (await savedMaps(page)).length;

      if (moment === "the model judges") await holdJudgments(other, true);
      else await holdPaperReads(other);
      await holdMessages(other);
      await (kind === "claim" ? other.getByTestId("claim-build-button") : paperMap(other).getByRole("button", { name: "Find evidence" })).click();
      await expect.poll(() => (moment === "the model judges" ? heldJudgments(other) : paperReadsWaiting(other))).toBeGreaterThan(0);

      await maps(page).getByRole("button", { name: `Delete map: ${title}` }).click();
      await confirm(page, "Delete map");
      await expect.poll(() => heldMessages(other)).toBeGreaterThan(0);
      const deleted = await savedMaps(page);
      expect(deleted).toHaveLength(before - 1);

      // The check ends first. Its result is not saved, and the page says so.
      if (moment === "the model judges") await holdJudgments(other, false);
      else await finishPaperReads(other);
      await expect(other.getByText(CHECK_REFUSED)).toBeVisible();
      await expect(busy).toBeHidden();
      expect(await savedMaps(page)).toEqual(deleted);

      await deliverMessages(other);
      await expect(shown).toHaveCount(0);
      await other.reload();
      await expectReady(other, 3);
      await expect(maps(other).getByRole("button", { name: `Open: ${title}` })).toHaveCount(0);
      await expect(shown).toHaveCount(0);
      expect(await savedMaps(page)).toEqual(deleted);
      await other.close();
    }
  });
}

const FIRST_CHECK_REFUSED = "A map was opened from a file while this check was running, so the result was not saved. The opened map is under Your maps.";

/** The two panels in a tab, for tests that hold for both kinds of map. */
const panelFor = (tab: Page, kind: "claim" | "paper") => kind === "claim"
  ? {
      title: OWN_CLAIM,
      shown: claimMap(tab).getByTestId("claim-map-link"),
      busy: tab.getByTestId("claim-busy"),
      problem: tab.getByTestId("claim-problem"),
      check: tab.getByTestId("claim-build-button"),
      start: () => tab.getByTestId("claim-input").fill(OWN_CLAIM),
    }
  : {
      title: ROOT,
      shown: links(tab),
      busy: paperMap(tab).getByTestId("map-busy"),
      problem: paperMap(tab).getByTestId("map-problem"),
      check: paperMap(tab).getByRole("button", { name: /^(Build evidence map|Find evidence)$/ }),
      start: () => paperMap(tab).getByLabel("Start from a paper").selectOption({ label: ROOT }),
    };

/** Deletes a map in a tab, after the user confirmed it. */
async function deleteMapIn(page: Page, title: string) {
  await maps(page).getByRole("button", { name: `Delete map: ${title}` }).click();
  await confirm(page, "Delete map");
  await expect(maps(page).getByTestId("maps-status")).toHaveText("Map deleted.");
}

const moments = ["the papers are read", "the model judges"] as const;
/** Starts a check that stops at a moment, until `finishCheck`. */
async function startCheck(tab: Page, check: Locator, moment: (typeof moments)[number]) {
  const reading = moment === "the papers are read";
  await (reading ? holdPaperReads(tab) : holdJudgments(tab, true));
  await check.click();
  await expect.poll(() => (reading ? paperReadsWaiting(tab) : heldJudgments(tab))).toBeGreaterThan(0);
}
const finishCheck = (tab: Page, moment: (typeof moments)[number]) =>
  moment === "the papers are read" ? finishPaperReads(tab) : holdJudgments(tab, false);

for (const how of ["replaces the map", "follows its deletion", "is the first map"] as const) {
  for (const moment of moments) {
    test(`a map file that ${how} while ${moment} for a check in another tab stays as it was opened`, async ({ context, page }) => {
      test.setTimeout(60_000);
      await fakeModel(context);
      await page.goto(".");
      await enableModel(page);
      await addFiles(page);
      await expectReady(page, 3);
      await buildMap(page);
      await buildClaimMap(page);

      for (const kind of ["claim", "paper"] as const) {
        const { title } = panelFor(page, kind);
        const file = await saveFile(page, title);
        expect(file.text).toContain('"Supports"');
        if (how === "is the first map") await deleteMapIn(page, title);
        const other = await tabWithHeldMessages(context);
        const { shown, busy, problem, check, start } = panelFor(other, kind);
        if (how === "is the first map") {
          // Nothing is held back here: the other tab hears of the opened map at once.
          await start();
        } else {
          await maps(other).getByRole("button", { name: `Open: ${title}` }).click();
          await expect(shown).not.toHaveCount(0);
          await expect(busy).toBeHidden();
          await holdMessages(other);
        }
        await judgeAs(other, "Contradicts");
        await startCheck(other, check, moment);

        if (how === "follows its deletion") await deleteMapIn(page, title);
        await openFile(page, file.text);
        if (how === "replaces the map") await confirm(page, "Replace my map");
        await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${title}”.`);
        const opened = await savedMaps(page);
        expect(opened).toHaveLength(2);

        await finishCheck(other, moment);
        await expect(busy).toBeHidden();
        expect(await savedMaps(page)).toEqual(opened);
        await expect(problem).toHaveText(how === "is the first map" ? FIRST_CHECK_REFUSED : CHECK_REFUSED);

        if (how !== "is the first map") {
          await deliverMessages(other);
          await expect(shown.getByTestId("link-relation").first()).toHaveText("Supports");
          await expect(busy).toBeHidden();
        }
        await other.reload();
        await expectReady(other, 3);
        await maps(other).getByRole("button", { name: `Open: ${title}` }).click();
        await expect(shown.getByTestId("link-relation").first()).toHaveText("Supports");
        await expect(shown.getByText("Contradicts", { exact: true })).toHaveCount(0);
        expect(await savedMaps(page)).toEqual(opened);

        // A check that starts now works on the opened map, as on any other.
        await check.click();
        await expect.poll(async () => JSON.stringify(await savedMaps(page))).not.toBe(JSON.stringify(opened));
        await expect(busy).toBeHidden();
        await expect(problem).toHaveCount(0);
        await other.close();
      }
    });
  }
}

const NOT_SAVED = /result was not saved/;
/** What a panel says of a check whose result it did not save. */
const noticeIn = (tab: Page, kind: "claim" | "paper") =>
  (kind === "claim" ? claimMap(tab) : paperMap(tab)).locator('p[role="status"], p[role="alert"]').filter({ hasText: NOT_SAVED });

/** The opened map is shown, and so is the notice, once. It is still there after the panel has read the collection again. */
async function expectNotice(tab: Page, kind: "claim" | "paper") {
  const { busy, shown } = panelFor(tab, kind);
  await expect(shown.getByTestId("link-relation").first()).toHaveText("Supports");
  await expect(busy).toBeHidden();
  await tab.waitForTimeout(1_500);
  await expect(noticeIn(tab, kind)).toHaveCount(1);
  await expect(shown.getByText("Contradicts", { exact: true })).toHaveCount(0);
}

async function withBothMaps(context: BrowserContext, page: Page) {
  await fakeModel(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  await buildClaimMap(page);
}

async function replaceFromFile(page: Page, title: string, text: string) {
  await openFile(page, text);
  await confirm(page, "Replace my map");
  await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${title}”.`);
}

/** A second tab with a saved map on the page and a model that now judges otherwise. */
async function otherTabShowing(context: BrowserContext, kind: "claim" | "paper") {
  const other = await tabWithHeldMessages(context);
  const { title, shown, busy } = panelFor(other, kind);
  await maps(other).getByRole("button", { name: `Open: ${title}` }).click();
  await expect(shown).not.toHaveCount(0);
  await expect(busy).toBeHidden();
  await judgeAs(other, "Contradicts");
  return other;
}

for (const kind of ["claim", "paper"] as const) {
  for (const how of ["replaced from its file", "opened from its file during a first check"] as const) {
    test(`a ${kind} map that is ${how} in the same tab stops the check, and the page says so`, async ({ context, page }) => {
      await withBothMaps(context, page);
      const { title, check, start } = panelFor(page, kind);
      const file = await saveFile(page, title);
      const first = how !== "replaced from its file";
      if (first) {
        await deleteMapIn(page, title);
        await start();
      }
      await judgeAs(page, "Contradicts");
      await startCheck(page, check, "the model judges");
      if (first) {
        await openFile(page, file.text);
        await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${title}”.`);
      } else await replaceFromFile(page, title, file.text);
      const opened = await savedMaps(page);
      await finishCheck(page, "the model judges");
      await expectNotice(page, kind);
      expect(await savedMaps(page)).toEqual(opened);
    });
  }

  for (const from of ["a file", "Your maps"] as const) {
    test(`another ${kind} map opened from ${from} in the same tab stops the check, and the page says so`, async ({ context, page }) => {
      await withBothMaps(context, page);
      const { title, check, busy, shown } = panelFor(page, kind);
      const file = await saveFile(page, title);
      // The check that is stopped is for another claim or paper than the map that is opened.
      if (kind === "claim") await page.getByTestId("claim-input").fill("Wetlands keep carbon in restored marshes for years.");
      else await paperMap(page).getByLabel("Start from a paper").selectOption({ label: REVIEW });
      await check.click();
      await expect.poll(async () => (await savedMaps(page)).length).toBe(3);
      await expect(busy).toBeHidden();
      await expect(shown).not.toHaveCount(0);
      if (from === "a file") await deleteMapIn(page, title);
      await judgeAs(page, "Contradicts");
      await startCheck(page, check, "the model judges");
      if (from === "a file") {
        await openFile(page, file.text);
        await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${title}”.`);
      } else await maps(page).getByRole("button", { name: `Open: ${title}` }).click();
      const opened = await savedMaps(page);
      expect(opened).toHaveLength(3);
      await finishCheck(page, "the model judges");
      await expectNotice(page, kind);
      expect(await savedMaps(page)).toEqual(opened);
    });
  }

  for (const moment of moments) {
    for (const late of [false, true]) {
      test(`a ${kind} map replaced in another tab while ${moment} ${late ? "refuses the check, and the notice stays when the message comes" : "stops the check at once, and the page says so"}`, async ({ context, page }) => {
        await withBothMaps(context, page);
        const { title } = panelFor(page, kind);
        const file = await saveFile(page, title);
        const other = await otherTabShowing(context, kind);
        const { check, problem } = panelFor(other, kind);
        if (late) await holdMessages(other);
        await startCheck(other, check, moment);
        await replaceFromFile(page, title, file.text);
        const opened = await savedMaps(page);
        // Heard at once, the check is over before it could end by itself.
        if (!late && moment === "the model judges") await expectNotice(other, kind);
        await finishCheck(other, moment);
        if (late) {
          await expect(problem).toHaveText(CHECK_REFUSED);
          await deliverMessages(other);
        }
        await expectNotice(other, kind);
        expect(await savedMaps(page)).toEqual(opened);

        // The next check is an ordinary one: the notice is gone, and does not come back when the map is replaced again.
        await check.click();
        await expect(noticeIn(other, kind)).toHaveCount(0);
        await expect.poll(async () => JSON.stringify(await savedMaps(page))).toContain('"Contradicts"');
        await expect(panelFor(other, kind).busy).toBeHidden();
        await replaceFromFile(page, title, file.text);
        await expect(panelFor(other, kind).shown.getByTestId("link-relation").first()).toHaveText("Supports");
        await expect(noticeIn(other, kind)).toHaveCount(0);
      });
    }
  }

  test(`the notice of a stopped check on a ${kind} map outlasts what else happens before the opened map is shown`, async ({ context, page }) => {
    await withBothMaps(context, page);
    const { title } = panelFor(page, kind);
    const file = await saveFile(page, title);
    const other = await otherTabShowing(context, kind);
    await startCheck(other, panelFor(other, kind).check, "the model judges");
    // The opened map cannot be shown yet, because its quotes wait for the papers.
    await holdPaperReads(other);
    await replaceFromFile(page, title, file.text);
    await expect.poll(() => paperReadsWaiting(other)).toBeGreaterThan(0);
    await replaceFromFile(page, title, file.text);
    await region(page, "Your papers").getByRole("button", { name: `Delete paper: ${REVIEW}` }).click();
    await confirm(page, "Delete paper");
    await expect(region(other, "Your papers").getByText(REVIEW, { exact: true })).toHaveCount(0);
    const opened = await savedMaps(page);
    await finishPaperReads(other);
    await finishCheck(other, "the model judges");
    await expectNotice(other, kind);
    expect(await savedMaps(page)).toEqual(opened);
  });

  test(`a ${kind} map that is opened or replaced while no check runs is shown without such a notice`, async ({ context, page }) => {
    await withBothMaps(context, page);
    const { title } = panelFor(page, kind);
    const file = await saveFile(page, title);
    const other = await otherTabShowing(context, kind);
    const expectNone = async (tab: Page) => {
      const { busy, shown } = panelFor(tab, kind);
      await expect(shown.getByTestId("link-relation").first()).toHaveText("Supports");
      await expect(busy).toBeHidden();
      await tab.waitForTimeout(1_500);
      await expect(noticeIn(tab, kind)).toHaveCount(0);
    };
    await replaceFromFile(page, title, file.text);
    await expectNone(page);
    await expectNone(other);
    await maps(page).getByRole("button", { name: `Open: ${title}` }).click();
    await expectNone(page);
    await deleteMapIn(page, title);
    await openFile(page, file.text);
    await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${title}”.`);
    await expectNone(page);
  });
}

for (const kind of ["claim", "paper"] as const) {
  test(`the notice of a refused first check for a ${kind} map does not come back when a file is opened later`, async ({ context, page }) => {
    await withBothMaps(context, page);
    const { title } = panelFor(page, kind);
    const file = await saveFile(page, title);
    await deleteMapIn(page, title);
    const other = await tabWithHeldMessages(context);
    const { start, check, problem, shown, busy } = panelFor(other, kind);
    await start();
    await judgeAs(other, "Contradicts");
    await startCheck(other, check, "the model judges");
    await openFile(page, file.text);
    await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${title}”.`);
    await finishCheck(other, "the model judges");
    await expect(problem).toHaveText(FIRST_CHECK_REFUSED);

    // No check is running now.
    await replaceFromFile(other, title, file.text);
    await expect(shown.getByTestId("link-relation").first()).toHaveText("Supports");
    await expect(busy).toBeHidden();
    await expect(noticeIn(other, kind)).toHaveCount(0);
  });
}

/** Gives the tab all that was kept back in one go, before the page is drawn again. */
const deliverTogether = (page: Page) => page.evaluate(() => {
  const held = window as { messages?: (() => void)[] };
  const messages = held.messages ?? [];
  held.messages = undefined;
  for (const message of messages) message();
});

/** Deletes a paper in a tab, after the user confirmed it. */
async function deletePaperIn(page: Page, title: string) {
  const button = region(page, "Your papers").getByRole("button", { name: `Delete paper: ${title}` });
  await button.click();
  await confirm(page, "Delete paper");
  await expect(button).toHaveCount(0);
}

/**
 * A check in the other tab saves links to a paper at the moment this tab deletes it: the check asked
 * which papers are there just before, and saves before its tab hears of the deletion.
 */
async function saveCheckWhileDeleting(page: Page, other: Page, kind: "claim" | "paper", title: string) {
  await holdMessages(other);
  await startCheck(other, panelFor(other, kind).check, "the model judges");
  await other.evaluate(() => {
    const original = IDBObjectStore.prototype.getAllKeys;
    IDBObjectStore.prototype.getAllKeys = function (this: IDBObjectStore) {
      IDBObjectStore.prototype.getAllKeys = original;
      const real = original.call(this);
      const late = { result: undefined as unknown, error: null, onsuccess: null as null | (() => void), onerror: null };
      real.onsuccess = () => {
        late.result = real.result;
        Object.assign(window, { answer: () => late.onsuccess?.() });
      };
      return late as unknown as IDBRequest<IDBValidKey[]>;
    };
  });
  await finishCheck(other, "the model judges");
  await other.waitForFunction(() => "answer" in window);
  await deletePaperIn(page, title);
  // This tab looks at the maps once more just after the deletion, and would clean up for the other tab.
  await page.waitForTimeout(500);
  await other.evaluate(() => (window as unknown as { answer: () => void }).answer());
  await expect(panelFor(other, kind).busy).toBeHidden();
  // Until the other tab hears of it, the links are there: this is what the message is needed for.
  await expect.poll(async () => JSON.stringify(await savedMaps(page))).toContain(title);
}

for (const kind of ["claim", "paper"] as const) {
  for (const running of [false, true]) {
    test(`a ${kind} map opened after a paper was deleted keeps its links when another tab hears of the deletion late${running ? ", during a check" : ""}`, async ({ context, page }) => {
      await withBothMaps(context, page);
      const { title } = panelFor(page, kind);
      const file = await saveFile(page, title);
      const other = await otherTabShowing(context, kind);
      const { check, busy, shown } = panelFor(other, kind);
      await holdMessages(other);
      if (running) await startCheck(other, check, "the model judges");
      await deletePaperIn(page, REVIEW);
      await replaceFromFile(page, title, file.text);
      await expect.poll(() => heldMessages(other)).toBe(2);
      const opened = await savedMaps(page);
      expect(JSON.stringify(opened)).toContain(REVIEW);
      await deliverMessages(other);
      if (running) await finishCheck(other, "the model judges");
      await expect(busy).toBeHidden();
      await other.waitForTimeout(1_500);
      expect(await savedMaps(page)).toEqual(opened);
      await expect(shown.filter({ has: other.getByText(REVIEW, { exact: true }) })).not.toHaveCount(0);
    });
  }

  test(`a ${kind} map that a tab opened itself keeps its links there when the tab hears late that a paper was deleted before`, async ({ context, page }) => {
    await withBothMaps(context, page);
    const { title } = panelFor(page, kind);
    const file = await saveFile(page, title);
    const other = await otherTabShowing(context, kind);
    const { busy, shown } = panelFor(other, kind);
    const reviews = shown.filter({ has: other.getByText(REVIEW, { exact: true }) });
    await holdMessages(other);
    await deletePaperIn(page, REVIEW);
    await replaceFromFile(other, title, file.text);
    await expect(busy).toBeHidden();
    await expect(reviews).not.toHaveCount(0);
    const opened = await savedMaps(page);
    await deliverMessages(other);
    await expect(region(other, "Your papers").getByText(REVIEW, { exact: true })).toHaveCount(0);
    await other.waitForTimeout(1_500);
    expect(await savedMaps(page)).toEqual(opened);
    await expect(reviews).not.toHaveCount(0);
  });

  test(`a ${kind} map replaced and a paper deleted in another tab, heard together, still says that the result was not saved`, async ({ context, page }) => {
    await withBothMaps(context, page);
    const { title } = panelFor(page, kind);
    const file = await saveFile(page, title);
    const other = await otherTabShowing(context, kind);
    await holdMessages(other);
    await startCheck(other, panelFor(other, kind).check, "the model judges");
    await replaceFromFile(page, title, file.text);
    await deletePaperIn(page, REVIEW);
    await expect.poll(() => heldMessages(other)).toBe(2);
    const opened = await savedMaps(page);
    await deliverTogether(other);
    await finishCheck(other, "the model judges");
    await expectNotice(other, kind);
    expect(await savedMaps(page)).toEqual(opened);
  });

  for (const fromFile of [false, true]) {
    test(`a check of a ${kind} map${fromFile ? " from a file" : ""} that saves at the moment another tab deletes a paper leaves nothing of that paper`, async ({ context, page }) => {
      await withBothMaps(context, page);
      const { title } = panelFor(page, kind);
      if (fromFile) await replaceFromFile(page, title, (await saveFile(page, title)).text);
      const other = await otherTabShowing(context, kind);
      await saveCheckWhileDeleting(page, other, kind, REVIEW);
      await deliverMessages(other);
      await expect.poll(async () => JSON.stringify(await savedMaps(page))).not.toContain(REVIEW);
      expect(JSON.stringify(await savedMaps(page))).toContain('"Contradicts"');
      await expect(panelFor(other, kind).shown.filter({ hasText: REVIEW })).toHaveCount(0);
    });

    test(`the same for a ${kind} map${fromFile ? " from a file" : ""} whose quotes are being checked when the message comes`, async ({ context, page }) => {
      await withBothMaps(context, page);
      const { title } = panelFor(page, kind);
      if (fromFile) await replaceFromFile(page, title, (await saveFile(page, title)).text);
      const other = await otherTabShowing(context, kind);
      const { busy, shown } = panelFor(other, kind);
      await saveCheckWhileDeleting(page, other, kind, REVIEW);
      await holdPaperReads(other);
      await maps(other).getByRole("button", { name: `Open: ${title}` }).click();
      await expect.poll(() => paperReadsWaiting(other)).toBeGreaterThan(0);
      await deliverMessages(other);
      await finishPaperReads(other);
      await expect.poll(async () => JSON.stringify(await savedMaps(page))).not.toContain(REVIEW);
      await expect(busy).toBeHidden();
      await other.waitForTimeout(1_500);
      await expect(shown).not.toHaveCount(0);
      await expect(shown.filter({ hasText: REVIEW })).toHaveCount(0);
      expect(JSON.stringify(await savedMaps(page))).not.toContain(REVIEW);
    });
  }
}

test("a map opened after its own paper was deleted is not deleted when another tab hears of the deletion late", async ({ context, page }) => {
  await withBothMaps(context, page);
  const file = await saveFile(page, ROOT);
  const other = await otherTabShowing(context, "paper");
  await holdMessages(other);
  await deletePaperIn(page, ROOT);
  await openFile(page, file.text);
  await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${ROOT}”.`);
  const opened = await savedMaps(page);
  await expect.poll(() => heldMessages(other)).toBe(1);
  await deliverMessages(other);
  await other.waitForTimeout(1_500);
  expect(await savedMaps(page)).toEqual(opened);
});

test("Delete all my data empties another tab also when it hears of the start and the end at once", async ({ context, page }) => {
  await withBothMaps(context, page);
  const other = await otherTabShowing(context, "paper");
  await expect(panelFor(other, "claim").shown).not.toHaveCount(0);
  await holdMessages(other);
  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("erase-result")).toContainText("Your data was deleted");
  const erased = await storedState(page);
  await expect.poll(() => heldMessages(other)).toBe(2);

  // Both in one go: the page is not drawn in between.
  await other.evaluate(() => {
    const held = window as { messages?: (() => void)[] };
    const messages = held.messages ?? [];
    held.messages = undefined;
    for (const message of messages) message();
  });
  await expect(other.getByText("No papers yet.")).toBeVisible();
  await expect(other.getByTestId("maps-empty")).toBeVisible();
  await expect(other.getByTestId("map-empty")).toBeVisible();
  await expect(other.getByTestId("claim-input")).toHaveValue("");
  await expect(panelFor(other, "claim").shown).toHaveCount(0);
  await expect(panelFor(other, "paper").shown).toHaveCount(0);
  await expect(other.getByRole("button", { name: /^Agree/ })).toHaveCount(0);
  await other.waitForTimeout(1_500);
  expect(await storedState(page)).toBe(erased);
  expect(await storedPapers(page)).toEqual({ papers: [], paperText: [], folders: [] });

  // The tab works as a new one.
  await addFiles(other);
  await expectReady(other, 3);
  await buildMap(other);
  expect(await savedMaps(page)).toHaveLength(1);
});

test("a claim removal that waits to be saved does not reach a map that replaced its map from a file", async ({ context, page }) => {
  await fakeModel(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  const file = await saveFile(page, ROOT);
  const other = await tabWithHeldMessages(context);
  const { shown, busy, problem, check } = panelFor(other, "paper");
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(shown).not.toHaveCount(0);
  await expect(busy).toBeHidden();
  await allowSaving(other, false);
  await paperMap(other).getByRole("button", { name: /^Remove claim/ }).first().click();
  await expect(problem).toBeVisible();
  await allowSaving(other, true);

  await holdMessages(other);
  await startCheck(other, check, "the papers are read");
  await openFile(page, file.text);
  await confirm(page, "Replace my map");
  await expect(maps(page).getByTestId("maps-status")).toHaveText(`Opened “${ROOT}”.`);
  const opened = await savedMaps(page);
  await finishPaperReads(other);
  await expect(busy).toBeHidden();
  expect(await savedMaps(page)).toEqual(opened);
  await expect(problem).toHaveText(CHECK_REFUSED);
  await deliverMessages(other);
  await expect(shown).toHaveCount(await links(page).count());
  await other.reload();
  expect(await savedMaps(page)).toEqual(opened);
});

for (const moment of moments) {
  test(`of two first checks in two tabs the later one is saved, also when the first ends while ${moment}`, async ({ context, page }) => {
    await fakeModel(context);
    await page.goto(".");
    await enableModel(page);
    await addFiles(page);
    await expectReady(page, 3);
    const other = await tabWithHeldMessages(context);
    await judgeAs(other, "Contradicts");

    for (const kind of ["claim", "paper"] as const) {
      const mine = panelFor(page, kind);
      const late = panelFor(other, kind);
      await late.start();
      await startCheck(other, late.check, moment);
      await mine.start();
      await mine.check.click();
      await expect(mine.shown).not.toHaveCount(0);
      await expect(mine.busy).toBeHidden();
      const first = (await savedMaps(page)).at(-1) as { id: string; builtAt: string };

      await finishCheck(other, moment);
      await expect(late.shown).not.toHaveCount(0);
      await expect(late.busy).toBeHidden();
      await expect(late.problem).toHaveCount(0);
      const saved = (await savedMaps(page)).at(-1) as { id: string; builtAt: string };
      expect(saved.id).toBe(first.id);
      expect(saved.builtAt).not.toBe(first.builtAt);
      expect(JSON.stringify(first)).toContain('"relation":"Supports"');
      expect(JSON.stringify(saved)).toContain('"relation":"Contradicts"');
      await expect(late.shown.getByTestId("link-relation").first()).toHaveText("Contradicts");
    }
    const both = await savedMaps(page);
    expect(both).toHaveLength(2);
    await other.reload();
    await expectReady(other, 3);
    expect(await savedMaps(page)).toEqual(both);
  });
}

test("a first check that ends after all data was deleted in another tab saves no map, also when its tab hears of it late", async ({ context, page }) => {
  await fakeModel(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  const other = await tabWithHeldMessages(context);
  await holdJudgments(other, true);
  await holdMessages(other);
  await other.getByTestId("claim-input").fill(OWN_CLAIM);
  await other.getByTestId("claim-build-button").click();
  await expect.poll(() => heldJudgments(other)).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("erase-result")).toContainText("Your data was deleted");
  const erased = await storedState(page);
  await expect.poll(() => heldMessages(other)).toBeGreaterThan(0);

  await holdJudgments(other, false);
  await expect(other.getByText("Your data was deleted while this map was being checked, so the result was not saved.")).toBeVisible();
  expect(await storedState(page)).toBe(erased);
  await deliverMessages(other);
  await expect(other.getByTestId("claim-input")).toHaveValue("");
  await other.reload();
  await expect(other.getByTestId("maps-empty")).toBeVisible();
  expect(await storedState(page)).toBe(erased);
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

/** Makes the next map file take until `finishReading` to be read, as a file on a slow disk does. */
async function holdFileReads(page: Page) {
  await page.evaluate(() => {
    const read = File.prototype.text;
    const wait = new Promise<void>((resolve) => Object.assign(window, { finishReading: resolve }));
    File.prototype.text = async function text() {
      Object.assign(window, { readingStarted: true });
      await wait;
      return read.call(this);
    };
  });
}
const readingStarted = (page: Page) => page.waitForFunction(() => "readingStarted" in window);
async function finishReading(page: Page) {
  await page.evaluate(() => (window as unknown as { finishReading: () => void }).finishReading());
  await page.waitForTimeout(500);
}

test("a map file that is still being read when all data is deleted is not added, here or in another tab", async ({ context, page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  const file = await saveFile(page, ROOT);
  const other = await context.newPage();
  await other.goto(".");
  await expectReady(other, 3);

  for (const tab of [page, other]) {
    await holdFileReads(tab);
    await openFile(tab, file.text);
    await readingStarted(tab);
  }
  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("erase-result")).toContainText("Your data was deleted");
  const erased = await storedState(page);
  for (const tab of [page, other]) {
    await expect(tab.getByTestId("maps-empty")).toBeVisible();
    await finishReading(tab);
    await expect(tab.getByTestId("maps-empty")).toBeVisible();
    await expect(links(tab)).toHaveCount(0);
  }
  expect(await storedState(page)).toBe(erased);

  // The file can be opened again, on purpose.
  await openFile(page, file.text);
  await expect(maps(page).getByTestId("map-title")).toHaveText([ROOT]);
});

test("a paper the browser refuses to delete keeps its maps, here and in another tab, and can be deleted later", async ({ context, page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  await linkTo(page, REPORT).first().getByRole("button", { name: /^Agree/ }).click();
  await buildClaimMap(page);
  const other = await context.newPage();
  await other.goto(".");
  await expectReady(other, 3);
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(links(other)).not.toHaveCount(0);
  const linkCount = await links(other).count();
  const mapsBefore = JSON.parse((await storedState(page))!).state.maps;
  const papersBefore = await storedPapers(page);

  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.delete;
    Object.assign(window, { allowDelete: () => { IDBObjectStore.prototype.delete = original; } });
    IDBObjectStore.prototype.delete = () => { throw new DOMException("The disk is failing.", "UnknownError"); };
  });
  for (const title of [ROOT, REPORT]) {
    await page.getByRole("button", { name: `Delete paper: ${title}` }).click();
    await confirm(page, "Delete paper");
    await expect(page.getByTestId("delete-paper-problem")).toContainText("The disk is failing. Your maps were not changed.");
  }
  expect(JSON.parse((await storedState(page))!).state.maps).toEqual(mapsBefore);
  expect(await storedPapers(page)).toEqual(papersBefore);
  await other.waitForTimeout(500);
  for (const tab of [page, other]) {
    await expectReady(tab, 3);
    await expect(tab.getByTestId("paper")).toHaveCount(3);
    await expect(links(tab)).toHaveCount(linkCount);
    await expect(maps(tab).getByTestId("saved-map")).toHaveCount(2);
  }

  await page.evaluate(() => (window as unknown as { allowDelete: () => void }).allowDelete());
  await page.getByRole("button", { name: `Delete paper: ${ROOT}` }).click();
  await confirm(page, "Delete paper");
  for (const tab of [page, other]) {
    await expect(tab.getByTestId("paper")).toHaveCount(2);
    await expect(maps(tab).getByTestId("map-title")).toHaveText([OWN_CLAIM]);
  }
  await expect(page.getByTestId("delete-paper-problem")).toHaveCount(0);
});

const REMOVED_CLAIM = "Restored marshes accumulate that carbon within a few years of rewetting.";

test("a claim removed in one tab does not come back when another tab, which still shows it, looks for evidence", async ({ context, page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  const other = await context.newPage();
  await other.goto(".");
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(links(other)).not.toHaveCount(0);

  await paperMap(page).getByRole("button", { name: `Remove claim: ${REMOVED_CLAIM}` }).click();
  await expect(paperMap(other).getByRole("checkbox", { name: REMOVED_CLAIM })).toBeChecked();
  await paperMap(other).getByRole("button", { name: "Find evidence" }).click();
  await expect(paperMap(other).getByTestId("map-status")).toContainText("1 claim was left out: taken off this map in another tab.");
  await expect(paperMap(other).getByRole("checkbox", { name: REMOVED_CLAIM })).not.toBeChecked();
  await expect(paperMap(other).getByRole("button", { name: `Remove claim: ${REMOVED_CLAIM}` })).toHaveCount(0);
  await expect(links(other)).not.toHaveCount(0);
  await page.reload();
  await maps(page).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(links(page)).not.toHaveCount(0);
  await expect(paperMap(page).getByRole("button", { name: `Remove claim: ${REMOVED_CLAIM}` })).toHaveCount(0);

  // Ticking it on purpose maps it again.
  await paperMap(other).getByRole("checkbox", { name: REMOVED_CLAIM }).check();
  await paperMap(other).getByRole("button", { name: "Find evidence" }).click();
  await expect(paperMap(other).getByTestId("map-status")).not.toContainText("left out");
  await expect(paperMap(other).getByRole("button", { name: `Remove claim: ${REMOVED_CLAIM}` })).toBeVisible();
});

test("a claim removed in one tab while another tab is checking the map stays removed", async ({ context, page }) => {
  await fakeModel(context, 300);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await paperMap(page).getByLabel("Start from a paper").selectOption({ label: ROOT });
  await paperMap(page).getByRole("button", { name: "Build evidence map" }).click();
  await expect(links(page)).not.toHaveCount(0, { timeout: 15_000 });
  const claimed = links(page).filter({ hasText: REPORT }).nth(1);
  const claimId = (await claimed.getAttribute("data-claim"))!;
  await claimed.getByRole("button", { name: /^Agree/ }).click();

  const other = await context.newPage();
  await other.goto(".");
  await expect(other.getByText("The local model is ready.")).toBeVisible();
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(links(other)).not.toHaveCount(0);
  await paperMap(other).getByRole("button", { name: "Find evidence" }).click();
  await expect(paperMap(other).getByTestId("map-busy")).toBeVisible();
  await paperMap(page).getByRole("button", { name: `Remove claim: ${REMOVED_CLAIM}` }).click();
  await expect(paperMap(other).getByTestId("map-busy")).toBeVisible();
  await expect(paperMap(other).getByTestId("map-status")).toContainText("1 claim was left out", { timeout: 15_000 });
  await expect(links(other)).not.toHaveCount(0);
  await expect(paperMap(other).locator(`[data-claim="${claimId}"]`)).toHaveCount(0);
  const [map] = JSON.parse((await storedState(page))!).state.maps;
  expect(map.claimIds).not.toContain(claimId);
  expect(JSON.stringify([map.links, map.reviews, map.removed])).not.toContain(claimId);
});

/** A model that quotes everything it is given, so the quote for a short paper is the paper's whole text. */
async function quoteEverything(context: BrowserContext) {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "gpu", { value: { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) } });
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (args[1]?.name !== "claimatlas-lite-model") return Reflect.construct(target, args);
        const events = new EventTarget();
        return Object.assign(events, {
          postMessage({ id, kind, passage }: { id: number; kind: string; passage?: string }) {
            const data = kind === "load"
              ? { id, kind: "ready" }
              : { id, kind: "judgment", judgment: { kind: "judged", relation: "Supports", quote: passage, reason: "All of it." } };
            setTimeout(() => events.dispatchEvent(new MessageEvent("message", { data })), 0);
          },
          terminate() {},
        });
      },
    });
  });
}

test("a quote that is a short paper's whole text is withheld from a file, and comes back with the paper", async ({ context, page }) => {
  await quoteEverything(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page, ["report.pdf"]);
  await expectReady(page, 1);
  await buildClaimMap(page);
  const panel = claimMap(page);
  const link = panel.getByTestId("claim-map-link");
  const quote = (await link.getByTestId("link-quote").textContent())!;
  expect(quote).toContain("Follow-up studies compared those measurements");
  await link.getByRole("button", { name: /^Agree/ }).click();

  const file = await saveFile(page, OWN_CLAIM);
  await expect(maps(page).getByTestId("maps-status")).toContainText("1 link saved without its exact quote or matching text: with it, the file would hold the paper's whole text.");
  expect(file.text).not.toContain(QUOTE);
  expect(file.text).not.toContain("Follow-up studies");
  await expect(link.getByTestId("link-quote")).toHaveText(quote);

  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("maps-empty")).toBeVisible();
  await openFile(page, file.text);

  // Without the paper: everything but the quote, and Find evidence is off.
  const expectWithheld = async () => {
    await expect(link).toHaveCount(1);
    await expect(link).toContainText(REPORT);
    await expect(link.getByTestId("link-relation")).toHaveText("Supports");
    await expect(link).toContainText("Model reason: All of it.");
    await expect(link.getByTestId("review-state")).toHaveText("You agree with this link.");
    await expect(link.getByTestId("link-withheld")).toContainText("Exact quote withheld from the map file");
    await expect(link.getByTestId("link-withheld")).toContainText("needs the original PDF. Add the same PDF under Your papers to get it back.");
    await expect(link.getByTestId("link-quote")).toHaveCount(0);
    await expect(page.getByTestId("claim-build-button")).toBeDisabled();
    await expect(panel.getByTestId("missing-papers")).toContainText(REPORT);
  };
  await expectWithheld();
  await page.reload();
  await maps(page).getByRole("button", { name: /^Open: / }).click();
  await expectWithheld();
  const again = await saveFile(page, OWN_CLAIM);
  expect(JSON.parse(again.text).map).toEqual(JSON.parse(file.text).map);
  const [markdown] = await Promise.all([page.waitForEvent("download"), maps(page).getByRole("button", { name: /^Export Markdown/ }).click()]);
  expect(await contents(markdown)).toContain(`- **SUPPORTS** — [VERIFIED] ${REPORT}\n  _Exact quote withheld from the map file`);

  // Another paper does not bring it back; this one does, and the quote is kept.
  await addFiles(page, ["review.pdf"]);
  await expectReady(page, 1);
  await expectWithheld();
  await addFiles(page, ["report.pdf"]);
  const expectBack = async () => {
    await expect(link.getByTestId("link-quote")).toHaveText(quote);
    await expect(link.getByTestId("link-withheld")).toHaveCount(0);
    await expect(link.getByTestId("review-state")).toHaveText("You agree with this link.");
    await expect(page.getByTestId("claim-build-button")).toBeEnabled();
    await expect(panel.getByTestId("missing-papers")).toHaveCount(0);
  };
  await expectBack();
  expect(JSON.parse((await storedState(page))!).state.maps[0].links[0]).toMatchObject({ quote });
  expect(await storedState(page)).not.toContain("withheld");
  // A file opened where the paper is already here has its quote at once.
  await openFile(page, file.text);
  await confirm(page, "Replace my map");
  await expectBack();
});

test("a withheld quote on a map built from a paper comes back too, and Find evidence waits for its paper", async ({ context, page }) => {
  await quoteEverything(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page, ["root.pdf", "report.pdf"]);
  await expectReady(page, 2);
  await buildMap(page);
  const count = await links(page).count();
  const quote = (await links(page).first().getByTestId("link-quote").textContent())!;
  await links(page).first().getByRole("button", { name: /^Disagree/ }).click();
  const file = await saveFile(page, ROOT);
  await page.getByRole("button", { name: "Delete all my data" }).click();
  await confirm(page, "Delete all my data");
  await expect(page.getByTestId("maps-empty")).toBeVisible();

  // The paper the map starts from is there, the source is not.
  await addFiles(page, ["root.pdf"]);
  await expectReady(page, 1);
  await openFile(page, file.text);
  const findEvidence = paperMap(page).getByRole("button", { name: "Find evidence" });
  await expect(links(page)).toHaveCount(count);
  await expect(paperMap(page).getByTestId("link-withheld")).toHaveCount(count);
  await expect(links(page).first().getByTestId("review-state")).toHaveText("You disagree with this link.");
  await expect(findEvidence).toBeDisabled();
  await expect(paperMap(page).getByTestId("missing-papers").getByRole("listitem")).toHaveText([REPORT]);

  await addFiles(page, ["report.pdf"]);
  await expect(findEvidence).toBeEnabled();
  await expect(paperMap(page).getByTestId("link-withheld")).toHaveCount(0);
  await expect(links(page).first().getByTestId("link-quote")).toHaveText(quote);
  await expect(links(page).first().getByTestId("review-state")).toHaveText("You disagree with this link.");
  await expect.poll(() => storedState(page)).not.toContain("withheld");
});

test("a tab that still shows a removed claim or link cannot review it or remove it", async ({ context, page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  const claimed = links(page).filter({ hasText: REPORT }).nth(1);
  const claimId = (await claimed.getAttribute("data-claim"))!;
  const other = await context.newPage();
  await other.goto(".");
  const ofClaim = (tab: Page) => paperMap(tab).locator(`[data-testid="map-link"][data-claim="${claimId}"]`);
  const removeClaim = (tab: Page) => paperMap(tab).getByRole("button", { name: `Remove claim: ${REMOVED_CLAIM}` });
  const openOther = async () => {
    await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
    await expect(ofClaim(other)).not.toHaveCount(0);
  };
  const mapAgain = async () => {
    await paperMap(page).getByRole("checkbox", { name: REMOVED_CLAIM }).check();
    await paperMap(page).getByRole("button", { name: "Find evidence" }).click();
    await expect(ofClaim(page)).not.toHaveCount(0);
  };

  for (const action of [/^Agree/, /^Remove the link/]) {
    await openOther();
    const count = await ofClaim(page).count();
    await removeClaim(page).click();
    const before = await storedState(page);
    await ofClaim(other).first().getByRole("button", { name: action }).click();
    await expect(paperMap(other).getByTestId("map-status")).toContainText("not on your saved map any more");
    await expect(ofClaim(other)).toHaveCount(0);
    await expect(removeClaim(other)).toHaveCount(0);
    await expect(paperMap(other).getByRole("checkbox", { name: REMOVED_CLAIM })).not.toBeChecked();
    await expect(links(other)).not.toHaveCount(0);
    expect(await storedState(page)).toBe(before);
    // Mapped afresh, every link is there and none has a choice.
    await mapAgain();
    await expect(ofClaim(page)).toHaveCount(count);
    await expect(ofClaim(page).getByTestId("review-state")).toHaveText(Array(count).fill(""));
  }

  // One link that was removed: the other links of the claim stay.
  await openOther();
  const count = await links(other).count();
  await links(page).first().getByRole("button", { name: /^Remove the link/ }).click();
  const before = await storedState(page);
  await links(other).first().getByRole("button", { name: /^Disagree/ }).click();
  await expect(paperMap(other).getByTestId("map-status")).toContainText("not on your saved map any more");
  await expect(links(other)).toHaveCount(count - 1);
  expect(await storedState(page)).toBe(before);

  // The same on a map of the user's own claim.
  await buildClaimMap(page);
  await maps(other).getByRole("button", { name: `Open: ${OWN_CLAIM}` }).click();
  const own = (tab: Page) => claimMap(tab).getByTestId("claim-map-link");
  const ownCount = await own(page).count();
  await expect(own(other)).toHaveCount(ownCount);
  await own(page).first().getByRole("button", { name: /^Remove the link/ }).click();
  const ownBefore = await storedState(page);
  await own(other).first().getByRole("button", { name: /^Agree/ }).click();
  await expect(claimMap(other).getByTestId("claim-status")).toContainText("not on your saved map any more");
  await expect(own(other)).toHaveCount(ownCount - 1);
  expect(await storedState(page)).toBe(ownBefore);
});

test("choices on links that the browser could not save stay on the page, and are saved by the next check", async ({ page }) => {
  await page.goto(".");
  await addFiles(page, ["root.pdf", "report.pdf"]);
  await expectReady(page, 2);
  await buildMap(page);
  await addFiles(page, ["review.pdf"]);
  await expectReady(page, 3);
  const allow = (allowed: boolean) => allowSaving(page, allowed);
  const findEvidence = paperMap(page).getByRole("button", { name: "Find evidence" });
  await allow(false);
  await findEvidence.click();
  await expect(linkTo(page, REVIEW)).not.toHaveCount(0);
  await expect(paperMap(page).getByTestId("map-problem")).toBeVisible();
  await allow(true);

  // The saved map never had these links, so they were not taken off it either.
  const count = await linkTo(page, REVIEW).count();
  expect(count).toBeGreaterThan(1);
  await linkTo(page, REVIEW).nth(1).getByRole("button", { name: /^Remove the link/ }).click();
  await linkTo(page, REVIEW).first().getByRole("button", { name: /^Agree/ }).click();
  await expect(paperMap(page).getByTestId("map-problem")).toContainText("kept only on this page");
  await expect(linkTo(page, REVIEW)).toHaveCount(count - 1);
  await findEvidence.click();
  await expect(paperMap(page).getByTestId("map-problem")).toHaveCount(0);
  const expectKept = async () => {
    await expect(linkTo(page, REVIEW)).toHaveCount(count - 1);
    await expect(linkTo(page, REVIEW).first().getByTestId("review-state")).toHaveText("You agree with this link.");
  };
  await expectKept();
  await page.reload();
  await maps(page).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expectKept();
});

test("a map whose title and claims are a short paper's whole text is not saved to a file, and stays as it is", async ({ page }) => {
  const title = "Marsh notes";
  const sentences = [
    "Coastal wetlands retain carbon in their soils for many centuries of slow deposition.",
    "Restored marshes accumulate that carbon again within a few years of careful rewetting.",
    "Drained fields lose most of the same carbon within a single dry season of farming.",
  ];
  const short = (lines: string[]) => ({ name: "short.pdf", mimeType: "application/pdf", buffer: Buffer.from(sectionedPdf(title, lines)) });
  await page.goto(".");
  await addFiles(page, ["report.pdf"]);
  await page.getByTestId("pick-files-input").setInputFiles(short(["Abstract", ...sentences]));
  await expectReady(page, 2);
  await paperMap(page).getByLabel("Start from a paper").selectOption({ label: title });
  await paperMap(page).getByRole("button", { name: "Build evidence map" }).click();
  await expect(links(page)).not.toHaveCount(0);
  await links(page).first().getByRole("button", { name: /^Agree/ }).click();
  const before = await storedState(page);
  const count = await links(page).count();

  const downloads: string[] = [];
  page.on("download", (download) => downloads.push(download.suggestedFilename()));
  await maps(page).getByRole("button", { name: `Save map to file: ${title}` }).click();
  await expect(maps(page).getByTestId("maps-problem")).toContainText(`With the paper titles and the claims, the file would repeat the whole text of “${title}”.`);
  await expect(maps(page).getByTestId("maps-problem")).toContainText("no map file can keep everything this map needs without repeating that paper");
  await expect(maps(page).getByTestId("maps-status")).toHaveCount(0);
  expect(await storedState(page)).toBe(before);
  await page.reload();
  await maps(page).getByRole("button", { name: `Open: ${title}` }).click();
  await expect(links(page)).toHaveCount(count);
  await expect(links(page).first().getByTestId("review-state")).toHaveText("You agree with this link.");
  // The Markdown export is not a map file, and is still there. It is the only download.
  await Promise.all([page.waitForEvent("download"), maps(page).getByRole("button", { name: /^Export Markdown/ }).click()]);
  expect(downloads).toEqual([`${title.replace(" ", "-")}.md`]);
});

test("a choice made on a judgment that another tab has replaced is not saved, and the page shows the new judgment", async ({ context, page }) => {
  test.setTimeout(90_000);
  await fakeModel(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  await buildClaimMap(page);
  const other = await context.newPage();
  await other.goto(".");
  await expect(other.getByText("The local model is ready.")).toBeVisible();
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await maps(other).getByRole("button", { name: `Open: ${OWN_CLAIM}` }).click();

  const kinds = [
    { panel: paperMap, link: "map-link", status: "map-status", busy: "map-busy" },
    { panel: claimMap, link: "claim-map-link", status: "claim-status", busy: "claim-busy" },
  ];
  for (const { panel, link, status, busy } of kinds) {
    const to = (tab: Page, title: string) => panel(tab).getByTestId(link).filter({ has: tab.getByText(title, { exact: true }) });
    const relation = (tab: Page) => to(tab, REPORT).first().getByTestId("link-relation");
    const state = (tab: Page, title: string) => to(tab, title).first().getByTestId("review-state");
    const findEvidence = async (tab: Page) => {
      await panel(tab).getByRole("button", { name: "Find evidence" }).click();
      await expect(panel(tab).getByTestId(busy)).toBeHidden();
      await expect(panel(tab).getByTestId(status)).toContainText("evidence links for");
    };
    await expect(relation(other)).toHaveText("Supports");
    const count = await to(other, REPORT).count();

    // The browser refused to save this choice: it is on this page only.
    await allowSaving(other, false);
    await to(other, REVIEW).first().getByRole("button", { name: /^Agree/ }).click();
    await expect(state(other, REVIEW)).toHaveText("You agree with this link.");
    await allowSaving(other, true);

    for (const [action, next] of [[/^Agree/, "Contradicts"], [/^Remove the link/, "Extends"]] as const) {
      await judgeAs(page, next);
      await findEvidence(page);
      await expect(relation(page)).toHaveText(next);
      const before = await storedState(page);
      await expect(relation(other)).not.toHaveText(next);
      await to(other, REPORT).first().getByRole("button", { name: action }).click();
      await expect(panel(other).getByTestId(status)).toContainText("changed in another tab, so your choice was not saved");
      await expect(relation(other)).toHaveText(next);
      await expect(to(other, REPORT)).toHaveCount(count);
      await expect(state(other, REPORT)).toHaveText("");
      await expect(state(other, REVIEW)).toHaveText("You agree with this link.");
      expect(await storedState(page)).toBe(before);
    }

    // On the judgment that is there now, the choice is saved, and the next check saves the one that was refused.
    await to(other, REPORT).first().getByRole("button", { name: /^Disagree/ }).click();
    await expect(panel(other).getByTestId(status)).toHaveText("You disagree with this link.");
    await judgeAs(other, "Extends");
    await findEvidence(other);
    await other.reload();
    await maps(other).getByRole("button", { name: `Open: ${panel === paperMap ? ROOT : OWN_CLAIM}` }).click();
    await expect(state(other, REPORT)).toHaveText("You disagree with this link.");
    await expect(state(other, REVIEW)).toHaveText("You agree with this link.");
    await expect(other.getByText("The local model is ready.")).toBeVisible();
    await maps(other).getByRole("button", { name: `Open: ${OWN_CLAIM}` }).click();
  }
});

test("a choice does not reach a judgment that another tab made after this tab could not save its check", async ({ context, page }) => {
  test.setTimeout(120_000);
  await fakeModel(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  await buildClaimMap(page);
  const other = await context.newPage();
  await other.goto(".");

  const kinds = [
    { panel: paperMap, link: "map-link", status: "map-status", busy: "map-busy", problem: "map-problem", name: ROOT },
    { panel: claimMap, link: "claim-map-link", status: "claim-status", busy: "claim-busy", problem: "claim-problem", name: OWN_CLAIM },
  ];
  for (const { panel, link, status, busy, problem, name } of kinds) {
    const to = (tab: Page, title: string) => panel(tab).getByTestId(link).filter({ has: tab.getByText(title, { exact: true }) });
    const relation = (tab: Page) => to(tab, REPORT).first().getByTestId("link-relation");
    const state = (tab: Page, title: string) => to(tab, title).first().getByTestId("review-state");
    const agree = (title: string) => to(other, title).first().getByRole("button", { name: /^Agree/ }).click();
    const findEvidence = async (tab: Page, as: string) => {
      await judgeAs(tab, as);
      await panel(tab).getByRole("button", { name: "Find evidence" }).click();
      await expect(relation(tab)).toHaveText(as);
      await expect(panel(tab).getByTestId(busy)).toBeHidden();
      await expect(panel(tab).getByTestId(status)).toContainText("evidence links for");
    };
    const open = async () => {
      await expect(other.getByText("The local model is ready.")).toBeVisible();
      await maps(other).getByRole("button", { name: `Open: ${name}` }).click();
      await expect(relation(other)).toBeVisible();
    };
    await open();
    await expect(relation(other)).toHaveText("Supports");

    // A check that could not be saved, and a choice on another link of it that waits for the next one.
    await allowSaving(other, false);
    await findEvidence(other, "Extends");
    await expect(panel(other).getByTestId(problem)).toBeVisible();
    await agree(REVIEW);
    await allowSaving(other, true);
    await findEvidence(page, "Contradicts");
    const before = await storedState(page);
    await agree(REPORT);
    await expect(panel(other).getByTestId(status)).toContainText("changed in another tab, so your choice was not saved");
    await expect(relation(other)).toHaveText("Contradicts");
    await expect(state(other, REPORT)).toHaveText("");
    await expect(state(other, REVIEW)).toHaveText("You agree with this link.");
    expect(await storedState(page)).toBe(before);
    // The next check that is saved has the choice that still counts, and not the refused one.
    const expectSaved = async (choice: string) => {
      await expect(state(other, REPORT)).toHaveText("");
      await expect(state(other, REVIEW)).toHaveText(choice);
      await other.reload();
      await open();
      await expect(state(other, REPORT)).toHaveText("");
      await expect(state(other, REVIEW)).toHaveText(choice);
    };
    await findEvidence(other, "Contradicts");
    await expect(panel(other).getByTestId(problem)).toHaveCount(0);
    await expectSaved("You agree with this link.");

    // The choice was made first, and waits while the other tab replaces the judgment.
    await allowSaving(other, false);
    await agree(REPORT);
    await expect(state(other, REPORT)).toHaveText("You agree with this link.");
    await to(other, REVIEW).first().getByRole("button", { name: /^Disagree/ }).click();
    await allowSaving(other, true);
    await findEvidence(page, "Background");
    await findEvidence(other, "Background");
    await expect(panel(other).getByTestId(status)).toContainText("A choice that could not be saved before was left out");
    await expectSaved("You disagree with this link.");

    // On a judgment that nobody replaced, the choice waits and is saved.
    await allowSaving(other, false);
    await findEvidence(other, "Supports");
    await agree(REPORT);
    await allowSaving(other, true);
    await findEvidence(other, "Supports");
    await expect(panel(other).getByTestId(status)).not.toContainText("left out");
    await expect(state(other, REPORT)).toHaveText("You agree with this link.");
    await other.reload();
    await open();
    await expect(relation(other)).toHaveText("Supports");
    await expect(state(other, REPORT)).toHaveText("You agree with this link.");
  }
});

test("a removal that could not be saved does not take away the judgment that another tab saves while the next check runs", async ({ context, page }) => {
  test.setTimeout(120_000);
  await fakeModel(context);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  await buildClaimMap(page);
  const other = await context.newPage();
  await other.goto(".");

  const kinds = [
    { panel: paperMap, link: "map-link", status: "map-status", busy: "map-busy", problem: "map-problem", name: ROOT },
    { panel: claimMap, link: "claim-map-link", status: "claim-status", busy: "claim-busy", problem: "claim-problem", name: OWN_CLAIM },
  ];
  for (const { panel, link, status, busy, problem, name } of kinds) {
    const reports = (tab: Page) => panel(tab).getByTestId(link).filter({ has: tab.getByText(REPORT, { exact: true }) });
    const relation = (tab: Page) => reports(tab).first().getByTestId("link-relation");
    const findEvidence = (tab: Page) => panel(tab).getByRole("button", { name: "Find evidence" }).click();
    const expectDone = async (tab: Page) => {
      await expect(panel(tab).getByTestId(busy)).toBeHidden();
      await expect(panel(tab).getByTestId(problem)).toHaveCount(0);
      await expect(panel(tab).getByTestId(status)).toContainText("evidence links for");
    };
    const open = async () => {
      await expect(other.getByText("The local model is ready.")).toBeVisible();
      await maps(other).getByRole("button", { name: `Open: ${name}` }).click();
      await expect(relation(other)).toBeVisible();
    };
    /** Clicks Remove link while the browser refuses to save, and allows saving again. */
    const removeUnsaved = async () => {
      await allowSaving(other, false);
      await reports(other).first().getByRole("button", { name: /^Remove the link/ }).click();
      await expect(panel(other).getByTestId(problem)).toBeVisible();
      await expect(reports(other)).toHaveCount(count - 1);
      await allowSaving(other, true);
    };
    await open();
    const count = await reports(other).count();

    // Removed before the check, and then while it runs. Each time the other tab saves another judgment meanwhile.
    for (const [before, relationNow] of [[true, "Contradicts"], [false, "Extends"]] as const) {
      if (before) await removeUnsaved();
      await holdJudgments(other, true);
      await findEvidence(other);
      await expect.poll(() => heldJudgments(other)).toBeGreaterThan(0);
      if (!before) await removeUnsaved();
      await judgeAs(page, relationNow);
      await findEvidence(page);
      await expect(relation(page)).toHaveText(relationNow);
      await expectDone(page);
      await holdJudgments(other, false);
      await expect(panel(other).getByTestId(status)).toContainText("A choice that could not be saved before was left out");
      const expectReplacement = async () => {
        await expect(reports(other)).toHaveCount(count);
        await expect(panel(other).getByTestId(link).filter({ hasText: relationNow })).not.toHaveCount(0);
      };
      await expectReplacement();
      await other.reload();
      await open();
      await expectReplacement();
      await judgeAs(other, relationNow);
      await findEvidence(other);
      await expectDone(other);
      await expect(relation(other)).toHaveText(relationNow);
    }

    // On a judgment that nobody replaced, the removal is saved with the check.
    await removeUnsaved();
    await findEvidence(other);
    await expectDone(other);
    await expect(panel(other).getByTestId(status)).not.toContainText("left out");
    await expect(reports(other)).toHaveCount(count - 1);
    await other.reload();
    await maps(other).getByRole("button", { name: `Open: ${name}` }).click();
    await expect(panel(other).getByTestId(link)).not.toHaveCount(0);
    await expect(reports(other)).toHaveCount(count - 1);
  }
});

test("a claim that could not be taken off the saved map is taken off by the next check", async ({ page }) => {
  await page.goto(".");
  await addFiles(page);
  await expectReady(page, 3);
  await buildMap(page);
  const removeButton = page.getByRole("button", { name: `Remove claim: ${REMOVED_CLAIM}` });
  const claimId = await paperMap(page).locator(".map-claim").filter({ has: removeButton }).getByTestId("map-link").first().getAttribute("data-claim");
  await paperMap(page).locator(`[data-claim="${claimId}"]`).first().getByRole("button", { name: /^Agree/ }).click();
  const removeUnsaved = async () => {
    await allowSaving(page, false);
    await removeButton.click();
    await expect(paperMap(page).getByTestId("map-problem")).toBeVisible();
    await expect(removeButton).toHaveCount(0);
    await allowSaving(page, true);
  };
  const findEvidence = async () => {
    await paperMap(page).getByRole("button", { name: "Find evidence" }).click();
    await expect(paperMap(page).getByTestId("map-status")).toContainText("evidence links for");
  };
  // Ticked again before the check: the claim stays.
  await removeUnsaved();
  await paperMap(page).getByRole("checkbox", { name: REMOVED_CLAIM }).check();
  await findEvidence();
  await expect(removeButton).toBeVisible();

  await removeUnsaved();
  await findEvidence();
  await expect(paperMap(page).getByTestId("map-problem")).toHaveCount(0);
  await expect(removeButton).toHaveCount(0);
  const [map] = JSON.parse((await storedState(page))!).state.maps;
  expect(JSON.stringify([map.claimIds, map.links, map.reviews])).not.toContain(claimId);
});

test("a choice on a replaced judgment stops the check that is running in its tab, and says so", async ({ context, page }) => {
  await fakeModel(context, 700);
  await page.goto(".");
  await enableModel(page);
  await addFiles(page, ["root.pdf", "report.pdf"]);
  await expectReady(page, 2);
  await paperMap(page).getByLabel("Start from a paper").selectOption({ label: ROOT });
  await paperMap(page).getByRole("button", { name: "Build evidence map" }).click();
  await expect(links(page)).not.toHaveCount(0, { timeout: 15_000 });
  const other = await context.newPage();
  await other.goto(".");
  await expect(other.getByText("The local model is ready.")).toBeVisible();
  await maps(other).getByRole("button", { name: `Open: ${ROOT}` }).click();
  await expect(links(other)).not.toHaveCount(0);
  await judgeAs(page, "Contradicts");
  await paperMap(page).getByRole("button", { name: "Find evidence" }).click();
  await expect(links(page).first().getByTestId("link-relation")).toHaveText("Contradicts", { timeout: 15_000 });

  await paperMap(other).getByRole("button", { name: "Find evidence" }).click();
  await expect(paperMap(other).getByTestId("map-busy")).toBeVisible();
  await links(other).first().getByRole("button", { name: /^Agree/ }).click();
  await expect(paperMap(other).getByTestId("map-status")).toContainText("The check that was running was stopped.");
  await expect(links(other).first().getByTestId("link-relation")).toHaveText("Contradicts");
  await expect(links(other).first().getByTestId("review-state")).toHaveText("");
  await expect(paperMap(other).getByRole("button", { name: "Find evidence" })).toBeEnabled();
});
