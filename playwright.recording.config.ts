import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e/recording",
  timeout: 40 * 60_000,
  expect: { timeout: 30_000 },
  workers: 1,
  retries: 0,
  outputDir: "test-results/recording",
  use: {
    baseURL: process.env.RECORDING_BASE_URL || "http://localhost:3000",
    viewport: { width: 1440, height: 1000 },
    headless: process.env.HEADED !== "1",
    trace: "on",
    screenshot: "only-on-failure",
    video: "on",
  },
});
