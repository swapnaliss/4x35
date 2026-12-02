// Review queue end to end on the local stack (M2-18 AC 1–8; docs/design/screens/review-queue.md).
// Each run seeds fresh synthetic batches: the 500-row demo list `data/demo/contractors.csv` with
// the first record's name made unique for the run (so the health report spec's batch is untouched),
// mapped to cbpr-plus-generic@1.1.0, hybrid, structured by the real pipeline.
//   - AC 5: `?country=JP&status=needs_review` restores the same rows after a reload (vs the API).
//   - AC 2: scrolling all 500 rows keeps a window of rows in the DOM; INP of `a` from Event Timing.
//   - AC 3: a second session approves first; `a` shows the conflict, rolls back, and reloads.
//   - AC 4: bulk approve with 3 stale versions: 3 conflicts, the rest approved; counts = the API's.
//   - AC 7: `a` typed in a text field approves nothing.
//   - AC 6, 8: loading, empty, not ready, no match, error and all-decided states (stubbed with
//     `page.route` in this test only), plus the ready grid, expanded row, help and bulk dialogs,
//     at 375 / 768 / 1440 in light and dark, each with axe (WCAG 2.2 A/AA, zero violations),
//     no sideways scroll, and a visible focus ring on the active row. Captures go to .review/M2-18/.
//   - AC 1: a second batch is cleared by keyboard only (Shift+A, Shift+Enter, then a/u per row);
//     every record ends decided; the elapsed time is printed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createDb, createPool, systemRepository, withTx } from "@4x35/db";
import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, expect, type Page, request, test } from "@playwright/test";
import { e2eWorkspace, signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "the review queue e2e seeds batches on the local stack only");
test.describe.configure({ mode: "serial" });

/**
 * Local only, as the global setup does per run: each test starts with empty rate-limit buckets, so
 * one test's requests (the per-user API limit is 300/min) do not slow the next. Within a test the
 * limit applies as in production; the queue retries a 429 after its Retry-After.
 */
async function resetLimits(): Promise<void> {
  const offset = Number(process.env.PORT_OFFSET ?? 0);
  const pool = createPool({
    connectionString:
      process.env.E2E_DATABASE_URL ??
      `postgres://postgres:postgres@127.0.0.1:${5432 + offset}/postgres`,
  });
  try {
    await withTx(createDb(pool), (tx) =>
      systemRepository(tx).rateLimits.prune(new Date(Date.now() + 24 * 60 * 60 * 1000)),
    );
  } finally {
    await pool.end();
  }
}
test.beforeEach(resetLimits);

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, ".review", "M2-18");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PACK = { id: "cbpr-plus-generic", version: "1.1.0" };
const RUN = `${Date.now().toString(36)}`;
const OPEN = ["auto_approvable", "needs_review"];
const SETTLED = ["approved", "edited", "unknown", "already_valid"];

interface Item {
  id: string;
  status: string;
  version: number;
  name: string | null;
  country: string | null;
}
interface Health {
  complete: boolean;
  batch: { status: string };
  totals: { records: number; review: Record<string, number> };
}
interface Seeded {
  ws: string;
  batch: string;
}

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}

/** Uploads the demo list (record 1's name tagged), maps it to the CBPR+ pack, waits for structuring. */
async function seed(page: Page, tag: string): Promise<Seeded> {
  await signIn(page);
  const ws = await e2eWorkspace(page);
  const lines = readFileSync(join(REPO, "data", "demo", "contractors.csv"), "utf8").split("\n");
  const cells = (lines[1] ?? "").split(";");
  cells[1] = `${cells[1]} ${tag}`;
  lines[1] = cells.join(";");
  const up = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: {
      file: {
        name: "contractors.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(lines.join("\n")),
      },
      form: "hybrid",
      mapping: "review",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(up.status());
  const batch = ((await up.json()) as { batch: { id: string } }).batch.id;
  const put = await page.request.put(`/api/v1/workspaces/${ws}/batches/${batch}/mapping`, {
    data: {
      columns: [
        "name",
        "account",
        "addressLine1",
        "addressLine2",
        "addressLine3",
        "addressLine4",
      ].map((role, i) => ({ column: i + 1, role })),
      pack: PACK,
      form: "hybrid",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect(put.status()).toBe(200);
  await expect
    .poll(async () => (await health(page, { ws, batch })).complete, {
      timeout: 240_000,
      intervals: [1000],
    })
    .toBe(true);
  return { ws, batch };
}

/** The batch health; at the per-user API limit it waits out Retry-After, as the queue does. */
async function health(page: Page, s: Seeded): Promise<Health> {
  for (let attempt = 0; ; attempt++) {
    const res = await page.request.get(`/api/v1/workspaces/${s.ws}/batches/${s.batch}/health`);
    if (res.status() === 429 && attempt < 5) {
      const wait = Math.min(60, Math.max(1, Number(res.headers()["retry-after"] ?? 2)));
      await page.waitForTimeout(wait * 1000);
      continue;
    }
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()) as Health;
  }
}

/** Every record of the batch through the API (pages of 200). */
async function allItems(api: APIRequestContext, s: Seeded, query = ""): Promise<Item[]> {
  const out: Item[] = [];
  let cursor = "";
  do {
    const res = await api.get(
      `/api/v1/workspaces/${s.ws}/batches/${s.batch}/records?limit=200${query}${cursor ? `&cursor=${cursor}` : ""}`,
    );
    expect(res.status()).toBe(200);
    const page = (await res.json()) as { items: Item[]; nextCursor: string | null };
    out.push(...page.items);
    cursor = page.nextCursor ?? "";
  } while (cursor);
  return out;
}

/** A second, independent session of the same synthetic owner (its own cookie jar and CSRF token). */
async function secondSession(baseURL: string): Promise<{ api: APIRequestContext; csrf: string }> {
  const api = await request.newContext({ baseURL });
  const res = await api.post("/api/v1/auth/login", {
    data: { email: process.env.E2E_USER_EMAIL, password: process.env.E2E_USER_PASSWORD },
  });
  expect(res.status()).toBe(200);
  return { api, csrf: ((await res.json()) as { csrfToken: string }).csrfToken };
}

async function decide(
  s2: { api: APIRequestContext; csrf: string },
  ws: string,
  id: string,
  action: string,
  version: number,
): Promise<{ record: { version: number; status: string } }> {
  const res = await s2.api.post(`/api/v1/workspaces/${ws}/records/${id}/decisions`, {
    data: { action, proposalVersion: version },
    headers: { "x-csrf-token": s2.csrf },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as { record: { version: number; status: string } };
}

const reviewUrl = (s: Seeded, q = "") => `/w/${s.ws}/batches/${s.batch}/review${q}`;
const dataRows = (page: Page) => page.locator('[data-testid^="review-row-"][role="row"]');

async function ready(page: Page): Promise<void> {
  await expect(page.getByTestId("review-grid")).toBeVisible({ timeout: 30_000 });
  await expect(dataRows(page).first()).toBeVisible();
}

async function focusedRow(page: Page): Promise<{ id: string; status: string } | null> {
  return page.evaluate(() => {
    const el = document.activeElement?.closest('[role="row"][data-testid^="review-row-"]');
    if (!el) return null;
    return {
      id: (el.getAttribute("data-testid") ?? "").replace("review-row-", ""),
      status: el.getAttribute("data-status") ?? "",
    };
  });
}

async function check(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  writeFileSync(join(OUT, `${name}.axe.json`), JSON.stringify(results, null, 2));
  const violations = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect.soft(violations, `${name}: ${violations.join("\n")}`).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect.soft(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
}

/** The focused element draws a visible indicator (outline or inset ring shadow). */
async function expectVisibleFocus(page: Page): Promise<void> {
  const style = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el) return { outline: "none", width: "0px", shadow: "none" };
    const s = getComputedStyle(el);
    return { outline: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow };
  });
  const outlined = style.outline !== "none" && style.width !== "0px";
  expect(outlined || style.shadow !== "none", JSON.stringify(style)).toBe(true);
}

let batchA: Seeded | undefined;
async function seedA(page: Page): Promise<Seeded> {
  if (!batchA) batchA = await seed(page, `${RUN}a`);
  else await signIn(page);
  return batchA;
}

test("AC 5: filters from the URL restore the same view after a reload", async ({ page }) => {
  const s = await seedA(page);
  const expected = await allItems(page.request, s, "&country=JP&status=needs_review");
  expect(expected.length).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(reviewUrl(s, "?country=JP&status=needs_review"));
  await ready(page);
  const read = async () =>
    dataRows(page).evaluateAll((els) =>
      els.map((e) => [e.getAttribute("data-testid"), e.getAttribute("data-status")]),
    );
  await expect.poll(async () => (await read()).length).toBe(Math.min(expected.length, 40));
  const before = await read();
  expect(before.every(([, st]) => st === "needs_review")).toBe(true);
  expect(before.map(([id]) => id)).toEqual(
    expected.slice(0, before.length).map((i) => `review-row-${i.id}`),
  );
  await expect(page.getByTestId("review-filter-chips")).toContainText("Country: Japan (JP)");
  await expect(page.getByTestId("review-filter-chips")).toContainText("Status: Needs review");
  await page.reload();
  await ready(page);
  await expect.poll(async () => (await read()).length).toBe(before.length);
  expect(await read()).toEqual(before);
  await expect(page).toHaveURL(/country=JP/);
  await expect(page).toHaveURL(/status=needs_review/);
});

test("AC 6, 8: states render at 375/768/1440 light and dark with zero axe violations", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const s = await seedA(page);
  page.on("pageerror", (e) => console.log(`pageerror: ${e.message}\n${e.stack ?? ""}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("Failed to load resource"))
      console.log(`console: ${m.text()}`);
  });
  for (const state of STATES) {
    for (const width of WIDTHS) {
      for (const theme of THEMES) {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        // 48 page loads exceed the per-user API limit (300/min) on their own: fresh buckets per capture.
        await resetLimits();
        await state.setup(page, s);
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.goto(reviewUrl(s, state.q ?? ""));
        await expect(page.getByTestId(state.expectId)).toBeVisible({ timeout: 30_000 });
        if (state.name === "ready") {
          // The active row: keyboard focus with a visible ring.
          await page.keyboard.press("j");
          await page.keyboard.press("k");
          await expectVisibleFocus(page);
        }
        await page.waitForTimeout(300);
        await check(page, `review-${state.name}-${width}-${theme}`);
      }
    }
  }
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Expanded row, help dialog and bulk confirm dialog.
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      await resetLimits();
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.goto(reviewUrl(s, "?status=needs_review"));
      await ready(page);
      await page.keyboard.press("j");
      await page.keyboard.press("k");
      await page.keyboard.press("Enter");
      await expect(page.locator('[data-testid$="-expanded"]').first()).toBeVisible();
      await expect(page.locator('[data-testid$="-expanded"] h3').first()).toBeVisible();
      await page.waitForTimeout(500);
      await expectVisibleFocus(page);
      await check(page, `review-expanded-${width}-${theme}`);
      await page.keyboard.press("?");
      await expect(page.getByTestId("review-help-dialog")).toBeVisible();
      await check(page, `review-help-${width}-${theme}`);
      // The help dialog scrolled to its end (the provenance legend and the footer).
      await page.getByTestId("review-help-dialog").evaluate((el) => {
        const box = el.closest('[role="dialog"]');
        if (box) box.scrollTop = box.scrollHeight;
      });
      await page.waitForTimeout(200);
      await check(page, `review-help-end-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // Nothing eligible: one needs-review row selected.
      await page.keyboard.press("j");
      await page.keyboard.press("k");
      await page.keyboard.press("x");
      await expect(page.getByTestId("review-live")).toContainText("Selected");
      await page.keyboard.press("Shift+Enter");
      await expect(page.getByTestId("review-bulk-dialog")).toBeVisible();
      await check(page, `review-bulk-none-${width}-${theme}`);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // Confirm, sending and results views. The bulk answer is stubbed here (test only: one
      // conflict, one forbidden, one not auto-approvable, the rest ok) so the seeded batch keeps its
      // auto-approvable records for AC 4; AC 4 and AC 1 run the real endpoint.
      await page.goto(reviewUrl(s));
      await ready(page);
      await page.keyboard.press("j");
      await page.keyboard.press("k");
      await page.keyboard.press("x");
      await page.keyboard.press("Shift+A");
      await expect(page.getByTestId("review-live")).toContainText("Auto-approvable records added");
      let release: () => void = () => {};
      const held = new Promise<void>((r) => {
        release = r;
      });
      await page.route("**/bulk-approve", async (route) => {
        const items = (
          route.request().postDataJSON() as { items: { id: string; proposalVersion: number }[] }
        ).items;
        await held;
        const result = (i: number) =>
          i === 0 ? "conflict" : i === 1 ? "forbidden" : i === 2 ? "not_auto_approvable" : "ok";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            batch: { id: s.batch, status: "ready_for_review" },
            results: items.map((it, i) => ({
              id: it.id,
              result: result(i),
              ...(result(i) === "forbidden"
                ? {}
                : { version: it.proposalVersion + (result(i) === "ok" ? 1 : 0) }),
            })),
          }),
        });
      });
      await page.keyboard.press("Shift+Enter");
      await expect(page.getByTestId("review-bulk-confirm")).toBeVisible();
      await check(page, `review-bulk-confirm-${width}-${theme}`);
      await page.getByTestId("review-bulk-confirm").click();
      await expect(page.locator('[role="dialog"] progress')).toBeVisible();
      await check(page, `review-bulk-sending-${width}-${theme}`);
      release();
      await expect(page.getByRole("dialog", { name: "Bulk approve results" })).toBeVisible();
      await check(page, `review-bulk-results-${width}-${theme}`);
      await page.unroute("**/bulk-approve");
      await page.getByTestId("review-bulk-close").click();
    }
  }
});

test("AC 2: a window of rows is in the DOM while scrolling 500; INP of `a` is at most 200 ms", async ({
  page,
}) => {
  const s = await seedA(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(reviewUrl(s));
  await ready(page);
  const grid = page.getByTestId("review-grid");
  let maxRendered = 0;
  for (let step = 0; step < 400; step++) {
    const { rendered, done } = await grid.evaluate((el) => {
      el.scrollTop += el.clientHeight;
      return {
        rendered: el.querySelectorAll('[role="row"][data-testid^="review-row-"]').length,
        done:
          el.getAttribute("aria-rowcount") !== "-1" &&
          el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
      };
    });
    maxRendered = Math.max(maxRendered, rendered);
    await page.waitForTimeout(60);
    if (done) break;
  }
  await expect(grid).toHaveAttribute("aria-rowcount", "501");
  const rendered = await dataRows(page).count();
  console.log(
    `AC 2: 500 rows loaded; at most ${maxRendered} row elements rendered while scrolling`,
  );
  expect(maxRendered).toBeLessThanOrEqual(60);
  expect(rendered).toBeLessThanOrEqual(60);

  // INP for `a`: the Event Timing entries of the keydown (Chrome reports entries over 16 ms).
  await page.goto(reviewUrl(s, "?status=needs_review"));
  await ready(page);
  await page.evaluate(() => {
    const w = window as unknown as { __events: { name: string; duration: number }[] };
    w.__events = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.__events.push({ name: e.name, duration: e.duration });
    }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
  });
  await page.context().tracing.start({ screenshots: false, snapshots: false });
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  const row = await focusedRow(page);
  expect(row?.status).toBe("needs_review");
  // Wait for the focused row's record read (the second-`a` rule needs it).
  await expect(
    page.getByTestId(`review-row-${row?.id}`).locator("[data-provenance], .text-st-empty").first(),
  ).toBeVisible();
  await page.keyboard.press("a");
  await page.waitForTimeout(600);
  await page
    .context()
    .tracing.stop({ path: join(process.env.TMPDIR ?? OUT, "m2-18-inp-trace.zip") });
  const events = await page.evaluate(
    () => (window as unknown as { __events: { name: string; duration: number }[] }).__events,
  );
  const keyEvents = events.filter((e) => e.name.startsWith("key"));
  const inp = keyEvents.reduce((m, e) => Math.max(m, e.duration), 0);
  console.log(
    `AC 2: INP for a = ${inp > 0 ? `${inp} ms` : "under 16 ms (no Event Timing entry over the 16 ms threshold)"}`,
  );
  expect(inp).toBeLessThanOrEqual(200);
});

test("AC 3: a forced 409 shows the conflict, rolls back the optimistic row and reloads", async ({
  page,
  baseURL,
}) => {
  const s = await seedA(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(reviewUrl(s, "?status=needs_review"));
  await ready(page);
  // The first row with no value that needs a second `a`.
  const items = await allItems(page.request, s, "&status=needs_review");
  let target: Item | undefined;
  for (const it of items.slice(0, 20)) {
    const d = (await (
      await page.request.get(`/api/v1/workspaces/${s.ws}/records/${it.id}`)
    ).json()) as {
      proposal: { fields: { provenance: { kind: string } }[] } | null;
    };
    if (
      !d.proposal?.fields.some((f) =>
        ["dataset", "inferred", "external"].includes(f.provenance.kind),
      )
    ) {
      target = it;
      break;
    }
  }
  expect(target).toBeDefined();
  const t = target as Item;
  const row = page.getByTestId(`review-row-${t.id}`);
  await row.locator('[role="gridcell"]').nth(3).click();
  await expect(row).toBeFocused();
  // A second session approves first.
  const s2 = await secondSession(baseURL ?? "");
  await decide(s2, s.ws, t.id, "approve", t.version);
  await page.keyboard.press("a");
  await expect(page.getByTestId(`review-conflict-${t.id}`)).toBeVisible();
  await expect(page.getByTestId(`review-conflict-${t.id}`)).toContainText(
    "This record changed since you loaded it. It is now Approved, version 1.",
  );
  await expect(row).toHaveAttribute("data-status", "needs_review");
  await expect(page.getByTestId("review-live")).toContainText("changed since you loaded it");
  await page.getByTestId(`review-load-latest-${t.id}`).click();
  await expect(row).toHaveAttribute("data-status", "approved");
  await expect(page.getByTestId(`review-conflict-${t.id}`)).toHaveCount(0);
  await s2.api.dispose();
});

test("AC 4: bulk approve with 3 stale items shows 3 conflicts and approves the rest", async ({
  page,
  baseURL,
}) => {
  const s = await seedA(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(reviewUrl(s));
  await ready(page);
  const auto = await allItems(page.request, s, "&status=auto_approvable");
  expect(auto.length).toBeGreaterThan(3);
  await page.keyboard.press("Shift+A");
  await expect(page.getByTestId("review-selected-count")).toHaveText(`Selected: ${auto.length}`);
  // Three of them change after selection (a second session approves then reopens: version + 2).
  const s2 = await secondSession(baseURL ?? "");
  const stale = auto.slice(0, 3);
  for (const it of stale) {
    const a = await decide(s2, s.ws, it.id, "approve", it.version);
    await decide(s2, s.ws, it.id, "reopen", a.record.version);
  }
  await page.keyboard.press("Shift+Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(`Approve ${auto.length} records?`);
  await expect(dialog).toContainText("Checked against cbpr-plus-generic@1.1.0");
  await page.getByTestId("review-bulk-confirm").click();
  await expect(page.getByRole("dialog", { name: "Bulk approve results" })).toBeVisible();
  await expect(page.getByTestId("review-bulk-result-ok")).toHaveText(String(auto.length - 3));
  await expect(page.getByTestId("review-bulk-result-conflict")).toHaveText("3");
  // The API agrees: the rest approved, the stale three still open.
  const after = new Map((await allItems(page.request, s)).map((i) => [i.id, i]));
  const approved = auto.filter((i) => after.get(i.id)?.status === "approved").length;
  expect(approved).toBe(auto.length - 3);
  for (const it of stale) expect(after.get(it.id)?.status).toBe("needs_review");
  for (const it of stale) await expect(dialog).toContainText(it.name ?? "");
  await page.getByTestId("review-bulk-refresh").click();
  await expect(page.getByTestId("review-bulk-refresh")).toHaveText(
    "Refreshed. Decide on the current versions.",
  );
  await page.getByTestId("review-bulk-close").click();
  await expect(page.getByTestId("review-live")).toContainText("Bulk approve finished. Approved:");
  await s2.api.dispose();
});

test("AC 7: typing a inside a text field approves nothing", async ({ page }) => {
  const s = await seedA(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(reviewUrl(s, "?status=needs_review"));
  await ready(page);
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  const row = await focusedRow(page);
  expect(row?.status).toBe("needs_review");
  // The queue has no text field of its own (search is Later); a field inside the screen's
  // keyboard scope stands in for any text input, and a typed `a` must not act on the row.
  await page.evaluate(() => {
    const input = document.createElement("input");
    input.type = "text";
    input.setAttribute("aria-label", "Test field");
    input.dataset.testid = "probe-input";
    document.querySelector('[data-testid="review-grid"]')?.before(input);
  });
  await page.getByTestId("probe-input").focus();
  await page.keyboard.type("aaau x");
  await page.waitForTimeout(800);
  await expect(page.getByTestId("probe-input")).toHaveValue("aaau x");
  await expect(page.getByTestId(`review-row-${row?.id}`)).toHaveAttribute(
    "data-status",
    "needs_review",
  );
  const res = await page.request.get(`/api/v1/workspaces/${s.ws}/records/${row?.id}`);
  const d = (await res.json()) as { record: { status: string }; decisions: unknown[] };
  expect(d.record.status).toBe("needs_review");
  expect(d.decisions).toHaveLength(0);
  await expect(page.getByTestId("review-selected-count")).toHaveCount(0);
});

/** Stubs one API response (test only) with the real one, changed by `patch`, or a fixed body. */
async function stub(
  page: Page,
  glob: string,
  patch: (real: unknown) => unknown,
  opts: { status?: number; contentType?: string; hold?: boolean } = {},
): Promise<void> {
  await page.route(glob, async (route) => {
    if (opts.hold) return; // never answers: the loading state stays
    const real = await route.fetch();
    await route.fulfill({
      status: opts.status ?? 200,
      contentType: opts.contentType ?? "application/json",
      body: JSON.stringify(patch(await real.json())),
    });
  });
}

const healthGlob = (s: Seeded) => `**/api/v1/workspaces/*/batches/${s.batch}/health`;
const recordsGlob = (s: Seeded) => `**/api/v1/workspaces/*/batches/${s.batch}/records**`;

type State = {
  name: string;
  setup: (page: Page, s: Seeded) => Promise<void>;
  expectId: string;
  q?: string;
};
const STATES: State[] = [
  {
    name: "ready",
    setup: async () => {},
    expectId: "review-grid",
  },
  {
    name: "loading",
    setup: async (page, s) => stub(page, recordsGlob(s), (b) => b, { hold: true }),
    expectId: "review-state-loading",
  },
  {
    name: "empty",
    setup: async (page, s) =>
      stub(page, healthGlob(s), (b) => {
        const h = b as Health;
        return {
          ...h,
          totals: {
            ...h.totals,
            review: {
              auto_approvable: 0,
              needs_review: 0,
              pending: 0,
              reviewed: 0,
              already_valid: h.totals.records,
            },
          },
        };
      }),
    expectId: "review-state-empty",
  },
  {
    name: "not-ready",
    setup: async (page, s) =>
      stub(page, healthGlob(s), (b) => {
        const h = b as Health;
        return {
          ...h,
          batch: { ...h.batch, status: "structuring" },
          totals: {
            ...h.totals,
            review: {
              auto_approvable: 0,
              needs_review: 0,
              pending: h.totals.records,
              reviewed: 0,
              already_valid: 0,
            },
          },
        };
      }),
    expectId: "review-state-not-ready",
  },
  {
    name: "no-match",
    setup: async () => {},
    expectId: "review-state-no-match",
    q: "?country=AQ&status=needs_review&ruleId=charset",
  },
  {
    name: "not-applied",
    setup: async () => {},
    expectId: "review-filter-not-applied",
    q: "?status=after_fail&country=DE",
  },
  {
    name: "error",
    setup: async (page, s) =>
      stub(
        page,
        recordsGlob(s),
        () => ({
          type: "https://4x35.dev/problems/internal",
          title: "Something went wrong on our side",
          status: 500,
          detail: "The records could not be read. Nothing was changed.",
          instance: "trace-m2-18-e2e",
        }),
        { status: 500, contentType: "application/problem+json" },
      ),
    expectId: "review-state-error",
  },
  {
    name: "done",
    setup: async (page, s) => {
      await stub(page, healthGlob(s), (b) => {
        const h = b as Health;
        return {
          ...h,
          batch: { ...h.batch, status: "reviewed" },
          totals: {
            ...h.totals,
            review: {
              auto_approvable: 0,
              needs_review: 0,
              pending: 0,
              reviewed: h.totals.records,
              already_valid: 0,
            },
          },
        };
      });
      await stub(page, recordsGlob(s), (b) => {
        const p = b as { items: Item[]; nextCursor: string | null };
        return { ...p, items: p.items.map((i) => ({ ...i, status: "approved" })) };
      });
    },
    expectId: "review-state-done",
  },
];

test("AC 1: a 500-record batch is cleared by keyboard only", async ({ page }) => {
  test.setTimeout(1_800_000);
  const s = await seed(page, `${RUN}b`);
  let limited429 = 0;
  page.on("response", (r) => {
    if (r.status() === 429) limited429++;
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(reviewUrl(s, "?sort=risk"));
  await ready(page);
  const started = Date.now();
  await page.keyboard.press("Shift+A");
  await expect(page.getByTestId("review-selected-count")).toBeVisible();
  await page.keyboard.press("Shift+Enter");
  await expect(page.getByTestId("review-bulk-dialog")).toBeVisible();
  // Keyboard only: Tab to the confirm button, Enter.
  const confirm = page.getByTestId("review-bulk-confirm");
  for (let i = 0; i < 12 && !(await confirm.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(confirm).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Bulk approve results" })).toBeVisible({
    timeout: 60_000,
  });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // Then j/a/u through the rest: `a` (a second `a` confirms a dataset/inferred/external value),
  // every tenth record `u`. Focus advances to the next record that still needs review.
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  let actions = 0;
  let passes = 1;
  let stuck = 0;
  let lost = 0;
  let reason = "guard";
  for (let guard = 0; guard < 3000; guard++) {
    const row = await focusedRow(page);
    if (!row) {
      if (lost++ < 5) {
        const where = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          return `${el?.tagName} ${el?.getAttribute("role") ?? ""} ${el?.getAttribute("data-testid") ?? ""} ${(el?.textContent ?? "").slice(0, 60)}`;
        });
        console.log(`AC 1: focus outside a row: ${where}`);
      }
      await page.keyboard.press("j");
      continue;
    }
    if (!OPEN.includes(row.status)) {
      if (await page.getByTestId("review-state-done").isVisible()) {
        reason = "done panel";
        break;
      }
      await page.keyboard.press("j");
      // Focus moves after React renders the move; on a loaded machine that can take a while, so
      // the row only counts as the last one when focus has not moved within 2 s.
      let next = await focusedRow(page);
      for (let w = 0; w < 20 && next?.id === row.id; w++) {
        await page.waitForTimeout(100);
        next = await focusedRow(page);
      }
      if (next?.id === row.id && ++stuck > 2) {
        // The last row: if records still need review, start again from the first row (Home).
        stuck = 0;
        const h = await health(page, s);
        if ((h.totals.review.auto_approvable ?? 0) + (h.totals.review.needs_review ?? 0) === 0) {
          reason = "health says none left";
          break;
        }
        passes++;
        await page.keyboard.press("Home");
      }
      continue;
    }
    stuck = 0;
    const key = actions % 10 === 9 ? "u" : "a";
    await page.keyboard.press(key);
    // The row's status as rendered; "gone" once focus moved far enough that it left the window.
    const statusOf = () =>
      page.evaluate(
        (id) =>
          document.querySelector(`[data-testid="review-row-${id}"]`)?.getAttribute("data-status") ??
          "gone",
        row.id,
      );
    const confirmShown = () =>
      page.evaluate(
        (id) => !!document.querySelector(`[data-testid="review-confirm-${id}"]`),
        row.id,
      );
    // Either the status changes (optimistic) or the row asks for a second `a`.
    await expect
      // Up to 300 s: at the per-user API limit (300/min) the queue waits out Retry-After.
      .poll(async () => (await confirmShown()) || (await statusOf()) !== row.status, {
        timeout: 300_000,
      })
      .toBe(true);
    if (await confirmShown()) {
      await page.keyboard.press("a");
      await expect.poll(statusOf, { timeout: 300_000 }).not.toBe(row.status);
    }
    actions++;
  }
  console.log(
    `AC 1: loop ended (${reason}) after ${actions} decisions in ${passes} pass(es); 429 answers waited out: ${limited429}`,
  );
  const loopEnded = (Date.now() - started) / 1000;
  // Every record ends decided (or already valid), by the API. The test's own reads get fresh
  // rate-limit buckets (the keyboard run above spent the per-user budget).
  await resetLimits();
  const left = (await allItems(page.request, s)).filter((i) => !SETTLED.includes(i.status));
  if (left.length > 0) console.log("AC 1: not settled:", JSON.stringify(left.slice(0, 5)));
  await expect
    .poll(
      async () =>
        (await allItems(page.request, s)).filter((i) => !SETTLED.includes(i.status)).length,
      {
        timeout: 60_000,
      },
    )
    .toBe(0);
  const elapsed = loopEnded;
  const h = await health(page, s);
  console.log(
    `AC 1: cleared 500 records by keyboard in ${elapsed.toFixed(1)} s (bulk approve + ${actions} single decisions; reviewed ${h.totals.review.reviewed})`,
  );
  await expect(page.getByTestId("review-state-done")).toBeVisible({ timeout: 30_000 });
  expect(h.batch.status).toBe("reviewed");
});

/** A problem+json answer (test only) for a forced failure. */
const problem = (status: number, reason: string, detail: string) => ({
  status,
  contentType: "application/problem+json",
  body: JSON.stringify({
    type: `https://4x35.dev/problems/${reason}`,
    title: detail,
    status,
    detail,
    instance: "trace-m2-18-e2e",
  }),
});

test("Kiro review (R16.6, R17.7, R17.10, R18.8, R21.4): cancel, closed batch, decided row, chunk failure, row read failure", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const s = await seed(page, `${RUN}k`);
  await page.setViewportSize({ width: 1440, height: 900 });
  const decisions: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/decisions")) decisions.push(r.url());
  });
  const detailGlob = "**/api/v1/workspaces/*/records/*";

  // R21.4: a failed row read shows an inline error with retry; original lines and actions stay.
  await page.route(detailGlob, (route) =>
    route.request().method() === "GET"
      ? route.fulfill(problem(500, "internal", "The record could not be read."))
      : route.fallback(),
  );
  await page.goto(reviewUrl(s, "?status=needs_review"));
  await ready(page);
  const first = dataRows(page).first();
  const firstId = ((await first.getAttribute("data-testid")) ?? "").replace("review-row-", "");
  await first.locator('[role="gridcell"]').nth(3).click();
  await page.keyboard.press("Enter");
  const region = page.getByTestId(`review-row-${firstId}-expanded`);
  await expect(region.getByRole("button", { name: "Try again" })).toBeVisible({ timeout: 30_000 });
  await expect(region.getByRole("heading", { name: "Original lines" })).toBeVisible();
  await expect(region.getByTestId("review-unknown")).toBeVisible();
  await page.unroute(detailGlob);
  await region.getByRole("button", { name: "Try again" }).click();
  await expect(region.getByRole("button", { name: "Try again" })).toHaveCount(0, {
    timeout: 30_000,
  });
  await page.keyboard.press("Escape");

  // R16.6: Esc cancels a pending second-`a` confirmation; nothing is sent.
  const open = await allItems(page.request, s, "&status=needs_review");
  let flagged: Item | undefined;
  for (const it of open.slice(0, 40)) {
    const d = (await (
      await page.request.get(`/api/v1/workspaces/${s.ws}/records/${it.id}`)
    ).json()) as { proposal: { fields: { provenance: { kind: string } }[] } | null };
    if (
      d.proposal?.fields.some((f) =>
        ["dataset", "inferred", "external"].includes(f.provenance.kind),
      )
    ) {
      flagged = it;
      break;
    }
  }
  expect(flagged, "a needs_review record with a dataset/inferred/external value").toBeDefined();
  const f = flagged as Item;
  await page.goto(reviewUrl(s, `?status=needs_review${f.country ? `&country=${f.country}` : ""}`));
  await ready(page);
  const fRow = page.getByTestId(`review-row-${f.id}`);
  await fRow.scrollIntoViewIfNeeded();
  await fRow.locator('[role="gridcell"]').nth(3).click();
  await expect(fRow).toBeFocused();
  const before = decisions.length;
  await page.keyboard.press("a");
  await expect(page.getByTestId(`review-confirm-${f.id}`)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId(`review-confirm-${f.id}`)).toHaveCount(0);
  await expect(fRow).toHaveAttribute("data-status", "needs_review");
  expect(decisions.length).toBe(before);

  // R17.7: a 409 batch_not_in_review shows the message and rereads the batch health.
  const decideGlob = "**/api/v1/workspaces/*/records/*/decisions";
  await page.route(decideGlob, (route) =>
    route.fulfill(problem(409, "batch_not_in_review", "The batch is not open for review.")),
  );
  let healthReads = 0;
  page.on("request", (r) => {
    if (r.method() === "GET" && r.url().endsWith("/health")) healthReads++;
  });
  await fRow.locator('[role="gridcell"]').nth(3).click();
  await page.keyboard.press("u");
  await expect(
    page.getByText("The batch is not open for review any more, so nothing was changed.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect.poll(() => healthReads, { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(fRow).toHaveAttribute("data-status", "needs_review");
  await page.unroute(decideGlob);

  // R17.10: `a` or `u` on a decided row sends nothing and says why.
  await fRow.locator('[role="gridcell"]').nth(3).click();
  await page.keyboard.press("u");
  await expect(fRow).toHaveAttribute("data-status", "unknown", { timeout: 60_000 });
  const sent = decisions.length;
  await fRow.locator('[role="gridcell"]').nth(3).click();
  await expect(fRow).toBeFocused();
  await page.keyboard.press("a");
  await page.keyboard.press("u");
  await expect(page.getByTestId("review-live")).toContainText("is already decided");
  await page.waitForTimeout(500);
  expect(decisions.length).toBe(sent);

  // R18.8: a chunk that fails as a whole keeps the results, shows the problem and retries the
  // unsent records with the same Idempotency-Key.
  await page.goto(reviewUrl(s));
  await ready(page);
  const auto = await allItems(page.request, s, "&status=auto_approvable");
  expect(auto.length).toBeGreaterThan(0);
  const bulkGlob = `**/api/v1/workspaces/*/batches/${s.batch}/bulk-approve`;
  const keys: string[] = [];
  await page.route(bulkGlob, (route) => {
    keys.push(route.request().headers()["idempotency-key"] ?? "");
    return keys.length === 1
      ? route.fulfill(problem(503, "unavailable", "The service is busy. Try again."))
      : route.continue();
  });
  await page.keyboard.press("Shift+A");
  await expect(page.getByTestId("review-selected-count")).toHaveText(`Selected: ${auto.length}`);
  await page.keyboard.press("Shift+Enter");
  await page.getByTestId("review-bulk-confirm").click();
  const results = page.getByRole("dialog", { name: "Bulk approve results" });
  await expect(results.getByRole("alert")).toContainText(`Records not sent: ${auto.length}`);
  await results.getByRole("button", { name: "Try the remaining records again" }).click();
  await expect(page.getByTestId("review-bulk-result-ok")).toHaveText(String(auto.length), {
    timeout: 60_000,
  });
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  await page.unroute(bulkGlob);
});

test("Review evidence: confirm line, conflict strip and error toast at 375/768/1440, light and dark", async ({
  page,
}) => {
  test.setTimeout(600_000);
  const s = await seedA(page);
  // A needs-review record holding a dataset/inferred/external value (the confirm line shows).
  const open = await allItems(page.request, s, "&status=needs_review");
  let flagged: Item | undefined;
  for (const it of open.slice(0, 60)) {
    const d = (await (
      await page.request.get(`/api/v1/workspaces/${s.ws}/records/${it.id}`)
    ).json()) as { proposal: { fields: { provenance: { kind: string } }[] } | null };
    if (
      d.proposal?.fields.some((f) =>
        ["dataset", "inferred", "external"].includes(f.provenance.kind),
      )
    ) {
      flagged = it;
      break;
    }
  }
  expect(flagged, "a needs_review record with a dataset/inferred/external value").toBeDefined();
  const f = flagged as Item;
  const decideGlob = "**/api/v1/workspaces/*/records/*/decisions";
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await resetLimits();
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      await page.goto(
        reviewUrl(s, `?status=needs_review${f.country ? `&country=${f.country}` : ""}`),
      );
      await ready(page);
      const row = page.getByTestId(`review-row-${f.id}`);
      await row.scrollIntoViewIfNeeded();
      await row.focus();
      await page.keyboard.press("a");
      await expect(page.getByTestId(`review-confirm-${f.id}`)).toBeVisible();
      await page.getByTestId(`review-confirm-${f.id}`).scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await check(page, `review-confirm-${width}-${theme}`);
      // The single-row conflict strip (the decision answer is stubbed: test only).
      await page.route(decideGlob, (route) =>
        route.fulfill({
          status: 409,
          contentType: "application/problem+json",
          body: JSON.stringify({
            type: "https://4x35.dev/problems/version_conflict",
            title: "The record changed since you loaded it.",
            status: 409,
            detail: "The record changed since you loaded it.",
            instance: "trace-m2-18-e2e",
            currentVersion: f.version + 1,
            currentStatus: "approved",
          }),
        }),
      );
      await page.keyboard.press("a");
      await expect(page.getByTestId(`review-conflict-${f.id}`)).toBeVisible();
      await page.getByTestId(`review-conflict-${f.id}`).scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await check(page, `review-conflict-${width}-${theme}`);
      await expect(row).toHaveAttribute("data-status", "needs_review");
      // The error toast (batch closed while reviewing).
      await page.unroute(decideGlob);
      await page.route(decideGlob, (route) =>
        route.fulfill(problem(409, "batch_not_in_review", "The batch is not open for review.")),
      );
      await row.focus();
      await page.keyboard.press("u");
      await expect(
        page.getByText("The batch is not open for review any more, so nothing was changed.", {
          exact: true,
        }),
      ).toBeVisible();
      await page.waitForTimeout(300);
      await check(page, `review-toast-${width}-${theme}`);
    }
  }
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const after = (await (
    await page.request.get(`/api/v1/workspaces/${s.ws}/records/${f.id}`)
  ).json()) as { record: { status: string } };
  expect(after.record.status).toBe("needs_review");
});
