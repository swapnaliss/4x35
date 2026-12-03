import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// Storyboard e2e on production (M2-26, `.kiro/specs/storyboard-e2e/`). Run with `make e2e-prod`:
// the base URL is APP_BASE_URL (the deployed Render service), the e2e user signs in with
// E2E_USER_EMAIL / E2E_USER_PASSWORD. Nothing is started or seeded locally; every write goes to the
// dedicated `e2e` workspace. Trace, screenshots and the run log go to .review/M2-26/ (gitignored).
const base = process.env.APP_BASE_URL;
if (!base) throw new Error("APP_BASE_URL is not set (see .env.example; run `make e2e-prod`)");

export default defineConfig({
  testDir: ".",
  testMatch: /storyboard\.spec\.ts/,
  outputDir: join(import.meta.dirname, "..", ".review", "M2-26", "results"),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  // One serial walk of the storyboard; clearing 500 rows waits out the 300/min per-user API limit.
  timeout: 3_600_000,
  use: {
    baseURL: base,
    channel: process.env.PW_CHANNEL ?? "chrome",
    acceptDownloads: true,
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
    trace: "on",
    screenshot: "on",
  },
});
