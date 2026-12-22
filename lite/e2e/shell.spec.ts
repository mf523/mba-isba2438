import { expect, test, type Page, type Request } from "@playwright/test";
import { STATE_KEY } from "../lib/local-state";
import { ALLOWED_NETWORK_CALLS, PRIVACY_PROMISE } from "../lib/network-policy";

// A key the full edition writes on its own origin. Lite must never touch it.
const FULL_EDITION_KEY = "claimatlas.claimDraft.v1";
const FULL_EDITION_VALUE = JSON.stringify({ text: "a full-edition draft" });

type Watch = { requests: Request[]; pageErrors: Error[] };

function watch(page: Page): Watch {
  const w: Watch = { requests: [], pageErrors: [] };
  page.on("request", (r) => w.requests.push(r));
  page.on("pageerror", (e) => w.pageErrors.push(e));
  return w;
}

/**
 * At this stage the only allowed network call is loading the page itself (lite PRD §5, item 1):
 * same-origin GETs for the HTML document and its static assets. No API, no outside host.
 */
function expectOnlyPageLoad(w: Watch, baseURL: string) {
  const origin = new URL(baseURL).origin;
  const basePath = new URL(baseURL).pathname.replace(/\/$/, "");
  const offenders = w.requests
    .map((r) => ({ method: r.method(), url: new URL(r.url()), type: r.resourceType() }))
    .filter(
      ({ method, url, type }) =>
        url.origin !== origin ||
        method !== "GET" ||
        url.pathname.startsWith("/api/") ||
        !(
          url.pathname === `${basePath}/` ||
          url.pathname === `${basePath}/favicon.ico` ||
          url.pathname.startsWith(`${basePath}/_next/static/`)
        ) ||
        ["fetch", "xhr", "websocket", "eventsource", "ping"].includes(type),
    )
    .map(({ method, url, type }) => `${method} ${url.href} (${type})`);
  expect(offenders, "network calls beyond loading the page").toEqual([]);
  expect(w.requests.length).toBeGreaterThan(0);
}

async function readStorage(page: Page, key: string) {
  return page.evaluate((k) => window.localStorage.getItem(k), key);
}

test.beforeEach(async ({ context }) => {
  // Anything that tries to leave this machine fails loudly instead of silently succeeding.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort("blockedbyclient"));
});

test("first screen shows the privacy promise and the network disclosure, and only loads the page", async ({
  page,
  baseURL,
}) => {
  const w = watch(page);
  await page.goto(".");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(PRIVACY_PROMISE);
  await expect(page.getByText("Pre-release preview", { exact: true })).toBeVisible();
  const items = page.getByTestId("network-disclosure").getByRole("listitem");
  await expect(items).toHaveText([...ALLOWED_NETWORK_CALLS]);
  await expect(page.getByTestId("local-state-ok")).toBeVisible();

  await page.waitForLoadState("networkidle");
  expectOnlyPageLoad(w, baseURL!);
  expect(w.pageErrors).toEqual([]);
});

test("versioned local state survives a reload and leaves full-edition data alone", async ({ page, baseURL }) => {
  const w = watch(page);
  await page.goto(".");
  await page.evaluate(([k, v]) => window.localStorage.setItem(k, v), [FULL_EDITION_KEY, FULL_EDITION_VALUE]);
  await page.reload();

  const ok = page.getByTestId("local-state-ok");
  await expect(ok).toBeVisible();
  const createdAt = await ok.getAttribute("data-state-created-at");
  expect(createdAt).toBeTruthy();

  const stored = JSON.parse((await readStorage(page, STATE_KEY))!);
  expect(stored.schemaVersion).toBe(1);
  expect(stored.state.createdAt).toBe(createdAt);

  await page.reload();
  await expect(page.getByTestId("local-state-ok")).toHaveAttribute("data-state-created-at", createdAt!);
  await expect(page.getByTestId("local-state-ok")).toContainText("Your Lite workspace in this browser was created");

  const keys = await page.evaluate(() => Object.keys(window.localStorage).sort());
  expect(keys).toEqual([STATE_KEY, FULL_EDITION_KEY].sort());
  expect(await readStorage(page, FULL_EDITION_KEY)).toBe(FULL_EDITION_VALUE);

  await page.waitForLoadState("networkidle");
  expectOnlyPageLoad(w, baseURL!);
  expect(w.pageErrors).toEqual([]);
});

test("corrupt local state fails visibly and can be reset without an uncaught error", async ({ page, baseURL }) => {
  const w = watch(page);
  await page.goto(".");
  await page.evaluate(
    ([k, v, fk, fv]) => {
      window.localStorage.setItem(k, v);
      window.localStorage.setItem(fk, fv);
    },
    [STATE_KEY, "{not json", FULL_EDITION_KEY, FULL_EDITION_VALUE],
  );
  await page.reload();

  const problem = page.getByTestId("local-state-problem");
  await expect(problem).toBeVisible();
  await expect(problem).toHaveAttribute("role", "alert");
  await expect(problem).toContainText("Your saved Lite data could not be opened.");
  // Nothing is erased until the user chooses to reset.
  expect(await readStorage(page, STATE_KEY)).toBe("{not json");

  await problem.getByRole("button", { name: "Reset Lite data in this browser" }).click();
  await expect(page.getByTestId("local-state-ok")).toContainText("A new Lite workspace was just created");
  expect(JSON.parse((await readStorage(page, STATE_KEY))!).schemaVersion).toBe(1);
  expect(await readStorage(page, FULL_EDITION_KEY)).toBe(FULL_EDITION_VALUE);

  await page.reload();
  await expect(page.getByTestId("local-state-ok")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expectOnlyPageLoad(w, baseURL!);
  expect(w.pageErrors).toEqual([]);
});

test("state from a newer Lite version is reported as incompatible, kept, and resettable", async ({ page }) => {
  const w = watch(page);
  const newer = JSON.stringify({ schemaVersion: 99, savedAt: "2030-01-01T00:00:00.000Z", state: {} });
  await page.goto(".");
  await page.evaluate(([k, v]) => window.localStorage.setItem(k, v), [STATE_KEY, newer]);
  await page.reload();

  const problem = page.getByTestId("local-state-problem");
  await expect(problem).toContainText("newer version of ClaimAtlas Lite");
  expect(await readStorage(page, STATE_KEY)).toBe(newer);

  await problem.getByRole("button", { name: "Reset Lite data in this browser" }).click();
  await expect(page.getByTestId("local-state-ok")).toBeVisible();
  expect(w.pageErrors).toEqual([]);
});
