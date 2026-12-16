import { expect, test } from "./helpers";
import { trackConsoleErrors } from "./helpers";
import { VALID_PDF } from "./fixtures";

test("W1: upload → extract → claim pick → map assembly → verify → export", async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);
  await page.goto("/upload");

  await page.locator('input#pdf').setInputFiles({
    name: "attention-study.pdf",
    mimeType: "application/pdf",
    buffer: VALID_PDF,
  });

  const claimPick = page.locator(".claim-pick li");
  await expect(claimPick).toHaveCount(3);

  await page.getByPlaceholder("Map title (optional)").fill("Attention evidence map");
  await page.getByRole("button", { name: "Build map" }).click();

  await page.waitForURL(/\/maps\//);
  await expect(page.getByTestId("map-title")).toHaveText("Attention evidence map");
  await expect(page.getByTestId("claim-card")).toHaveCount(3);

  await page.getByTestId("claim-card").first().locator(".claim-text").click();
  const inspector = page.getByTestId("inspector");
  await expect(inspector).toBeVisible();
  const edgeRows = inspector.getByTestId("edge-row");
  const edgeCount = await edgeRows.count();
  if (edgeCount === 0) {
    test.info().annotations.push({ type: "note", description: "no corpus edges matched for this fixture" });
  } else {
    await edgeRows.first().getByRole("button", { name: "✓ Agree" }).click();
    await expect(edgeRows.first().locator(".badge")).toContainText("you agreed");
  }

  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Export Markdown" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.md$/);

  expect(consoleErrors).toEqual([]);
});
