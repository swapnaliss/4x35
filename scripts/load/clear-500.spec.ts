// S6 (M3-08, `.kiro/specs/performance/`): time to clear 500 rows by a scripted keyboard-only run.
// The runner uploads a fresh synthetic 500-row list and waits for `ready_for_review`; this spec signs
// in, opens the review grid, bulk-approves every auto-approvable record (Shift+A, Shift+Enter) and
// resolves the rest by keyboard (every tenth `u` unknown, the rest `a` approve, a second `a` where a
// dataset value needs confirming). The timer runs from the grid's first key to the last decision.
// Reported as "scripted, excludes human reading time". It writes { seconds, … } to CLEAR_OUT.
import { writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const OPEN = ["auto_approvable", "needs_review"];
const SETTLED = ["approved", "edited", "unknown", "already_valid"];

async function getJson<T>(page: Page, path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await page.request.get(path);
    if (res.status() === 429 && attempt < 8) {
      await page.waitForTimeout(Math.min(60, Number(res.headers()["retry-after"] ?? 2)) * 1000);
      continue;
    }
    expect(res.status(), path).toBe(200);
    return (await res.json()) as T;
  }
}

async function openCount(page: Page, base: string, batch: string): Promise<number> {
  let n = 0;
  let cursor = "";
  do {
    const p = await getJson<{ items: { status: string }[]; nextCursor: string | null }>(
      page,
      `${base}/batches/${batch}/records?limit=200${cursor ? `&cursor=${cursor}` : ""}`,
    );
    n += p.items.filter((i) => !SETTLED.includes(i.status)).length;
    cursor = p.nextCursor ?? "";
  } while (cursor);
  return n;
}

async function tabTo(page: Page, testId: string, max = 12): Promise<void> {
  const target = page.getByTestId(testId);
  for (let i = 0; i < max; i++) {
    if (
      await target.evaluate(
        (el) => el === document.activeElement || el.contains(document.activeElement),
      )
    )
      return;
    await page.keyboard.press("Tab");
  }
  throw new Error(`Tab never reached ${testId}`);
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

test("S6: clear 500 rows by keyboard", async ({ page }) => {
  const ws = process.env.CLEAR_WORKSPACE ?? "";
  const batch = process.env.CLEAR_BATCH ?? "";
  const out = process.env.CLEAR_OUT ?? "";
  expect(ws && batch && out, "CLEAR_WORKSPACE, CLEAR_BATCH and CLEAR_OUT are set").toBeTruthy();
  const base = `/api/v1/workspaces/${ws}`;
  let limited429 = 0;
  page.on("response", (r) => {
    if (r.status() === 429) limited429++;
  });

  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(process.env.E2E_USER_EMAIL ?? "");
  await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_USER_PASSWORD ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}/);
  const health = await getJson<{ totals: { records: number; review: Record<string, number> } }>(
    page,
    `${base}/batches/${batch}/health`,
  );
  expect(health.totals.records).toBe(500);
  const autoApprovable = health.totals.review.auto_approvable ?? 0;

  await page.goto(`/w/${ws}/batches/${batch}/review?sort=risk`);
  await expect(page.getByTestId("review-grid")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-testid^="review-row-"][role="row"]').first()).toBeVisible();
  const started = Date.now();
  if (autoApprovable > 0) {
    await page.keyboard.press("Shift+A");
    await expect(page.getByTestId("review-selected-count")).toBeVisible();
    await page.keyboard.press("Shift+Enter");
    await expect(page.getByTestId("review-bulk-dialog")).toBeVisible();
    await tabTo(page, "review-bulk-confirm");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Bulk approve results" })).toBeVisible({
      timeout: 120_000,
    });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  const bulkSeconds = (Date.now() - started) / 1000;
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  let approved = 0;
  let unknown = 0;
  let stuck = 0;
  for (let guard = 0; guard < 3000; guard++) {
    const row = await focusedRow(page);
    if (!row) {
      await page.keyboard.press("j");
      continue;
    }
    if (!OPEN.includes(row.status)) {
      if (await page.getByTestId("review-state-done").isVisible()) break;
      await page.keyboard.press("j");
      let next = await focusedRow(page);
      for (let w = 0; w < 20 && next?.id === row.id; w++) {
        await page.waitForTimeout(100);
        next = await focusedRow(page);
      }
      if (next?.id === row.id && ++stuck > 2) {
        stuck = 0;
        if ((await openCount(page, base, batch)) === 0) break;
        await page.keyboard.press("Home");
      }
      continue;
    }
    stuck = 0;
    const key = (approved + unknown) % 10 === 9 ? "u" : "a";
    await page.keyboard.press(key);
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
    await expect
      .poll(async () => (await confirmShown()) || (await statusOf()) !== row.status, {
        timeout: 300_000,
      })
      .toBe(true);
    if (await confirmShown()) {
      await page.keyboard.press("a");
      await expect.poll(statusOf, { timeout: 300_000 }).not.toBe(row.status);
    }
    if (key === "u") unknown++;
    else approved++;
  }
  await expect.poll(() => openCount(page, base, batch), { timeout: 120_000 }).toBe(0);
  const seconds = Number(((Date.now() - started) / 1000).toFixed(1));
  writeFileSync(
    out,
    JSON.stringify({
      seconds,
      bulkSeconds: Number(bulkSeconds.toFixed(1)),
      bulkApproved: autoApprovable,
      approvedByKey: approved,
      unknownByKey: unknown,
      limited429,
      note: "scripted, excludes human reading time",
    }),
  );
});
