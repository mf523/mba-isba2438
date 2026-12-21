import { defineConfig } from "@playwright/test";

// Browser tests for the static ClaimAtlas Lite site. They need no database,
// worker or model: build with `npm run lite:build`, then `npm run lite:test:e2e`.
const port = Number(process.env.LITE_PORT ?? 3200);

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    trace: "on-first-retry",
  },
  webServer: {
    command: `node scripts/serve.mjs ${port}`,
    url: `http://127.0.0.1:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
