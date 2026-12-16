import { expect, test } from "@playwright/test";

test("sign-in affordance renders for anonymous users", async ({ page }) => {
  await page.goto("/");
  const signIn = page.locator(".site-header").getByText("Sign in with Google");
  await expect(signIn).toBeVisible();
  const href = await signIn.getAttribute("href");
  expect(href).toBe("/api/auth/google/start");
});

test("unconfigured sign-in lands back home with a friendly message (CI has no Google creds)", async ({
  page,
}) => {
  const response = await page.request.get("/api/auth/google/start", { maxRedirects: 0 });
  expect(response.status()).toBe(302);
  const location = response.headers()["location"];
  expect(location).toContain("/?authError=");
  expect(location).toContain("not%20configured");

  await page.goto("/");
  await page.locator(".site-header").getByRole("link", { name: "Sign in with Google" }).click();
  await page.waitForURL(/\/\?authError=/);
  await expect(page.locator(".auth-error")).toContainText("Google sign-in is not configured");
});
