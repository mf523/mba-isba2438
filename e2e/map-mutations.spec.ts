import { expect, test } from "./helpers";
import { trackConsoleErrors } from "./helpers";
import { VALID_PDF } from "./fixtures";

test("map mutations: rename map, edit own root claim, honest delete guard, add suggestion, delete map", async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);
  await page.goto("/maps/new");

  await page.locator(".text-area").fill("Claim to edit before the mutation checks.");
  await page.getByRole("button", { name: "Create claim map" }).click();
  await page.waitForURL(/\/maps\//);
  await expect(page.getByTestId("claim-card")).toHaveCount(1);

  await page.getByRole("button", { name: "Rename" }).click();
  const titleInput = page.getByLabel("Map title");
  await titleInput.fill("Renamed mutation map");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("map-title")).toHaveText("Renamed mutation map");

  const rootCard = page.getByTestId("claim-card").first();
  await rootCard.getByTitle("Edit claim").click();
  const editBox = page.getByLabel("Claim text");
  await editBox.fill("Root claim edited in place.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("claim-card").first()).toContainText("Root claim edited in place.");

  await page.getByTestId("claim-card").first().getByTitle("Delete claim").click();
  await page.getByTestId("claim-card").first().getByTitle("Click again to delete").click();
  await expect(page.locator(".error-box")).toContainText("root of a map");

  const trayItems = page.locator(".tray-list li");
  await expect(trayItems.first()).toBeVisible();
  await trayItems.first().getByRole("button", { name: "+ Add to map" }).click();
  await expect(page.getByTestId("claim-card")).toHaveCount(2);

  const promoted = page.getByTestId("claim-card").nth(1);
  await expect(promoted.getByTitle("Edit claim")).toHaveCount(0);
  await expect(promoted.getByTitle("Delete claim")).toHaveCount(0);

  await page.getByRole("button", { name: "Delete map" }).click();
  await page.getByRole("button", { name: "Really delete?" }).click();
  await page.waitForURL("/");
  await expect(page.getByText("Renamed mutation map")).toHaveCount(0);
  await expect(page.getByText("No maps yet — upload a paper or start from a claim.")).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test("upload delete: own upload disappears from the workspace after deletion", async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);

  const uploadName = `deletable-upload-${Date.now()}`;
  await page.goto("/upload");
  const uploaded = page.waitForResponse((response) =>
    response.url().endsWith("/api/v1/papers") && response.request().method() === "POST",
  );
  await page.locator('input#pdf').setInputFiles({
    name: `${uploadName}.pdf`,
    mimeType: "application/pdf",
    buffer: VALID_PDF,
  });
  const { paper } = await (await uploaded).json();
  await expect(page.locator(".claim-pick li").first()).toBeVisible();

  await page.goto("/");
  const row = page.locator(".upload-row").filter({
    has: page.locator(`a[href="/upload?paper=${paper.id}"]`),
  });
  await expect(row).toBeVisible();
  await expect(row).toContainText(paper.title);

  page.once("dialog", (dialog) => dialog.accept());
  await row.getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});
