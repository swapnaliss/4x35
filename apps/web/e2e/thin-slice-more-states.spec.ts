// The remaining spec states of the thin-slice screens (M1-07 AC 7, ui-reviewer round 2), local stack
// only, at 375 / 768 / 1440 in light and dark: loading states (a request held), error states (a
// problem answered by the test, or a real one), partials. Requests are held or answered by the test
// only to reach a state the real stack passes through too quickly; the product path is unchanged.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPool } from "@4x35/db";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Route, test } from "@playwright/test";
import { FIXTURE, resetLimits, signIn, unknownEmail } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "states and design review run against the local stack only");
test.beforeEach(resetLimits);
test.describe.configure({ mode: "serial" });

const OUT = join(import.meta.dirname, "..", "..", "..", ".review", "M1-07");
mkdirSync(OUT, { recursive: true });
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const PROBLEM = { type: "about:blank", title: "Internal Server Error", status: 500 };

async function check(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  writeFileSync(join(OUT, `${name}.axe.json`), JSON.stringify(results, null, 2));
  const blocking = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(blocking, blocking.join("\n")).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
}

/** Marks a local workspace as a judge sandbox (test-only, local Postgres). */
async function setSandbox(workspaceId: string, on: boolean): Promise<void> {
  const offset = Number(process.env.PORT_OFFSET ?? 0);
  const pool = createPool({
    connectionString:
      process.env.E2E_DATABASE_URL ??
      `postgres://postgres:postgres@127.0.0.1:${5432 + offset}/postgres`,
  });
  try {
    await pool.query("update workspaces set is_sandbox = $2 where id = $1", [workspaceId, on]);
  } finally {
    await pool.end();
  }
}

/** Holds matching requests until the returned function is called. */
async function hold(page: Page, url: string, method?: string): Promise<() => Promise<void>> {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const handler = async (route: Route) => {
    if (method && route.request().method() !== method) return route.fallback();
    await gate;
    await route.fallback().catch(() => undefined);
  };
  await page.route(url, handler);
  return async () => {
    release();
    await page.waitForTimeout(50);
    await page.unroute(url, handler);
  };
}

async function answer(page: Page, url: string, status: number, json: unknown, method?: string) {
  await page.route(url, (route) =>
    method && route.request().method() !== method
      ? route.fallback()
      : route.fulfill({
          status,
          contentType: status >= 400 ? "application/problem+json" : "application/json",
          body: JSON.stringify(json),
        }),
  );
}

async function api(page: Page, method: "GET" | "POST", path: string, data?: unknown) {
  const me = (await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string };
  const res =
    method === "GET"
      ? await page.request.get(path)
      : await page.request.post(path, {
          ...(data instanceof Buffer
            ? { multipart: { file: { name: "f.csv", mimeType: "text/csv", buffer: data } } }
            : { data }),
          headers: { "x-csrf-token": me.csrfToken },
        });
  return res.json() as Promise<Record<string, unknown>>;
}

let fx: { ws: string; ready: string; empty: string } | undefined;
async function fixture(page: Page) {
  await signIn(page);
  if (fx) return fx;
  const ws = (
    (await api(page, "POST", "/api/v1/workspaces", { name: "Review states" })) as {
      id: string;
    }
  ).id;
  const up = (await api(
    page,
    "POST",
    `/api/v1/workspaces/${ws}/batches`,
    readFileSync(FIXTURE),
  )) as {
    batch: { id: string };
  };
  const headerOnly = (await api(
    page,
    "POST",
    `/api/v1/workspaces/${ws}/batches`,
    Buffer.from("name,address1,country\n"),
  )) as { batch: { id: string } };
  await expect
    .poll(
      async () => {
        const s = (await api(
          page,
          "GET",
          `/api/v1/workspaces/${ws}/batches/${up.batch.id}/status`,
        )) as {
          batch: { status: string };
        };
        return s.batch.status;
      },
      { timeout: 60_000 },
    ) // the worker may be busy with another spec file
    .toBe("ready_for_review");
  fx = { ws, ready: up.batch.id, empty: headerOnly.batch.id };
  return fx;
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [375, 768, 1440] as const) {
    test(`more thin-slice states @ ${width} ${theme}`, async ({ page, browser }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const f = await fixture(page);
      const at = (s: string) => `${s}-${width}-${theme}`;
      const base = `/w/${f.ws}/batches/${f.ready}`;

      // ---- signed out ----------------------------------------------------------------------
      const ctx = await browser.newContext({
        viewport: { width, height: 900 },
        colorScheme: theme,
        reducedMotion: "reduce",
        baseURL: test.info().project.use.baseURL ?? "",
      });
      const anon = await ctx.newPage();
      await anon.goto("/sign-in");
      await anon.getByRole("button", { name: "Sign in" }).click();
      await expect(anon.getByText("Check these fields:")).toBeVisible();
      await check(anon, at("sign-in-required"));
      await anon.goto("/sign-in?notice=ended");
      await expect(anon.getByText("Your session ended. Sign in again.")).toBeVisible();
      await check(anon, at("sign-in-session-ended"));
      await anon.goto("/sign-in?notice=accepted");
      await expect(anon.getByText(/Invite accepted/)).toBeVisible();
      await check(anon, at("sign-in-invite-accepted"));
      let release = await hold(anon, "**/api/v1/auth/login");
      await anon.getByLabel("Email").fill(unknownEmail(at("more-states")));
      await anon.getByLabel("Password", { exact: true }).fill("not the password at all");
      await anon.getByRole("button", { name: "Sign in" }).click();
      await expect(anon.getByRole("button", { name: "Signing in" })).toBeVisible();
      await check(anon, at("sign-in-loading"));
      await release();
      const token = `#token=${"B".repeat(43)}`;
      for (const [state, status] of [
        ["invite-weak-password", 422],
        ["invite-wrong-password", 401],
      ] as const) {
        await answer(anon, "**/api/v1/invites/accept", status, { ...PROBLEM, status });
        await anon.goto("/sign-in"); // a full load of /invite next, so the fragment is read anew
        await anon.goto(`/invite${token}`);
        await anon.getByLabel("Password", { exact: true }).fill("synthetic invitee passphrase");
        await anon.getByRole("button", { name: "Accept invite" }).click();
        await expect(anon.getByLabel("Password", { exact: true })).toHaveAttribute(
          "aria-invalid",
          "true",
        );
        await check(anon, at(state));
        await anon.unroute("**/api/v1/invites/accept");
      }
      release = await hold(anon, "**/api/v1/invites/accept");
      await anon.goto("/sign-in");
      await anon.goto(`/invite${token}`);
      await anon.getByLabel("Password", { exact: true }).fill("synthetic invitee passphrase");
      await anon.getByRole("button", { name: "Accept invite" }).click();
      await expect(anon.getByRole("button", { name: "Accepting invite" })).toBeVisible();
      await check(anon, at("invite-loading"));
      await release();
      await ctx.close();

      // ---- shell -----------------------------------------------------------------------------
      release = await hold(page, "**/api/v1/me");
      await page.goto(`/w/${f.ws}`);
      await expect(page.getByRole("heading", { name: "Loading your workspace" })).toBeAttached();
      await check(page, at("shell-session-loading"));
      await release();
      await answer(page, `**/api/v1/workspaces/${f.ws}/batches`, 500, PROBLEM, "GET");
      await page.goto(`/w/${f.ws}`);
      await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible();
      await check(page, at("home-batches-error"));
      await page.unroute(`**/api/v1/workspaces/${f.ws}/batches`);
      await page.goto(`/w/${f.ws}`);
      await page.getByRole("button", { name: /Account menu for/ }).click();
      await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
      await check(page, at("shell-account-open"));
      await page.keyboard.press("Escape");
      await expect(page.getByRole("button", { name: /Account menu for/ })).toBeFocused();
      await check(page, at("shell-focus-visible"));

      // Sandbox banner: the review workspace marked `is_sandbox` in the local database (test-only).
      await setSandbox(f.ws, true);
      await page.goto(`/w/${f.ws}`);
      await expect(page.getByRole("note").filter({ hasText: "Sandbox:" })).toBeVisible();
      await check(page, at("shell-sandbox-banner"));
      await setSandbox(f.ws, false);
      // `/me` fails with something other than 401: a full-page ErrorState with "Try again".
      await answer(page, "**/api/v1/me", 503, { ...PROBLEM, status: 503 });
      await page.goto(`/w/${f.ws}`);
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      await check(page, at("shell-me-error"));
      await page.unroute("**/api/v1/me");
      // The catch-all route.
      await page.goto("/no-such-page");
      await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
      await check(page, at("not-found"));
      // `/` for a signed-in user with no membership: the create page naming the email.
      await page.route("**/api/v1/me", async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as { memberships: unknown[] };
        body.memberships = [];
        await route.fulfill({ response: res, json: body });
      });
      await page.goto("/");
      await expect(page.getByText(/are not a member of any workspace yet/)).toBeVisible();
      await check(page, at("workspace-new-no-membership"));
      await page.unroute("**/api/v1/me");
      await page.goto(`/w/${f.ws}`);

      // ---- upload --------------------------------------------------------------------------
      await page.getByRole("button", { name: "Upload and check" }).click();
      await expect(page.getByText("Choose a file first.")).toBeVisible();
      await check(page, at("upload-no-file"));
      // M2-05: CSV, XLSX, pain.001 (.xml) and MT101 (.txt) are taken; anything else is refused.
      await page.getByTestId("upload-file").setInputFiles({
        name: "list.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("x"),
      });
      await expect(page.getByText(/This file type is not supported/)).toBeVisible();
      await check(page, at("upload-not-csv"));
      await page.getByTestId("upload-file").setInputFiles({
        name: "big.csv",
        mimeType: "text/csv",
        buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 0x61),
      });
      await expect(page.getByText(/The limit is/)).toBeVisible();
      await check(page, at("upload-too-large"));
      release = await hold(page, `**/api/v1/workspaces/${f.ws}/batches`, "POST");
      await page.getByTestId("upload-file").setInputFiles(FIXTURE);
      await page.getByRole("button", { name: "Upload and check" }).click();
      await expect(page.getByRole("button", { name: "Uploading" })).toBeVisible();
      await check(page, at("upload-loading"));
      await release();
      await expect(page.getByRole("link", { name: "Open that batch" })).toBeVisible();

      // ---- invite form -----------------------------------------------------------------------
      await page.getByLabel("Email", { exact: true }).fill("not-an-email");
      await page.getByRole("button", { name: "Create invite link" }).click();
      await expect(page.getByText(/Enter an email address like/)).toBeVisible();
      await check(page, at("invite-form-invalid"));
      await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL ?? "");
      await page.getByRole("button", { name: "Create invite link" }).click();
      await expect(page.getByText(/is already a member of this workspace/)).toBeVisible();
      await check(page, at("invite-form-already-member"));
      release = await hold(page, `**/api/v1/workspaces/${f.ws}/invites`);
      await page.getByLabel("Email", { exact: true }).fill("someone-new@example.test");
      await page.getByRole("button", { name: "Create invite link" }).click();
      await expect(page.getByRole("button", { name: "Creating invite link" })).toBeVisible();
      await check(page, at("invite-form-loading"));
      await release();
      await page.getByRole("button", { name: "Done" }).click();

      // ---- create a workspace -------------------------------------------------------------
      await page.goto("/workspaces/new");
      await page.getByRole("button", { name: "Create workspace" }).click();
      await expect(page.getByText("Enter a name for the workspace.")).toBeVisible();
      await check(page, at("workspace-new-required"));
      release = await hold(page, "**/api/v1/workspaces", "POST");
      await page.getByLabel("Workspace name").fill(`Review ${width} ${theme}`);
      await page.getByRole("button", { name: "Create workspace" }).click();
      await expect(page.getByRole("button", { name: "Creating workspace" })).toBeVisible();
      await check(page, at("workspace-new-loading"));
      await release();
      await expect(page.getByText("Workspace created. You are its owner.").first()).toBeVisible();
      await check(page, at("workspace-new-success"));

      // ---- batch status partials --------------------------------------------------------
      await page.goto(`/w/${f.ws}/batches/00000000-0000-4000-8000-000000000000`);
      await expect(page.getByText("This batch does not exist in this workspace.")).toBeVisible();
      await check(page, at("status-not-found"));
      const rewrite = (jobs: Record<string, number>) => async (route: Route) => {
        const res = await route.fetch();
        const body = (await res.json()) as {
          batch: { status: string };
          progress: { records: Record<string, number>; jobs: Record<string, number> };
        };
        body.batch.status = "structuring";
        body.progress.records = { ...body.progress.records, pending: 20, needs_review: 30 };
        body.progress.jobs = { queued: 0, active: 0, failed: 0, dead: 0, ...jobs };
        await route.fulfill({ response: res, json: body });
      };
      await page.route(`**/batches/${f.ready}/status`, rewrite({ failed: 2, dead: 1 }));
      await page.goto(base);
      await expect(page.getByText(/failed once and will be retried/)).toBeVisible();
      await expect(page.getByText(/stopped after their last retry/)).toBeVisible();
      await check(page, at("status-jobs-retrying-stopped"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // ---- health report ---------------------------------------------------------------------
      release = await hold(page, `**/api/v1/workspaces/*/batches/${f.ready}/health`);
      await page.goto(`${base}/report`);
      await expect(page.getByText("Loading the health report")).toBeVisible();
      await check(page, at("report-loading"));
      await release();
      await page.goto(`/w/${f.ws}/batches/${f.empty}/report`);
      await expect(page.getByRole("heading", { name: "No addresses to check" })).toBeVisible();
      await check(page, at("report-empty"));
      // M2-16: a working batch shows its progress on the health report itself.
      await page.route(`**/batches/${f.ready}/health`, async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as { batch: { status: string } };
        body.batch.status = "structuring";
        await route.fulfill({ response: res, json: body });
      });
      await page.goto(`${base}/report`);
      await expect(page.getByTestId("health-progress")).toBeVisible();
      await check(page, at("report-not-ready"));
      await page.unrouteAll({ behavior: "ignoreErrors" });

      // ---- export -------------------------------------------------------------------------
      await page.goto(`${base}/report`);
      release = await hold(page, `**/batches/${f.ready}/exports`, "POST");
      await page.getByRole("button", { name: "Create export files" }).click();
      await expect(page.getByRole("button", { name: "Creating export files" })).toBeVisible();
      await check(page, at("export-loading"));
      await release();
      await expect(page.getByRole("heading", { level: 3, name: "Original file" })).toBeVisible();
      await page.goto(`${base}/report`);
      await answer(page, `**/batches/${f.ready}/exports`, 500, PROBLEM, "POST");
      await page.getByRole("button", { name: "Create export files" }).click();
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      await check(page, at("export-create-error"));
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await page.goto(`${base}/report`);
      await page.getByRole("button", { name: "Create export files" }).click();
      await expect(page.getByRole("heading", { level: 3, name: "Original file" })).toBeVisible();
      await answer(page, `**/batches/${f.ready}/exports/*`, 404, { ...PROBLEM, status: 404 });
      await page.getByRole("button", { name: "Download findings CSV" }).click();
      await expect(page.getByText(/This export file is no longer available/)).toBeVisible();
      await check(page, at("export-download-gone"));
      await page.unrouteAll({ behavior: "ignoreErrors" });
      // A fresh page with a fake clock, last, so the clock affects nothing else.
      const clockPage = await page.context().newPage();
      await clockPage.setViewportSize({ width, height: 900 });
      await clockPage.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      // Stalled: the same counts for more than 30 s (the clock is fast-forwarded).
      await clockPage.clock.install();
      await clockPage.route(`**/batches/${f.ready}/status`, rewrite({ active: 1 }));
      await clockPage.goto(base);
      await expect(clockPage.getByText(/Jobs: 0 waiting, 1 running/)).toBeVisible();
      await clockPage.clock.fastForward(32_000);
      await expect(clockPage.getByText(/No update for/)).toBeVisible();
      await check(clockPage, at("status-stalled"));
      // Poll failing after data: the last values stay, with the offline line.
      let calls = 0;
      await clockPage.unrouteAll({ behavior: "ignoreErrors" });
      await clockPage.route(`**/batches/${f.ready}/status`, async (route) => {
        calls += 1;
        if (calls === 1) return rewrite({ active: 1 })(route);
        return route.fulfill({ status: 503, json: { ...PROBLEM, status: 503 } });
      });
      await clockPage.goto(base);
      await expect(clockPage.getByText(/Jobs: 0 waiting, 1 running/)).toBeVisible();
      await clockPage.clock.fastForward(3_000);
      await expect(clockPage.getByText(/Could not reach the server/)).toBeVisible();
      await check(clockPage, at("status-poll-failed"));
      await clockPage.unrouteAll({ behavior: "ignoreErrors" });
      await clockPage.close();
    });
  }
}
