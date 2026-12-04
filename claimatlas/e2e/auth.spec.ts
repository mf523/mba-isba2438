import { expect, test } from "@playwright/test";

test("sign-in affordance renders for anonymous users", async ({ page }) => {
  await page.goto("/");
  const signIn = page.locator(".site-header").getByText("Sign in with Google");
  await expect(signIn).toBeVisible();
  const href = await signIn.getAttribute("href");
  expect(href).toBe("/api/auth/google/start");
});

test("sign-in start returns honest 501 when unconfigured (CI has no Google creds)", async ({
  page,
}) => {
  const response = await page.request.get("/api/auth/google/start");
  if (response.status() === 302) {
    expect(response.headers()["location"]).toContain("accounts.google.com");
  } else {
    expect(response.status()).toBe(501);
    const body = await response.json();
    expect(body.error.code).toBe("NOT_IMPLEMENTED");
  }
});
