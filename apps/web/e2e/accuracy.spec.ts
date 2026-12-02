// `/accuracy` (M3-07 acceptance 5, docs/design/screens/accuracy.md): loads without a session, works
// by keyboard alone, and passes axe with no WCAG 2.2 AA violation at 375 / 768 / 1440 in light and
// dark, in the success, loading, empty and error states. The success state is the committed report
// the server serves. Screenshots and axe JSON go to .review/M3-07/ (gitignored) for the ui-reviewer.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page, test } from "@playwright/test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const OUT = join(ROOT, ".review", "M3-07");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const REFERENCE = "Claude-drafted, owner sample-reviewed";
type State = "success" | "loading" | "empty" | "error";

/** A signed-out page: a fresh context with no cookies at all. */
async function anonymous(browser: Browser, width: number, theme: "light" | "dark"): Promise<Page> {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: theme,
    reducedMotion: "reduce",
    baseURL: test.info().project.use.baseURL ?? "",
  });
  expect(await ctx.cookies()).toEqual([]);
  return ctx.newPage();
}

async function stage(page: Page, state: State): Promise<void> {
  const route = "**/api/v1/accuracy";
  if (state === "loading") await page.route(route, () => new Promise(() => {}));
  if (state === "empty")
    await page.route(route, (r) => r.fulfill({ json: { report: null, timeToClear500Rows: null } }));
  if (state === "error")
    await page.route(route, (r) =>
      r.fulfill({
        status: 503,
        contentType: "application/problem+json",
        body: JSON.stringify({ type: "about:blank", title: "Service Unavailable", status: 503 }),
      }),
    );
}

async function check(page: Page, name: string, capture: boolean): Promise<void> {
  if (capture) await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
  if (capture) writeFileSync(join(OUT, `${name}.axe.json`), JSON.stringify(results, null, 2));
  const wcag = results.violations
    .filter(
      (v) =>
        v.tags.some((t) => t.startsWith("wcag")) ||
        v.impact === "serious" ||
        v.impact === "critical",
    )
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  expect(wcag, wcag.join("\n")).toEqual([]);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0);
}

test.describe("/accuracy", () => {
  test("loads without a session, never asks for one, and shows the committed report", async ({
    browser,
  }) => {
    const page = await anonymous(browser, 1440, "light");
    const asked: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/v1/me")) asked.push(r.url());
    });
    const res = await page.goto("/accuracy");
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle("Accuracy · 4x35");
    await expect(page.getByRole("heading", { level: 1, name: "Accuracy" })).toBeFocused();
    const hand = page.locator("#hand-labelled");
    await expect(hand.getByRole("table").first()).toBeVisible();
    await expect(hand).toContainText(`Reference: ${REFERENCE}`);
    await expect(page.locator("#ai-assisted").getByRole("note")).toHaveCount(2);
    await expect(page.getByRole("main")).not.toContainText(/will (accept|reject)/i);
    expect(asked, "/accuracy asked for a session").toEqual([]);
    await page.context().close();
  });

  test("keyboard: skip link, commit link, in-page links and the footer link", async ({
    browser,
  }) => {
    const page = await anonymous(browser, 375, "light");
    await page.goto("/accuracy");
    const h1 = page.getByRole("heading", { level: 1, name: "Accuracy" });
    await expect(h1).toBeFocused();
    await expect(page.locator("#hand-labelled")).not.toHaveAttribute("aria-busy", "true");
    // Before the h1 in tab order: the header link, then the skip link.
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("link", { name: "4x35, go to sign in" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("main#main")).toBeFocused();
    // The first stop inside main is the commit link of the report line.
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: /^Commit [0-9a-f]{40} on GitHub$/ })).toBeFocused();
    // Then "On this page" (inline at 375): Synthetic set moves focus to its heading.
    const toc = page.getByRole("navigation", { name: "On this page" }).filter({ visible: true });
    await page.keyboard.press("Tab");
    await expect(toc.getByRole("link", { name: "Hand-labelled set" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(toc.getByRole("link", { name: "Synthetic set" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#synthetic-h")).toBeFocused();
    await expect(page).toHaveURL(/#synthetic$/);
    // Tabbing on reaches the footer, where Accuracy is the current page.
    const footer = page.getByRole("navigation", { name: "About this service" });
    const current = footer.getByRole("link", { name: "Accuracy" });
    await expect(current).toHaveAttribute("aria-current", "page");
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      if (await current.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(current).toBeFocused();
    await page.context().close();
  });

  test("the other public pages and sign-in link to /accuracy", async ({ browser }) => {
    const page = await anonymous(browser, 768, "light");
    for (const from of ["/sign-in", "/privacy"]) {
      await page.goto(from);
      const nav = page.getByRole("navigation", { name: "About this service" });
      await nav.getByRole("link", { name: "Accuracy" }).click();
      await expect(page).toHaveURL(/\/accuracy$/);
      await expect(page.getByRole("heading", { level: 1, name: "Accuracy" })).toBeVisible();
    }
    await page.context().close();
  });

  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`states, axe and reflow @ ${width} ${theme}`, async ({ browser }) => {
        // Review captures run once (the local stack); against production only the success state.
        const capture = !process.env.E2E_BASE_URL;
        const states: State[] = capture ? ["success", "loading", "empty", "error"] : ["success"];
        for (const state of states) {
          const page = await anonymous(browser, width, theme);
          await stage(page, state);
          await page.goto("/accuracy");
          await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
          if (state === "success") {
            await expect(page.locator("#hand-labelled")).not.toHaveAttribute("aria-busy", "true");
            await expect(page.locator("#synthetic")).toBeVisible();
          }
          if (state === "loading")
            await expect(page.locator("#hand-labelled")).toHaveAttribute("aria-busy", "true");
          if (state === "empty")
            await expect(
              page.getByRole("heading", { name: "No accuracy report yet" }),
            ).toBeVisible();
          if (state === "error")
            await expect(page.getByRole("button", { name: /Try again/ })).toBeVisible();
          await check(page, `accuracy-${state}-${width}-${theme}`, capture);
          await page.context().close();
        }
      });
    }
  }
});
