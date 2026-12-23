import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { EXAMPLE_ARXIV_IDS } from "../lib/collection/example-ids";
import { MODEL_ASSETS } from "../lib/model/assets.mjs";
import type { Judgment } from "../lib/model/judgment";
import type { ModelReply, ModelRequest } from "../lib/model/worker-protocol";
import { sectionedPdf } from "../test-support/pdfs";

// Synthetic abstracts based on the topics of the configured papers. The browser
// reads real PDF bytes and runs the normal map flow with a deterministic judge.
const ROOT = "Attention Is All You Need";
const CLAIM = "The Transformer uses self-attention to model sequences without recurrence.";
const EXTENDS = "Transformer-XL adds segment-level recurrence to self-attention to extend the context.";
const BACKGROUND = "This survey reviews efficient versions of Transformer self-attention.";

function paper(title: string, claim: string) {
  return sectionedPdf(title, [
    "Abstract", claim, "", "2. Methods",
    "Measurements were recorded at regular intervals throughout the study.",
    "Each run followed a fixed protocol before we compared the results.",
    "The final analysis excluded any runs with incomplete records.",
    "All remaining observations were included in the reported summary.",
  ]);
}

const fixtures = new Map([
  ["1706.03762v5", paper(ROOT, CLAIM)],
  ["1901.02860v3", paper("Transformer-XL", EXTENDS)],
  ["2004.05150v2", paper("Longformer", "Longformer makes Transformer self-attention more efficient for long documents.")],
  ["2104.09864v5", paper("RoFormer", "RoFormer uses rotary positions in Transformer self-attention.")],
  ["2009.06732v3", paper("Efficient Transformers", BACKGROUND)],
]);
const exampleUrls = EXAMPLE_ARXIV_IDS.map((id) => `https://arxiv.org/pdf/${id}`);
const modelUrls = MODEL_ASSETS.map(({ url }) => url);

async function watchDownloads(context: BrowserContext, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const basePath = new URL(baseURL).pathname.replace(/\/$/, "");
  const calls = { examples: [] as string[], unexpected: [] as string[], fail: false };
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && !request.postData()) {
      if (exampleUrls.includes(url.href)) {
        calls.examples.push(url.href);
        const id = url.pathname.split("/").at(-1)!;
        if (calls.fail && id === "2009.06732v3") {
          await route.abort("internetdisconnected");
        } else {
          await route.fulfill({
            body: Buffer.from(fixtures.get(id)!),
            contentType: "application/pdf",
            headers: { "Access-Control-Allow-Origin": origin },
          });
        }
        return;
      }
      if (modelUrls.includes(url.href)) {
        await route.fulfill({
          body: "{}",
          contentType: "application/octet-stream",
          headers: { "Access-Control-Allow-Origin": origin },
        });
        return;
      }
      if (url.origin === origin && (url.pathname === `${basePath}/` || url.pathname === `${basePath}/favicon.ico`
        || url.pathname.startsWith(`${basePath}/_next/static/`))) {
        await route.continue();
        return;
      }
    }
    calls.unexpected.push(`${request.method()} ${url.href}`);
    await route.abort();
  });
  return calls;
}

async function fakeJudge(context: BrowserContext) {
  await context.addInitScript(({ extendsQuote, backgroundQuote }) => {
    Object.defineProperty(navigator, "gpu", {
      value: { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) },
    });
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (args[1]?.name !== "claimatlas-lite-model") return Reflect.construct(target, args);
        const events = new EventTarget();
        return Object.assign(events, {
          postMessage(command: ModelRequest) {
            if (command.kind === "cancel") return;
            let data: ModelReply;
            if (command.kind === "load") {
              data = { id: command.id, kind: "ready" };
            } else {
              const { passage } = command;
              let judgment: Judgment = { kind: "unrelated" };
              if (passage.includes(extendsQuote)) {
                judgment = {
                  kind: "judged", relation: "Extends", quote: extendsQuote, reason: "The method adds recurrence.",
                };
              } else if (passage.includes(backgroundQuote)) {
                judgment = {
                  kind: "judged", relation: "Background", quote: backgroundQuote, reason: "The survey gives context.",
                };
              }
              data = { id: command.id, kind: "judgment", judgment };
            }
            queueMicrotask(() => events.dispatchEvent(new MessageEvent("message", { data })));
          },
          terminate() {},
        });
      },
    });
  }, { extendsQuote: EXTENDS, backgroundQuote: BACKGROUND });
}

const exampleButton = (page: Page) => page.getByRole("button", { name: "Try an example collection" });
const map = (page: Page) => page.getByRole("region", { name: "Build a map from a paper" });

test("the explicit example action downloads five PDFs that become papers, claims and judged links", async ({
  context, page, baseURL,
}) => {
  const calls = await watchDownloads(context, baseURL!);
  await fakeJudge(context);
  await page.goto(".");
  await expect(exampleButton(page)).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(calls.examples).toEqual([]);

  await exampleButton(page).hover();
  await exampleButton(page).focus();
  await page.getByRole("button", { name: "Enable local judging" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Download model" }).click();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
  expect(calls.examples).toEqual([]);

  await exampleButton(page).click();
  await expect(page.getByTestId("progress-count")).toHaveText("5 of 5 papers ready");
  expect(calls.examples.sort()).toEqual([...exampleUrls].sort());
  const root = page.getByTestId("paper").filter({ hasText: ROOT });
  await root.getByText("Show the extracted text").click();
  await expect(root.getByTestId("paper-text-preview")).toContainText(CLAIM);

  await map(page).getByLabel("Start from a paper").selectOption(ROOT);
  await expect(map(page).getByRole("checkbox", { name: CLAIM })).toBeChecked();
  await map(page).getByRole("button", { name: "Build evidence map" }).click();
  const extendsLink = map(page).getByTestId("map-link").filter({ hasText: "Transformer-XL" });
  const backgroundLink = map(page).getByTestId("map-link").filter({ hasText: "Efficient Transformers" });
  await expect(extendsLink.getByTestId("link-relation")).toHaveText("Extends");
  await expect(extendsLink.getByTestId("link-quote")).toHaveText(EXTENDS);
  await expect(backgroundLink.getByTestId("link-relation")).toHaveText("Background");
  await expect(backgroundLink.getByTestId("link-quote")).toHaveText(BACKGROUND);

  calls.examples.length = 0;
  await page.reload();
  await expect(page.getByTestId("progress-count")).toHaveText("5 of 5 papers ready");
  await map(page).getByLabel("Start from a paper").selectOption(ROOT);
  await expect(extendsLink.getByTestId("link-relation")).toHaveText("Extends");
  await page.waitForLoadState("networkidle");
  expect(calls.examples).toEqual([]);
  expect(calls.unexpected).toEqual([]);
});

test("an unreachable arXiv download leaves existing papers and map reviews usable before and after retry", async ({
  context, page, baseURL,
}) => {
  const calls = await watchDownloads(context, baseURL!);
  calls.fail = true;
  await page.goto(".");
  await expect(exampleButton(page)).toBeVisible();

  const inputs = [
    { title: "My wetland survey", claim: "Coastal wetlands store carbon in their soils." },
    { title: "My carbon report", claim: "Measurements confirmed that coastal wetlands store carbon." },
  ];
  await page.getByTestId("pick-files-input").setInputFiles(inputs.map(({ title, claim }) => ({
    name: `${title}.pdf`,
    mimeType: "application/pdf",
    buffer: Buffer.from(paper(title, claim)),
  })));
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 2 papers ready");
  await map(page).getByLabel("Start from a paper").selectOption(inputs[0].title);
  await map(page).getByRole("button", { name: "Build evidence map" }).click();
  const link = map(page).getByTestId("map-link").filter({ hasText: inputs[1].title });
  await link.getByRole("button", { name: /^Agree with the link/ }).click();
  expect(calls.examples).toEqual([]);

  await exampleButton(page).click();
  const failure = page.getByRole("alert").filter({ hasText: "could not be downloaded from arXiv" });
  await expect(failure).toContainText("to retry");
  await expect(exampleButton(page)).toBeEnabled();
  await expect(page.getByTestId("progress-count")).toHaveText("2 of 2 papers ready");
  await expect(link).toContainText("You agree with this link.");

  await page.waitForLoadState("networkidle");
  calls.examples.length = 0;
  calls.fail = false;
  await exampleButton(page).click();
  await expect(failure).toBeHidden();
  await expect(page.getByTestId("progress-count")).toHaveText("7 of 7 papers ready");
  await expect(link).toContainText("You agree with this link.");
  expect(calls.examples.sort()).toEqual([...exampleUrls].sort());

  await exampleButton(page).click();
  await expect(page.getByTestId("collection-notice")).toContainText("5 already in your collection");
  await expect(page.getByTestId("progress-count")).toHaveText("7 of 7 papers ready");
  await page.reload();
  await expect(page.getByTestId("progress-count")).toHaveText("7 of 7 papers ready");
  await map(page).getByLabel("Start from a paper").selectOption(inputs[0].title);
  await expect(link).toContainText("You agree with this link.");
  expect(calls.unexpected).toEqual([]);
});
