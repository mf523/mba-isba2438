import { expect, test } from "./helpers";
import { trackConsoleErrors } from "./helpers";
import { CORRUPT_PDF, VALID_PDF } from "./fixtures";

test("failure path: corrupt PDF shows honest FAILED reason, retry works", async ({ page }) => {
  const consoleErrors = trackConsoleErrors(page);
  await page.goto("/upload");

  await page.locator('input#pdf').setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: CORRUPT_PDF,
  });

  const alert = page.locator(".error-box");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(/could not parse|failed/i);

  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator('input#pdf')).toBeVisible();

  await page.locator('input#pdf').setInputFiles({
    name: "attention-study.pdf",
    mimeType: "application/pdf",
    buffer: VALID_PDF,
  });
  await expect(page.locator(".claim-pick li").first()).toBeVisible();

  expect(consoleErrors).toEqual([]);
});
