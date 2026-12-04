import { execSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";

// Two suites, ports following PORT_OFFSET so parallel worktrees never collide:
//   gallery  the component gallery on the Vite dev server (M1-06)
//   app      the thin slice (M1-07, `thin-slice*.spec.ts`) against the real server serving the
//            built web app on one origin. Locally the config starts `apps/server` (MODE=all) on
//            8080 + PORT_OFFSET against the local Postgres, and `e2e/global-setup.ts` seeds a
//            synthetic owner. With E2E_BASE_URL set (production), nothing is started or seeded:
//            the run signs in with E2E_USER_EMAIL / E2E_USER_PASSWORD from the environment.
const offset = Number(process.env.PORT_OFFSET ?? 0);
const galleryPort = 5173 + offset;
const galleryURL = `http://127.0.0.1:${galleryPort}`;
const remote = process.env.E2E_BASE_URL;
const appPort = 8080 + offset;
// `localhost` (not 127.0.0.1): Chrome treats it as a secure context for the `__Host-` cookie.
const appURL = remote ?? `http://localhost:${appPort}`;
const localDb =
  process.env.E2E_DATABASE_URL ??
  `postgres://postgres:postgres@127.0.0.1:${5432 + offset}/postgres`;
// Fresh synthetic keys per local run (not credentials: a local, throwaway server).
const localKey = () => randomBytes(24).toString("base64url");
const localCommit = () => {
  try {
    return execSync("git rev-parse HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
};

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  timeout: 120_000,
  use: {
    // P-30: the installed Google Chrome, the same engine the reviewer screenshots come from.
    channel: process.env.PW_CHANNEL ?? "chrome",
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "gallery",
      testMatch: /gallery-.*\.spec\.ts/,
      use: { baseURL: galleryURL },
    },
    {
      name: "app",
      testMatch:
        /(thin-slice.*|signed-out-root|public-pages|accuracy|column-mapping|health-report|links|preflight|record-detail|export)\.spec\.ts/,
      use: { baseURL: appURL, acceptDownloads: true },
    },
    {
      // M3-10: WCAG 2.2 AA over every route x state x width x theme (one serial walk, one fixture).
      name: "a11y",
      testMatch: /a11y\.spec\.ts/,
      use: { baseURL: appURL },
    },
    {
      // The review grid clears 500 records by keyboard (AC 1) and so spends the e2e owner's whole
      // per-user API budget (300 a minute, M1-08) and waits out its 429s, as a client should. Every
      // spec signs in as that one owner, so it runs after the other app specs, never beside them:
      // its 429s would otherwise reach their requests (a missing CSRF token, a 403).
      name: "app-load",
      testMatch: /review-grid\.spec\.ts/,
      dependencies: ["app"],
      use: { baseURL: appURL, acceptDownloads: true },
    },
  ],
  globalSetup: "./e2e/global-setup.ts",
  webServer: [
    {
      command: `npx vite --host 127.0.0.1 --port ${galleryPort} --strictPort`,
      url: `${galleryURL}/dev/gallery.html`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    ...(remote
      ? []
      : [
          {
            // Builds every workspace first (the server serves apps/web/dist), then starts it.
            command:
              "cd ../.. && NODE_ENV=production npm run build --silent && node apps/server/dist/main.js",
            url: `${appURL}/readyz`,
            reuseExistingServer: false,
            timeout: 300_000,
            env: {
              MODE: "all",
              NODE_ENV: "test",
              PORT: String(appPort),
              DATABASE_URL: localDb,
              SESSION_SECRET: localKey(),
              CSRF_SECRET: localKey(),
              APP_BASE_URL: appURL,
              LOG_LEVEL: "warn",
              // The commit being tested, so the footer shows a real version line.
              COMMIT: localCommit(),
            },
          },
        ]),
  ],
});
