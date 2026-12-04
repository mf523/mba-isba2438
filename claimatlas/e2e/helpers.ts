import { expect, test, type Page } from "@playwright/test";

export function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    if (msg.text().includes("Failed to load resource")) return;
    errors.push(`console: ${msg.text()}`);
  });
  return errors;
}

export { expect, test };
