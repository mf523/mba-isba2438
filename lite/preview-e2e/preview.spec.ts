import { expect, test } from "@playwright/test";
import { PRIVACY_PROMISE } from "../lib/network-policy";

test("the published preview and its deployment identity are browser-accessible", async ({ page, request, baseURL }) => {
  const expectedCommit = process.env.GITHUB_SHA;
  if (!expectedCommit) throw new Error("GITHUB_SHA is required");

  const response = await page.goto(".");
  expect(response?.ok()).toBe(true);
  await expect(page.getByText("ClaimAtlas Lite", { exact: true })).toBeVisible();
  await expect(page.getByText("Pre-release preview", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(PRIVACY_PROMISE);

  const metadataResponse = await request.get(`preview.json?commit=${expectedCommit}`, {
    headers: { "cache-control": "no-cache" },
  });
  expect(metadataResponse.ok()).toBe(true);
  const metadata = await metadataResponse.json();
  expect(metadata).toMatchObject({
    schemaVersion: 1,
    status: "available",
    edition: "preview",
    url: baseURL,
    commit: expectedCommit,
  });
});
