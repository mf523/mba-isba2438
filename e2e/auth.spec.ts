import { expect, test } from "@playwright/test";

test("anonymous users see a sign-in affordance and can keep working", async ({ page }) => {
  await page.goto("/");
  const signIn = page.locator(".site-header").getByText("Sign in", { exact: true });
  await expect(signIn).toBeVisible();
  expect(await signIn.getAttribute("href")).toBe("/signin");
  await expect(page.getByText("Anonymous mode — uploads are capped at 3/hour.")).toBeVisible();
});

test("sign up carries the anonymous visitor into an account", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto("/");
  await page.locator(".site-header").getByText("Sign in", { exact: true }).click();
  await page.waitForURL(/\/signin/);
  await page.locator('form[action="/api/auth/register"] input[name="email"]').fill(email);
  await page.locator('form[action="/api/auth/register"] input[name="password"]').fill("e2e-password-8");
  await page.locator('form[action="/api/auth/register"] button[type="submit"]').click();
  await page.waitForURL(/localhost:\d+\/$/);
  await expect(page.locator(".site-header")).toContainText(`Signed in as ${email}`);
});

test("wrong password shows a friendly message and keeps the visitor anonymous", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto("/signin");
  await page.locator('form[action="/api/auth/signin"] input[name="email"]').fill(email);
  await page.locator('form[action="/api/auth/signin"] input[name="password"]').fill("no-such-account");
  await page.locator('form[action="/api/auth/signin"] button[type="submit"]').click();
  await page.waitForURL(/\/signin\?authError=/);
  await expect(page.locator(".auth-error")).toContainText("Invalid email or password");
  await page.goto("/");
  await expect(page.getByText("Anonymous mode — uploads are capped at 3/hour.")).toBeVisible();
});

test("sign out returns the visitor to anonymous mode", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto("/signin");
  await page.locator('form[action="/api/auth/register"] input[name="email"]').fill(email);
  await page.locator('form[action="/api/auth/register"] input[name="password"]').fill("e2e-password-8");
  await page.locator('form[action="/api/auth/register"] button[type="submit"]').click();
  await page.waitForURL(/localhost:\d+\/$/);
  await page.locator('form[action="/api/auth/signout"] button[type="submit"]').click();
  await page.waitForURL(/localhost:\d+\/$/);
  await expect(page.locator(".site-header")).toContainText("Anonymous mode");
  await expect(page.locator(".site-header").getByText("Sign in", { exact: true })).toBeVisible();
});
