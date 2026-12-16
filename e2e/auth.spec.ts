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

test("wrong password shows a plain message beside the sign-in form and keeps the email", async ({ page }) => {
  const email = `e2e-${Date.now()}@example.com`;
  await page.goto("/signin");
  const signinCard = page.locator("section.auth-card").filter({ has: page.getByRole("heading", { name: "Sign in" }) });
  await signinCard.locator('input[name="email"]').fill(email);
  await signinCard.locator('input[name="password"]').fill("no-such-account");
  await signinCard.locator('button[type="submit"]').click();
  await page.waitForURL(/\/signin\?/);
  await expect(page.locator(".auth-error")).toContainText("don't match an account");
  await expect(signinCard.locator(".auth-error")).toBeVisible();
  await expect(signinCard.locator('input[name="email"]')).toHaveValue(email);
  await page.goto("/");
  await expect(page.getByText("Anonymous mode — uploads are capped at 3/hour.")).toBeVisible();
});

test("sign-up errors land beside the sign-up form with the email kept", async ({ page }) => {
  const email = `e2e-dup-${Date.now()}@example.com`;
  await page.goto("/signin");
  const signupForm = 'form[action="/api/auth/register"]';
  await page.locator(`${signupForm} input[name="email"]`).fill(email);
  await page.locator(`${signupForm} input[name="password"]`).fill("e2e-password-8");
  await page.locator(`${signupForm} button[type="submit"]`).click();
  await page.waitForURL(/localhost:\d+\/$/);
  await page.locator('form[action="/api/auth/signout"] button[type="submit"]').click();
  await page.waitForURL(/localhost:\d+\/$/);

  await page.goto("/signin");
  const signupCard = page.locator("section.auth-card").filter({ has: page.getByRole("heading", { name: "Create an account" }) });
  await signupCard.locator('input[name="email"]').fill(email);
  await signupCard.locator('input[name="password"]').fill("e2e-password-8");
  await signupCard.locator('button[type="submit"]').click();
  await page.waitForURL(/\/signin\?/);
  await expect(signupCard.locator(".auth-error")).toContainText("already exists");
  await expect(signupCard.locator('input[name="email"]')).toHaveValue(email);
  await expect(page.locator("section.auth-card").filter({ has: page.getByRole("heading", { name: "Sign in" }) }).locator(".auth-error")).toHaveCount(0);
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
