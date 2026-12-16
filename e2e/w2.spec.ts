import { expect, test } from "./helpers";
import { trackConsoleErrors } from "./helpers";

test("W2: claim-first map → corpus expansion → add a suggested claim → prune", async ({ page }) => {  const consoleErrors = trackConsoleErrors(page);
  await page.goto("/maps/new");

  await page.locator(".text-area").fill(
    "Attention mechanisms in transformers improve reasoning quality across long documents.",
  );
  await page.getByRole("button", { name: "Create claim map" }).click();

  await page.waitForURL(/\/maps\//);
  await expect(page.getByTestId("root-claim")).toContainText("Attention mechanisms");
  await expect(page.getByTestId("claim-card")).toHaveCount(1);

  await page.getByTestId("claim-card").first().locator(".claim-text").click();
  await expect(page.getByTestId("inspector").getByTestId("edge-row").first()).toBeVisible();
  await page.getByTestId("inspector").locator("header .icon-btn").click();

  const trayItems = page.locator(".tray-list li");
  await expect(trayItems.first()).toBeVisible();
  const before = await page.getByTestId("claim-card").count();
  await trayItems.first().getByRole("button", { name: "+ Add to map" }).click();
  await expect(page.getByTestId("claim-card")).toHaveCount(before + 1);

  await page.getByTestId("claim-card").nth(1).locator(".icon-btn").click();
  await expect(page.getByTestId("claim-card")).toHaveCount(before);

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export Markdown" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.md$/);

  expect(consoleErrors).toEqual([]);
});

test("W2 draft: unsent claim text survives a refresh, then clears after submit", async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);
  await page.goto("/maps/new");

  const draft = "Domain-specific pre-training beats fine-tuning for low-resource tasks.";
  await page.locator(".text-area").fill(draft);
  await page.reload();
  await expect(page.locator(".text-area")).toHaveValue(draft);
  await expect(page.getByRole("status")).toContainText("Draft restored");

  await page.getByRole("button", { name: "Create claim map" }).click();
  await page.waitForURL(/\/maps\//);
  await expect(page.getByTestId("root-claim")).toContainText("Domain-specific pre-training");

  await page.goto("/maps/new");
  await expect(page.locator(".text-area")).toHaveValue("");
  expect(consoleErrors).toEqual([]);
});

test("W2 drafts list: save, persist, reuse, delete, empty state, corrupt-reset notice", async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);
  await page.goto("/maps/new");
  await expect(page.getByTestId("drafts-empty")).toBeVisible();

  const first = "Drafted claim one: retrieval beats long context stuffing.";
  const second = "Drafted claim two: curriculum learning speeds convergence.";
  await page.locator(".text-area").fill(first);
  await page.getByTestId("save-draft").click();
  await page.locator(".text-area").fill(second);
  await page.getByTestId("save-draft").click();

  const list = page.getByTestId("drafts-list");
  await expect(list).toContainText(second);
  await expect(list).toContainText(first);

  await page.reload();
  await expect(page.getByTestId("drafts-list")).toContainText(second);
  await expect(page.getByTestId("drafts-list")).toContainText(first);

  await list.getByRole("button", { name: "Reuse" }).first().click();
  await expect(page.locator(".text-area")).toHaveValue(second);

  const deleteBtn = list.getByRole("button", { name: "Delete" }).first();
  await deleteBtn.click();
  await list.getByRole("button", { name: "Really delete?" }).first().click();
  await expect(list).toContainText(first);
  await expect(list).not.toContainText(second);

  await page.evaluate(() => window.localStorage.setItem("claimatlas.draftList.v1", "{broken"));
  await page.reload();
  await expect(page.getByTestId("drafts-reset")).toContainText("unreadable and have been reset");
  await expect(page.getByTestId("drafts-empty")).toBeVisible();
  expect(consoleErrors).toEqual([]);
});
