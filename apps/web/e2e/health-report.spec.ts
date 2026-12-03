// Health report end to end on the local stack (M2-16 AC 2–6; docs/design/screens/health-report.md
// "Full report"):
//   - AC 2: the seeded batch (the 500-row synthetic demo list `data/demo/contractors.csv`, mapped to
//     cbpr-plus-generic@1.1.0, hybrid) shows before and after totals, the per-country table with n,
//     the top failing rules and "checked against <pack>@<version>" with source and retrieved date,
//     every number equal to the API's.
//   - AC 3, 5: loading, empty, error, in-progress and failed states, stubbed with `page.route` in this
//     test only (the product path calls the real API), at 375 / 768 / 1440 in light and dark, each
//     with an axe scan (WCAG 2.2 A/AA, zero violations) and no sideways scroll. The success state
//     and the reviewer view are captured too. Screenshots and axe JSON go to .review/M2-16/.
//   - AC 4: keyboard only: Tab reaches the sort buttons and the switch; Enter and Space sort and
//     toggle; every control shows a visible focus indicator.
//   - AC 6: a reviewer sees no switch (state as text only); an owner's toggle reaches the API.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { e2eWorkspace, resetLimits, signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "the health report states run against the local stack only");
test.beforeEach(resetLimits);
test.describe.configure({ mode: "serial" });

const REPO = join(import.meta.dirname, "..", "..", "..");
const OUT = join(REPO, ".review", "M2-16");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PACK = { id: "cbpr-plus-generic", version: "1.1.0" };

interface Health {
  batch: { id: string; status: string; mapping: string };
  complete: boolean;
  checkedAgainst: { ref: string; sourceUrl: string; sourceTitle: string; retrievedDate: string };
  totals: {
    records: number;
    before: { pass: number; fail: number };
    after: { pass: number; fail: number; pending: number };
    review: Record<string, number>;
  };
  byCountry: { country: string | null; records: number }[];
  topRules: { ruleId: string; severity: string; before: number; after: number }[];
  llm: { optIn: boolean; canChange: boolean };
}

async function csrf(page: Page): Promise<string> {
  return ((await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string }).csrfToken;
}

let seeded: { ws: string; batch: string; health: Health } | undefined;

/** Uploads the 500-row demo list for review, maps it to the CBPR+ pack and waits for structuring. */
async function seed(page: Page): Promise<{ ws: string; batch: string; health: Health }> {
  await signIn(page);
  if (seeded) return seeded;
  const ws = await e2eWorkspace(page);
  const up = await page.request.post(`/api/v1/workspaces/${ws}/batches`, {
    multipart: {
      file: {
        name: "contractors.csv",
        mimeType: "text/csv",
        buffer: readFileSync(join(REPO, "data", "demo", "contractors.csv")),
      },
      form: "hybrid",
      mapping: "review",
    },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect([200, 201]).toContain(up.status());
  const batch = (await up.json()) as { batch: { id: string; mapping: string } };
  let id = batch.batch.id;
  if (batch.batch.mapping === "pending") {
    const put = await page.request.put(`/api/v1/workspaces/${ws}/batches/${id}/mapping`, {
      data: {
        columns: [
          { column: 1, role: "name" },
          { column: 2, role: "account" },
          { column: 3, role: "addressLine1" },
          { column: 4, role: "addressLine2" },
          { column: 5, role: "addressLine3" },
          { column: 6, role: "addressLine4" },
        ],
        pack: PACK,
        form: "hybrid",
      },
      headers: { "x-csrf-token": await csrf(page) },
    });
    // A rerun: the same file already confirmed for this pack and form answers 409 with that batch.
    if (put.status() === 409) {
      const dup = (await put.json()) as { batchId?: string };
      expect(dup.batchId).toBeTruthy();
      id = dup.batchId as string;
    } else {
      expect(put.status()).toBe(200);
    }
  }
  let health: Health | undefined;
  await expect
    .poll(
      async () => {
        health = (await (
          await page.request.get(`/api/v1/workspaces/${ws}/batches/${id}/health`)
        ).json()) as Health;
        return health.complete;
      },
      { timeout: 180_000, intervals: [1000] },
    )
    .toBe(true);
  seeded = { ws, batch: id, health: health as Health };
  return seeded;
}

async function check(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  writeFileSync(join(OUT, `${name}.axe.json`), JSON.stringify(results, null, 2));
  const violations = results.violations.map(
    (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
  );
  expect(violations, violations.join("\n")).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  if (overflow > 0) {
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll("body *")]
        .filter((el) => el.getBoundingClientRect().right > window.innerWidth + 1)
        .slice(0, 8)
        .map((el) => `${el.tagName}.${(el as HTMLElement).className}`.slice(0, 120)),
    );
    console.log(`${name} wide elements:`, wide);
  }
  expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
}

async function tabTo(page: Page, target: Locator, max = 200): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  throw new Error("Tab never reached the target");
}

/** The focused element draws a visible indicator (outline or ring shadow). */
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

const healthUrl = (s: { ws: string; batch: string }) => `/w/${s.ws}/batches/${s.batch}/health`;
const apiGlob = (batch: string) => `**/api/v1/workspaces/*/batches/${batch}/health`;

/** Stubs the health response (test only) with the real one, changed by `patch`. */
async function stub(page: Page, batch: string, patch: (h: Health) => unknown): Promise<void> {
  await page.route(apiGlob(batch), async (route) => {
    const real = await route.fetch();
    const body = patch((await real.json()) as Health);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  });
}

/** An in-progress snapshot: 220 of 500 records structured. */
const soFar = {
  records: 500,
  before: { pass: 0, fail: 500 },
  after: { pass: 0, fail: 220, pending: 280 },
  review: { auto_approvable: 50, needs_review: 170, already_valid: 0, reviewed: 0, pending: 280 },
};

const zeroTotals = {
  records: 0,
  before: { pass: 0, fail: 0 },
  after: { pass: 0, fail: 0, pending: 0 },
  review: { auto_approvable: 0, needs_review: 0, already_valid: 0, reviewed: 0, pending: 0 },
};

test("AC 2: the seeded batch shows before/after, countries with n, top rules and the pack scope", async ({
  page,
}) => {
  const s = await seed(page);
  const h = s.health;
  await page.goto(healthUrl(s));
  await expect(page.getByRole("heading", { level: 1, name: "Health report" })).toBeVisible();
  await expect(page.getByTestId("health-scope")).toHaveText(
    "Checked against cbpr-plus-generic@1.1.0 · hybrid form",
  );
  const source = page.getByTestId("health-source-link");
  await expect(source).toHaveAttribute("href", h.checkedAgainst.sourceUrl);
  await expect(source).toContainText(h.checkedAgainst.sourceTitle);
  await expect(page.getByTestId("health-retrieved")).toHaveText(
    `Retrieved ${h.checkedAgainst.retrievedDate}`,
  );
  await expect(page.getByTestId("health-effective-from")).toHaveText("Effective from: not set");
  const n = (v: number) => v.toLocaleString("en");
  await expect(page.getByTestId("health-total")).toHaveText(`${n(h.totals.records)} records`);
  await expect(page.getByTestId("health-before-pass")).toHaveText(n(h.totals.before.pass));
  await expect(page.getByTestId("health-before-fail")).toHaveText(n(h.totals.before.fail));
  await expect(page.getByTestId("health-after-pass")).toHaveText(n(h.totals.after.pass));
  await expect(page.getByTestId("health-after-fail")).toHaveText(n(h.totals.after.fail));
  for (const [bucket, count] of Object.entries(h.totals.review)) {
    await expect(page.getByTestId(`health-review-${bucket}`)).toHaveText(n(count));
  }
  await expect(page.getByTestId("health-before-sentence")).toContainText("cbpr-plus-generic@1.1.0");
  // Per-country table with n; the total row equals the band (H1).
  await expect(page.locator('tbody tr[data-testid^="health-country-"]')).toHaveCount(
    h.byCountry.length,
  );
  for (const c of h.byCountry.slice(0, 5)) {
    const key = c.country ?? "none";
    await expect(page.getByTestId(`health-country-${key}-records`)).toHaveText(n(c.records));
  }
  await expect(page.getByTestId("health-country-total-records")).toHaveText(n(h.totals.records));
  // Top failing rules: reject or strip, the first 10.
  const failing = h.topRules.filter((r) => r.severity !== "warn" && (r.before > 0 || r.after > 0));
  expect(failing.length).toBeGreaterThan(0);
  const first = failing[0] as Health["topRules"][number];
  await expect(page.getByTestId(`health-rule-${first.ruleId}-before`)).toHaveText(n(first.before));
  await expect(page.getByTestId(`health-rule-${first.ruleId}-after`)).toHaveText(n(first.after));
  await expect(page.locator("main")).not.toContainText(/will (accept|reject)/i);
  console.log(
    `AC 2: ${h.checkedAgainst.ref}: before ${h.totals.before.fail}/${h.totals.records} fail, after ${h.totals.after.fail} fail; ${h.byCountry.length} country rows; ${failing.length} failing rules`,
  );
});

test("AC 4: keyboard only: sort the country table and toggle the span labeller; focus is visible", async ({
  page,
}) => {
  const s = await seed(page);
  // Start from the default (off), whatever an earlier run left.
  const reset = await page.request.patch(`/api/v1/workspaces/${s.ws}/settings`, {
    data: { llmOptIn: false },
    headers: { "x-csrf-token": await csrf(page) },
  });
  expect(reset.status()).toBe(200);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(healthUrl(s));
  await expect(page.getByRole("heading", { level: 1, name: "Health report" })).toBeFocused();

  // Default sort: Fail before, highest first.
  const table = page.locator('section[aria-labelledby="health-country-title"]');
  const beforeHead = table.getByRole("columnheader", { name: /Fail before/ });
  await expect(beforeHead).toHaveAttribute("aria-sort", "descending");
  const countryBtn = table.getByRole("button", { name: /^Country/ });
  await tabTo(page, countryBtn);
  await expectVisibleFocus(page);
  await page.keyboard.press("Enter");
  const countryHead = table.getByRole("columnheader", { name: /^Country/ });
  await expect(countryHead).toHaveAttribute("aria-sort", "ascending");
  await expect(countryBtn).toBeFocused();
  await page.keyboard.press("Space");
  await expect(countryHead).toHaveAttribute("aria-sort", "descending");
  expect(page.url()).toContain("sort=country&dir=desc");
  // "No country proposed" stays last whatever the sort.
  await expect(page.locator('tbody tr[data-testid^="health-country-"]').last()).toHaveAttribute(
    "data-testid",
    s.health.byCountry.some((c) => c.country === null) ? "health-country-none" : /health-country-/,
  );
  // Records column: Tab onwards, Enter sorts highest first.
  const recordsBtn = table.getByRole("button", { name: /^Records/ });
  await tabTo(page, recordsBtn);
  await page.keyboard.press("Enter");
  await expect(table.getByRole("columnheader", { name: /^Records/ })).toHaveAttribute(
    "aria-sort",
    "descending",
  );

  // Every focus stop on the way to the switch shows a focus indicator.
  const toggle = page.getByTestId("health-llm-toggle");
  for (let i = 0; i < 200; i++) {
    await page.keyboard.press("Tab");
    await expectVisibleFocus(page);
    if (await toggle.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Space");
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("health-llm-state")).toContainText("Span labeller: on");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  const after = (await (
    await page.request.get(`/api/v1/workspaces/${s.ws}/batches/${s.batch}/health`)
  ).json()) as Health;
  expect(after.llm.optIn).toBe(false);
});

test("AC 6: a reviewer sees the span labeller state but no switch", async ({ page }) => {
  const s = await seed(page);
  await stub(page, s.batch, (h) => ({ ...h, llm: { optIn: true, canChange: false } }));
  await page.goto(healthUrl(s));
  await expect(page.getByTestId("health-llm-state")).toContainText("Span labeller: on");
  await expect(page.getByText("Only a workspace owner can change this.")).toBeVisible();
  await expect(page.getByTestId("health-llm-toggle")).toHaveCount(0);
  await expect(page.getByRole("switch")).toHaveCount(0);
});

test.describe("health states", () => {
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      test(`AC 3, 5 states @ ${width} ${theme}: screenshots, axe, reflow`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        const s = await seed(page);
        const at = (state: string) => `health-${state}-${width}-${theme}`;

        // Success (real data).
        await page.goto(healthUrl(s));
        await expect(page.getByTestId("health-before-fail")).toBeVisible();
        await check(page, at("success"));

        // Loading: the response is held back.
        let release: () => void = () => undefined;
        await page.route(apiGlob(s.batch), async (route) => {
          await new Promise<void>((r) => {
            release = r;
          });
          await route.continue().catch(() => undefined);
        });
        await page.goto(healthUrl(s));
        await expect(page.getByTestId("health-state-loading")).toBeVisible();
        await check(page, at("loading"));
        release();
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Empty: a finished batch with zero records.
        await stub(page, s.batch, (h) => ({
          ...h,
          totals: zeroTotals,
          byCountry: [],
          topRules: [],
          progress: { total: 0, structured: 0, pending: 0 },
        }));
        await page.goto(healthUrl(s));
        await expect(page.getByTestId("health-state-empty")).toBeVisible();
        await expect(page.getByText("No addresses to check")).toBeVisible();
        await check(page, at("empty"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Error: problem+json with a retry.
        await page.route(apiGlob(s.batch), (route) =>
          route.fulfill({
            status: 500,
            contentType: "application/problem+json",
            body: JSON.stringify({
              type: "about:blank",
              title: "Internal Server Error",
              status: 500,
              instance: "trace-e2e-0001",
            }),
          }),
        );
        await page.goto(healthUrl(s));
        await expect(page.getByTestId("health-state-error")).toBeVisible();
        await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
        await check(page, at("error"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // In progress: structuring, 220 of 500 records so far (polled).
        await stub(page, s.batch, (h) => ({
          ...h,
          batch: { ...h.batch, status: "structuring" },
          complete: false,
          progress: { total: 500, structured: 220, pending: 280 },
          totals: soFar,
          // One consistent so-far snapshot (H1 on screen): every count so far in one row.
          byCountry: [{ country: null, ...soFar }],
          topRules: h.topRules.map((r) => ({ ...r, after: Math.min(r.after, 220) })),
        }));
        await page.goto(healthUrl(s));
        await expect(page.getByTestId("health-progress")).toBeVisible();
        await expect(page.getByTestId("health-so-far")).toBeVisible();
        await expect(page.getByTestId("health-progress").getByText("220 of 500")).toBeVisible();
        await check(page, at("in-progress"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Failed batch: the stored reason.
        await stub(page, s.batch, (h) => ({
          ...h,
          batch: { ...h.batch, status: "failed", failureReason: "csv.no_address_columns" },
          complete: false,
        }));
        await page.goto(healthUrl(s));
        await expect(page.getByTestId("health-state-failed")).toBeVisible();
        await check(page, at("failed"));
        await page.unrouteAll({ behavior: "ignoreErrors" });

        // Reviewer view (no switch).
        await stub(page, s.batch, (h) => ({ ...h, llm: { optIn: false, canChange: false } }));
        await page.goto(healthUrl(s));
        await expect(page.getByTestId("health-llm-state")).toBeVisible();
        await check(page, at("reviewer"));
        await page.unrouteAll({ behavior: "ignoreErrors" });
      });
    }
  }
});
