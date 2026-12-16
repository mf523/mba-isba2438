import { expect, test } from "./helpers";
import { trackConsoleErrors } from "./helpers";

test("W2: claim-first map → corpus expansion → promote from tray → prune", async ({ page }) => {  const consoleErrors = trackConsoleErrors(page);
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
  await trayItems.first().getByRole("button", { name: "+ Promote" }).click();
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
