import { join } from "node:path";
import { defineConfig } from "@playwright/test";

// S6 of the M3-08 load test (`scripts/load/clear-500.spec.ts`), started by `scripts/load/run.mjs`
// with APP_BASE_URL, the e2e credentials and the batch to clear in its environment.
const base = process.env.APP_BASE_URL;
if (!base) throw new Error("APP_BASE_URL is not set (run it through scripts/load/run.mjs)");

export default defineConfig({
  testDir: ".",
  testMatch: /clear-500\.spec\.ts/,
  outputDir: join(import.meta.dirname, "..", "..", ".review", "M3-08", "results"),
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  timeout: 3_600_000,
  use: {
    baseURL: base,
    channel: process.env.PW_CHANNEL ?? "chrome",
    reducedMotion: "reduce",
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
});
