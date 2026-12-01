// Public pages (M3-12 AC 1 and 4): `/privacy` and `/attributions` load without a session, render
// every data source the registry lists and NOTICE names, work by keyboard, and pass axe with no WCAG
// 2.2 AA violation, at 375 / 768 / 1440 in light and dark, in the success, loading and error states.
// Screenshots and axe JSON go to .review/M3-12/ (gitignored) for the independent ui-reviewer.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type Browser, expect, type Page, test } from "@playwright/test";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const OUT = join(ROOT, ".review", "M3-12");
mkdirSync(OUT, { recursive: true });
const WIDTHS = [375, 768, 1440] as const;
const THEMES = ["light", "dark"] as const;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const ROUTES = ["/privacy", "/attributions"] as const;
type State = "success" | "loading" | "error";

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
  if (state === "loading") await page.route("**/api/v1/legal", () => new Promise(() => {}));
  if (state === "error") {
    await page.route("**/api/v1/legal", (r) =>
      r.fulfill({
        status: 503,
        contentType: "application/problem+json",
        body: JSON.stringify({ type: "about:blank", title: "Service Unavailable", status: 503 }),
      }),
    );
  }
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

test.describe("public pages", () => {
  test("load without a session and never ask for one", async ({ browser }) => {
    for (const route of ROUTES) {
      const page = await anonymous(browser, 1440, "light");
      const asked: string[] = [];
      page.on("request", (r) => {
        if (r.url().includes("/api/v1/me")) asked.push(r.url());
      });
      const res = await page.goto(route);
      expect(res?.status()).toBe(200);
      await expect(page).toHaveURL(new RegExp(`${route}$`));
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.getByRole("main")).not.toContainText("Sign in to 4x35");
      expect(asked, `${route} asked for a session`).toEqual([]);
      await page.context().close();
    }
  });

  test("P-ATTR-1: every registry source and every NOTICE id is rendered on /attributions", async ({
    browser,
  }) => {
    const page = await anonymous(browser, 1440, "light");
    const api = (await (await page.request.get("/api/v1/legal")).json()) as {
      sources: { id: string; name: string }[];
    };
    expect(api.sources.length).toBeGreaterThan(0);
    await page.goto("/attributions");
    const sources = page.locator("#sources");
    for (const s of api.sources) {
      await expect(sources.locator(`[data-source-id="${s.id}"] h3`)).toHaveText(s.name);
    }
    const noticeIds = [
      ...readFileSync(join(ROOT, "NOTICE"), "utf8").matchAll(/\[id: ([a-z0-9-]+)\]/g),
    ].map((m) => m[1]);
    expect(noticeIds.sort()).toEqual(api.sources.map((s) => s.id).sort());
    for (const id of noticeIds)
      await expect(sources.locator(`[data-source-id="${id}"]`)).toHaveCount(1);
    await page.context().close();
  });

  test("privacy states the server's retention facts", async ({ browser }) => {
    const page = await anonymous(browser, 768, "light");
    const { retention } = (await (await page.request.get("/api/v1/legal")).json()) as {
      retention: { days: number };
    };
    await page.goto("/privacy");
    await expect(page.locator("#retention")).toContainText(
      `deleted by a daily clean-up ${retention.days} days after upload`,
    );
    await page.context().close();
  });

  test("keyboard: skip link, in-page links, and the footer links reach both pages", async ({
    browser,
  }) => {
    const page = await anonymous(browser, 375, "light");
    await page.goto("/privacy");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    // Before the h1 in tab order: the header link, then the skip link.
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("link", { name: "4x35, go to sign in" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("main#main")).toBeFocused();
    // The first "On this page" link (the 375 layout shows it inline) moves focus to its heading.
    const first = page.getByRole("navigation", { name: "On this page" }).filter({ visible: true });
    await first.getByRole("link", { name: "Cookies" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#cookies-h")).toBeFocused();
    await expect(page).toHaveURL(/#cookies$/);
    const footer = page.getByRole("navigation", { name: "About this service" });
    await footer.getByRole("link", { name: "Attributions" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/attributions$/);
    await expect(page.getByRole("heading", { level: 1, name: "Attributions" })).toBeFocused();
    const summary = page.getByText(/^Show all \d+ packages$/);
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("details")).toHaveAttribute("open", "");
    await page.context().close();
  });

  test("sign-in links to both pages", async ({ browser }) => {
    const page = await anonymous(browser, 375, "light");
    await page.goto("/sign-in");
    const nav = page.getByRole("navigation", { name: "About this service" });
    await nav.getByRole("link", { name: "Privacy" }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await page.goBack();
    await nav.getByRole("link", { name: "Attributions" }).click();
    await expect(page).toHaveURL(/\/attributions$/);
    await page.context().close();
  });

  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      test(`states, axe and reflow @ ${width} ${theme}`, async ({ browser }) => {
        // Review captures run once (the local stack); against production only the success state.
        const capture = !process.env.E2E_BASE_URL;
        const states: State[] = capture ? ["success", "loading", "error"] : ["success"];
        for (const route of ROUTES) {
          for (const state of states) {
            const page = await anonymous(browser, width, theme);
            await stage(page, state);
            await page.goto(route);
            await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            const region = page.locator(route === "/privacy" ? "#retention" : "#sources");
            if (state === "success") await expect(region).not.toHaveAttribute("aria-busy", "true");
            if (state === "loading") {
              await expect(page.locator('[aria-busy="true"]').first()).toBeAttached();
            }
            if (state === "error")
              await expect(region.getByRole("button", { name: /Try again/ })).toBeVisible();
            if (route === "/attributions" && state === "success" && width === 1440) {
              await page.getByText(/^Show all \d+ packages$/).click();
              await page.evaluate(() => window.scrollTo(0, 0));
            }
            await check(page, `${route.slice(1)}-${state}-${width}-${theme}`, capture);
            await page.context().close();
          }
        }
      });
    }
  }
});
