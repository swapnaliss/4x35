// Root entry for Playwright (M2-05): the web app's config (`apps/web/playwright.config.ts`, the
// source of truth) run from the repository root, so a ticket gate such as
// `npx playwright test e2e/column-mapping.spec.ts` works from there. Paths the web config states
// relative to `apps/web` are re-rooted here; nothing else changes.
import { defineConfig } from "@playwright/test";
import web from "./apps/web/playwright.config";

const servers = web.webServer === undefined ? [] : [web.webServer].flat();

export default defineConfig({
  ...web,
  testDir: "apps/web/e2e",
  globalSetup: "./apps/web/e2e/global-setup.ts",
  webServer: servers.map((s) => ({ ...s, cwd: "apps/web" })),
});
