import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { MODEL_ASSETS, MODEL_NAME, MODEL_SIZE } from "../lib/model/assets.mjs";
import { STATE_KEY } from "../lib/local-state";

const modelUrls = MODEL_ASSETS.map(({ url }) => url);
const paperTitle = "Coastal soil survey";
const paperText = "Coastal wetlands retain carbon in their soils.";
const judgedLabels = /^(Supports|Contradicts|Extends|Background)$/;
const discovery = (page: Page) => page.getByRole("region", { name: "Find related papers" });

async function seedCollection(page: Page) {
  // Use the PDF-processing storage format, including a paper still being read.
  await page.evaluate(({ title, text }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("claimatlas-lite", 1);
    request.onupgradeneeded = () => {
      // Same schema as lib/collection/store.ts, so the collection panel can open it too.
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
      tx.objectStore("papers").put({ id: "p1", title, fileName: "soil.pdf", status: "done" });
      tx.objectStore("paperText").put({ id: "p1", text });
      tx.objectStore("papers").put({ id: "p2", title: "Carbon report still being read", status: "processing" });
      tx.objectStore("paperText").put({ id: "p2", text });
      tx.oncomplete = () => { database.close(); resolve(); };
      tx.onerror = () => { database.close(); reject(tx.error); };
    };
  }), { title: paperTitle, text: paperText });
}

async function searchCollection(page: Page) {
  const panel = discovery(page);
  await panel.getByLabel("Claim or keywords").fill("wetlands carbon");
  await panel.getByRole("button", { name: "Search collection" }).click();
}

async function expectKeywordLinks(page: Page) {
  const panel = discovery(page);
  await searchCollection(page);
  await expect(panel.getByRole("listitem")).toHaveCount(1);
  await expect(panel.getByRole("listitem")).toContainText(paperTitle);
  await expect(panel.getByText("Related, not judged", { exact: true })).toBeVisible();
  await expect(panel.getByText(judgedLabels)).toHaveCount(0);
}

async function fakeGpu(context: BrowserContext, available: boolean) {
  await context.addInitScript((enabled) => {
    Object.defineProperty(navigator, "gpu", {
      value: enabled ? { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) } : undefined,
    });
  }, available);
}

async function fakeModelWorker(context: BrowserContext) {
  await context.addInitScript((quote) => {
    window.Worker = new Proxy(window.Worker, {
      construct(target, args) {
        if (args[1]?.name !== "claimatlas-lite-model") return Reflect.construct(target, args);
        const events = new EventTarget();
        return Object.assign(events, {
          postMessage(command: { id: number; kind: string }) {
            queueMicrotask(() => events.dispatchEvent(new MessageEvent("message", {
              data: command.kind === "load" ? { id: command.id, kind: "ready" } : {
                id: command.id,
                kind: "judgment",
                judgment: { kind: "judged", relation: "Supports", quote, reason: "The study reports retention." },
              },
            })));
          },
          terminate() {},
        });
      },
    });
  }, paperText);
}

async function watchNetwork(context: BrowserContext, baseURL: string, modelStatus = 200) {
  const model: string[] = [];
  const unexpected: string[] = [];
  const origin = new URL(baseURL).origin;
  const basePath = new URL(baseURL).pathname.replace(/\/$/, "");
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (modelUrls.includes(url.href) && request.method() === "GET" && !request.postData()) {
      model.push(url.href);
      await route.fulfill({
        status: modelStatus,
        body: "{}",
        headers: { "Access-Control-Allow-Origin": origin, "Content-Type": "application/octet-stream" },
      });
    } else if (url.origin === origin && request.method() === "GET"
      && (url.pathname === `${basePath}/` || url.pathname === `${basePath}/favicon.ico`
        || url.pathname.startsWith(`${basePath}/_next/static/`))) {
      await route.continue();
    } else {
      unexpected.push(request.url());
      await route.abort();
    }
  });
  return { model, unexpected };
}

async function openConsent(page: Page) {
  await page.getByRole("button", { name: "Enable local judging" }).click();
  const prompt = page.getByRole("dialog");
  await expect(prompt.getByRole("heading")).toContainText(MODEL_NAME);
  await expect(prompt).toContainText(MODEL_SIZE);
  return prompt;
}

test("first download requires consent, then the saved model starts again without a model request", async ({ context, page, baseURL }) => {
  await fakeGpu(context, true);
  await fakeModelWorker(context);
  const network = await watchNetwork(context, baseURL!);
  await page.goto(".");
  const prompt = await openConsent(page);
  expect(network.model).toEqual([]);

  await prompt.getByRole("button", { name: "Download model" }).click();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
  expect(network.model).toEqual(modelUrls);

  network.model.length = 0;
  await seedCollection(page);
  await searchCollection(page);
  await expect(discovery(page).getByText("Supports", { exact: true })).toBeVisible();
  await expect(discovery(page).getByText(paperText, { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("The local model is ready.")).toBeVisible();
  expect(network.model).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test("canceling with Escape and declining from the prompt leave the model network idle", async ({ context, page, baseURL }) => {
  await fakeGpu(context, true);
  const network = await watchNetwork(context, baseURL!);
  await page.goto(".");
  await openConsent(page);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText(/Model download skipped/)).toBeVisible();

  const prompt = await openConsent(page);
  await prompt.getByRole("button", { name: "Continue with keywords" }).click();
  await expect(page.getByText(/Model download skipped/)).toBeVisible();
  await seedCollection(page);
  await expectKeywordLinks(page);
  await page.reload();
  await expect(page.getByText(/Keyword-only mode/)).toBeVisible();
  expect(network.model).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test("removal deletes model entries only and requires new consent before another download", async ({ context, page, baseURL }) => {
  await fakeGpu(context, true);
  await fakeModelWorker(context);
  const network = await watchNetwork(context, baseURL!);
  await page.goto(".");
  const prompt = await openConsent(page);
  await prompt.getByRole("button", { name: "Download model" }).click();
  await expect(page.getByText("The local model is ready.")).toBeVisible();

  await seedCollection(page);
  const expectedWorkspace = await page.evaluate(async (key) => {
    const otherModel = await caches.open("webllm/model");
    await otherModel.put("/other-model-file", new Response("other model"));
    const otherCache = await caches.open("other-cache");
    await otherCache.put("/other-page-data", new Response("other data"));
    return localStorage.getItem(key);
  }, STATE_KEY);

  network.model.length = 0;
  await page.getByRole("button", { name: "Remove downloaded model" }).click();
  await expect(page.getByText("Downloaded model removed.")).toBeVisible();
  await expectKeywordLinks(page);
  const after = await page.evaluate(async ({ key, files }) => ({
    workspace: localStorage.getItem(key),
    remaining: (await Promise.all(files.map(async ({ scope, url }) => !!(await (await caches.open(scope)).match(url)))))
      .filter(Boolean).length,
    otherModel: await (await caches.match("/other-model-file", { cacheName: "webllm/model" }))?.text(),
    otherData: await (await caches.match("/other-page-data", { cacheName: "other-cache" }))?.text(),
  }), { key: STATE_KEY, files: MODEL_ASSETS });
  expect(after).toEqual({ workspace: expectedWorkspace, remaining: 0, otherModel: "other model", otherData: "other data" });

  await page.reload();
  await openConsent(page);
  expect(network.model).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test("removal reports storage errors", async ({ context, page, baseURL }) => {
  await fakeGpu(context, false);
  await context.addInitScript(() => {
    Cache.prototype.delete = async () => { throw new Error("storage is blocked"); };
  });
  const network = await watchNetwork(context, baseURL!);
  await page.goto(".");
  await page.getByRole("button", { name: "Remove downloaded model" }).click();
  await expect(page.getByText("Could not remove all model files. Try again.")).toBeVisible();
  expect(network.model).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test("a browser without WebGPU stays in keyword-only mode", async ({ context, page, baseURL }) => {
  await fakeGpu(context, false);
  const network = await watchNetwork(context, baseURL!);
  await page.goto(".");
  await expect(page.getByText(/Compatible WebGPU is unavailable/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Enable local judging" })).toHaveCount(0);
  await seedCollection(page);
  await expectKeywordLinks(page);
  expect(network.model).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test("a download error is explained and never silently retries", async ({ context, page, baseURL }) => {
  await fakeGpu(context, true);
  const network = await watchNetwork(context, baseURL!, 503);
  await page.goto(".");
  const prompt = await openConsent(page);
  await prompt.getByRole("button", { name: "Download model" }).click();
  await expect(page.getByText(/The model download could not be completed/)).toBeVisible();
  await seedCollection(page);
  await expectKeywordLinks(page);
  expect(network.model).toEqual([modelUrls[0]]);
  expect(network.unexpected).toEqual([]);
});

test("the actual WebLLM worker reports invalid cached WASM as a startup failure without trying the network", async ({
  context, page, baseURL,
}) => {
  await fakeGpu(context, true);
  const network = await watchNetwork(context, baseURL!);
  await page.goto(".");
  const prompt = await openConsent(page);
  await prompt.getByRole("button", { name: "Download model" }).click();
  await expect(page.getByText(/The saved model could not start/)).toBeVisible();
  await seedCollection(page);
  await expectKeywordLinks(page);
  expect(network.model).toEqual(modelUrls);

  network.model.length = 0;
  await page.reload();
  await expect(page.getByText(/The saved model could not start/)).toBeVisible();
  expect(network.model).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test("searching an empty workspace reads the collection without writing to it", async ({ context, page, baseURL }) => {
  await fakeGpu(context, false);
  const network = await watchNetwork(context, baseURL!);
  await page.goto(".");
  await searchCollection(page);
  await expect(page.getByText("No processed papers are saved in this browser yet.")).toBeVisible();
  // The collection panel opens (and so creates) the empty paper database on load. Discovery
  // only reads it: no other database appears and the collection's stores stay empty.
  const stored = await page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((entry) => entry.name);
    if (!names.includes("claimatlas-lite")) return { names, rows: 0 };
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("claimatlas-lite");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(["papers", "paperText"], "readonly");
      const counts = await Promise.all(["papers", "paperText"].map((store) => new Promise<number>((resolve, reject) => {
        const request = transaction.objectStore(store).count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      })));
      return { names, rows: counts[0] + counts[1] };
    } finally {
      database.close();
    }
  });
  expect(stored.names.filter((name) => name !== "claimatlas-lite")).toEqual([]);
  expect(stored.rows).toBe(0);
  expect(network.model).toEqual([]);
  expect(network.unexpected).toEqual([]);
});
