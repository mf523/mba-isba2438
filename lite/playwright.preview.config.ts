import { defineConfig } from "@playwright/test";

const baseURL = process.env.CLAIMATLAS_LITE_PREVIEW_URL;
if (!baseURL) throw new Error("CLAIMATLAS_LITE_PREVIEW_URL is required");

export default defineConfig({
  testDir: "./preview-e2e",
  timeout: 30_000,
  expect: { timeout: 15_000 },
  retries: 2,
  use: {
    baseURL: baseURL.endsWith("/") ? baseURL : `${baseURL}/`,
    trace: "on-first-retry",
  },
});
