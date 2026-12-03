// Thin-slice screens in every state the specs define (M1-07 AC 7), local stack only: empty (no
// batches), loading (job running / request in flight), error (a CSV without address columns fails
// with a readable reason), success, at 375 / 768 / 1440 in light and dark. axe reports zero serious
// or critical violations, nothing scrolls sideways, and the main paths work from the keyboard.
// Screenshots and axe JSON go to .review/M1-07/ (gitignored) for the independent ui-reviewer.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { FIXTURE, resetLimits, signIn, unknownEmail } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "states and design review run against the local stack only");
test.beforeEach(resetLimits);

const OUT = join(import.meta.dirname, "..", "..", "..", ".review", "M1-07");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const NO_ADDRESS = Buffer.from("name,city,country\nFictional Example Ltd,Sampleton,DE\n");

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}

async function newWorkspace(page: Page, name: string): Promise<string> {
  const res = await page.request.post("/api/v1/workspaces", {
    data: { name },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function uploadVia(page: Page, ws: string, name: string, buffer: Buffer): Promise<string> {
  const res = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: { file: { name, mimeType: "text/csv", buffer } },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(res.status());
  return ((await res.json()) as { batch: { id: string } }).batch.id;
}

async function settled(page: Page, ws: string, batch: string): Promise<void> {
  await expect
    .poll(
      async () =>
        (
          (await (
            await page.request.get(`/api/v1/workspaces/${ws}/batches/${batch}/status`)
          ).json()) as {
            batch: { status: string };
          }
        ).batch.status,
      { timeout: 60_000 },
    )
    .toMatch(/ready_for_review|failed/);
}

async function check(
  page: Page,
  name: string,
  fullPage = true,
  mask: Locator[] = [],
): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage, mask });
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

interface Fixture {
  empty: string; // a workspace with no batches
  full: string; // a workspace with a ready batch and a failed one
  ready: string;
  failed: string;
}
let fx: Fixture | undefined;

async function fixture(page: Page): Promise<Fixture> {
  await signIn(page);
  if (fx) return fx;
  const tag = Date.now().toString(36);
  const empty = await newWorkspace(page, `Review empty ${tag}`);
  const full = await newWorkspace(page, `Review sample ${tag}`);
  const ready = await uploadVia(page, full, "m1-slice-50.csv", readFileSync(FIXTURE));
  const failed = await uploadVia(page, full, "no-address.csv", NO_ADDRESS);
  await settled(page, full, ready);
  await settled(page, full, failed);
  fx = { empty, full, ready, failed };
  return fx;
}

test.describe.configure({ mode: "serial" });

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    test(`thin-slice screens @ ${width} ${theme}: states, axe, reflow`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const f = await fixture(page);
      const at = (s: string) => `${s}-${width}-${theme}`;

      // Signed out: sign-in (empty, then the 401 error), invite (incomplete, expired).
      const ctx = await page
        .context()
        .browser()
        ?.newContext({
          viewport: { width, height: 900 },
          colorScheme: theme,
          reducedMotion: "reduce",
          baseURL: test.info().project.use.baseURL ?? "",
        });
      const anon = (await ctx?.newPage()) ?? page;
      await anon.goto("/sign-in");
      await expect(anon.getByRole("heading", { level: 1 })).toBeFocused();
      await check(anon, at("sign-in-empty"));
      await anon.getByLabel("Email").fill(unknownEmail(at("states")));
      await anon.getByLabel("Password", { exact: true }).fill("not the password at all");
      await anon.getByRole("button", { name: "Sign in" }).click();
      await expect(
        anon.getByRole("alert").filter({ hasText: "do not match an account" }),
      ).toBeFocused();
      await check(anon, at("sign-in-error"));
      await anon.goto("/invite");
      await expect(anon.getByText(/This invite link is incomplete/)).toBeVisible();
      await check(anon, at("invite-incomplete"));
      await anon.goto(`/invite#token=${"A".repeat(43)}`);
      await expect(anon).toHaveURL(/\/invite$/); // the fragment is removed at once
      await check(anon, at("invite-empty"));
      await anon.getByLabel("Password", { exact: true }).fill("synthetic invitee passphrase");
      await anon.getByRole("button", { name: "Accept invite" }).click();
      await expect(anon.getByText(/already used or has expired/)).toBeVisible();
      await check(anon, at("invite-expired"));
      await ctx?.close();

      // Workspace home: empty, loading (batches request held), success with the invite panel.
      await page.goto(`/w/${f.empty}`);
      await expect(page.getByRole("heading", { name: "No batches yet" })).toBeVisible();
      await check(page, at("home-empty"));
      let release: () => void = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      await page.route(`**/api/v1/workspaces/${f.full}/batches`, async (route) => {
        if (route.request().method() === "GET") await held;
        await route.continue();
      });
      await page.goto(`/w/${f.full}`);
      await expect(page.getByText("Loading batches")).toBeVisible();
      await check(page, at("home-loading"), false);
      const listed = page.waitForResponse((r) => r.url().endsWith(`/${f.full}/batches`));
      release();
      await listed;
      await page.unroute(`**/api/v1/workspaces/${f.full}/batches`);
      await expect(
        page.getByRole("link", { name: "Open the health report" }).first(),
      ).toBeVisible();
      await check(page, at("home-batches"));

      // Upload: the duplicate note (same file again), then the invite link panel.
      await page.getByTestId("upload-file").setInputFiles(FIXTURE);
      await page.getByRole("button", { name: "Upload and check" }).click();
      await expect(page.getByRole("link", { name: "Open that batch" })).toBeVisible();
      await check(page, at("home-duplicate"));
      await page
        .getByLabel("Email", { exact: true })
        .fill(`invitee-${width}-${theme}@example.test`);
      await page.getByRole("button", { name: "Create invite link" }).click();
      await expect(page.getByRole("heading", { level: 3, name: /Invite link for/ })).toBeFocused();
      // The one-time link is on screen only; mask it in the review screenshot (axe still runs).
      await check(page, at("home-invite-link"), true, [page.getByLabel("Invite link")]);
      await page.getByRole("button", { name: "Done" }).click();

      // A running batch (batch-status.md: `structuring`, determinate, Jobs line; app-shell.md: a
      // `running` row with "View progress"). The worker finishes the 50-row fixture in well under
      // a second, so the test rewrites the real responses' state to `structuring` (test-only).
      await page.route(`**/api/v1/workspaces/${f.full}/batches`, async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const res = await route.fetch();
        const body = (await res.json()) as { batches: { id: string; status: string }[] };
        for (const b of body.batches) if (b.id === f.ready) b.status = "structuring";
        await route.fulfill({ response: res, json: body });
      });
      await page.goto(`/w/${f.full}`);
      await expect(page.getByRole("link", { name: "View progress" }).first()).toBeVisible();
      await check(page, at("home-running"));
      await page.unroute(`**/api/v1/workspaces/${f.full}/batches`);
      await page.route(`**/batches/${f.ready}/status`, async (route) => {
        const res = await route.fetch();
        const body = (await res.json()) as {
          batch: { status: string };
          progress: { records: Record<string, number>; jobs: Record<string, number> };
        };
        body.batch.status = "structuring";
        body.progress.records = { ...body.progress.records, pending: 20, needs_review: 30 };
        body.progress.jobs = { queued: 0, active: 1, failed: 0, dead: 0 };
        await route.fulfill({ response: res, json: body });
      });
      await page.goto(`/w/${f.full}/batches/${f.ready}`);
      await expect(page.getByText(/Jobs: 0 waiting, 1 running/)).toBeVisible();
      await check(page, at("status-running"));
      await page.unroute(`**/batches/${f.ready}/status`);

      // Batch status: failed (no address columns) with its readable reason; ready.
      await page.goto(`/w/${f.full}/batches/${f.failed}`);
      await expect(page.getByText(/The file has no address columns/).first()).toBeVisible();
      await check(page, at("status-failed"));
      await page.goto(`/w/${f.full}/batches/${f.ready}`);
      await expect(page.getByRole("link", { name: "Open the health report" })).toBeVisible();
      await check(page, at("status-ready"));

      // Status loading: the first status request held.
      let releaseStatus: () => void = () => {};
      const heldStatus = new Promise<void>((r) => {
        releaseStatus = r;
      });
      await page.route("**/status", async (route) => {
        await heldStatus;
        await route.continue();
      });
      await page.goto(`/w/${f.full}/batches/${f.ready}`);
      await expect(page.getByText("Loading batch status")).toBeVisible();
      await check(page, at("status-loading"), false);
      const statusAnswered = page.waitForResponse((r) => r.url().endsWith("/status"));
      releaseStatus();
      await statusAnswered;
      await page.unroute("**/status");

      // Health report and export.
      await page.goto(`/w/${f.full}/batches/${f.ready}/report`);
      await expect(page.getByTestId("health-total")).toHaveText("50 records");
      await check(page, at("report"));
      await page.getByRole("button", { name: "Create export files" }).click();
      await expect(page.getByRole("heading", { level: 3, name: "Original file" })).toBeFocused();
      await check(page, at("report-exported"));
      await page.goto(`/w/${f.full}/batches/${f.failed}/report`);
      await expect(page.getByText("This batch stopped before its report was made.")).toBeVisible();
      await check(page, at("report-failed"));

      // Create a workspace (form), and a workspace id that is not the user's.
      await page.goto("/workspaces/new");
      await expect(
        page.getByRole("heading", { level: 1, name: "Create a workspace" }),
      ).toBeVisible();
      await check(page, at("workspace-new"));
      await page.goto("/w/00000000-0000-4000-8000-000000000000");
      await expect(page.getByText(/does not exist, or you are not a member/)).toBeVisible();
      await check(page, at("workspace-missing"));
    });
  }
}

test("keyboard: sign in, reach the upload controls and open the file chooser without a mouse", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Email")).toBeFocused();
  await page.keyboard.type(process.env.E2E_USER_EMAIL ?? "");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password", { exact: true })).toBeFocused();
  await page.keyboard.type(process.env.E2E_USER_PASSWORD ?? "");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/w\//);
  await expect(page.getByRole("heading", { level: 1, name: "Batches" })).toBeFocused();
  // "Upload a file" moves focus to the checked target form radio.
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    if (
      await page
        .getByRole("button", { name: "Upload a file" })
        .first()
        .evaluate((el) => el === document.activeElement)
    )
      break;
  }
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radio", { name: /Hybrid/ })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Choose a file" })).toBeFocused();
  const chooserOpened = page.waitForEvent("filechooser", { timeout: 10_000 });
  // Space (the spec allows Enter or Space). Enter opened the chooser in 2 of 3 runs under
  // Playwright Chrome (BL-01, M3-10); Space in 5 of 5.
  await page.keyboard.press("Space");
  const chooser = await chooserOpened;
  await chooser.setFiles(FIXTURE);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Upload and check" })).toBeFocused();
});
