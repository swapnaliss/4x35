// API tokens settings screen (M3-01 AC 8, docs/design/screens/api-tokens.md), local stack only, at
// 375 / 768 / 1440 in light and dark: empty, loading, error, validation, create → copy-once panel,
// list, revoke dialog and revoked row, all driven by keyboard alone. axe (WCAG 2.2 AA tags) must
// report no serious or critical violation on any of them. Screenshots and axe JSON go to
// .review/M3-01/ (gitignored) for the ui-reviewer. A request is held or answered by the test only to
// reach a loading or error state the real stack passes through too quickly.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Route, test } from "@playwright/test";
import { signIn } from "./helpers";

test.skip(!!process.env.E2E_BASE_URL, "states and design review run against the local stack only");
test.describe.configure({ mode: "serial" });
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const OUT = join(import.meta.dirname, "..", "..", "..", ".review", "M3-01");
mkdirSync(OUT, { recursive: true });
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const TOKEN = /4x35_[A-Za-z0-9]{43}/;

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

/** A fresh synthetic workspace the signed-in owner owns (so the list starts empty). */
async function freshWorkspace(page: Page, tag: string): Promise<string> {
  const me = (await (await page.request.get("/api/v1/me")).json()) as { csrfToken: string };
  const res = await page.request.post("/api/v1/workspaces", {
    headers: { "x-csrf-token": me.csrfToken, "content-type": "application/json" },
    data: { name: `Synthetic tokens ${tag}` },
  });
  expect(res.status()).toBe(201);
  return ((await res.json()) as { id: string }).id;
}

async function hold(page: Page, url: string): Promise<() => Promise<void>> {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const handler = async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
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

const PROBLEM = { type: "about:blank", title: "Internal Server Error", status: 500 };

for (const theme of ["light", "dark"] as const) {
  for (const width of [375, 768, 1440] as const) {
    test(`API tokens screen @ ${width} ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
      const at = (s: string) => `tokens-${s}-${width}-${theme}`;
      await signIn(page);
      const ws = await freshWorkspace(page, `${width}-${theme}`);
      const url = `/w/${ws}/settings/tokens`;
      const list = `**/api/v1/workspaces/${ws}/tokens`;

      // Entry point on the workspace home (owners).
      await page.goto(`/w/${ws}`);
      await expect(page.getByRole("link", { name: "API tokens" })).toBeVisible();

      // ---- loading, error, empty -------------------------------------------------------------
      const release = await hold(page, list);
      await page.goto(url);
      await expect(page.getByText("Loading tokens")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "API tokens" })).toBeFocused();
      await check(page, at("loading"));
      await release();

      await page.route(list, (route) =>
        route.request().method() === "GET"
          ? route.fulfill({
              status: 500,
              contentType: "application/problem+json",
              body: JSON.stringify(PROBLEM),
            })
          : route.fallback(),
      );
      await page.goto(url);
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      await check(page, at("list-error"));
      await page.unroute(list);

      await page.goto(url);
      await expect(page.getByText("No tokens yet")).toBeVisible();
      await check(page, at("empty"));

      // ---- validation: no scope and 0 days -> the error summary takes focus ------------------
      const expiry = page.getByLabel("Expires after (days)");
      await expiry.fill("0");
      await expiry.press("Enter");
      const summary = page.getByRole("alert").filter({ hasText: "Fix these before creating" });
      await expect(summary).toBeFocused();
      await check(page, at("validation"));

      // ---- create by keyboard ----------------------------------------------------------------
      await page.getByRole("checkbox", { name: /Upload payment files/ }).focus();
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space"); // batches:read_summary
      await expiry.focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("7");
      await expect(page.getByText(/1 to 90 days\. This token expires on/)).toBeVisible();
      await page.keyboard.press("Enter");
      const panelTitle = page.getByRole("heading", { level: 3, name: "Your new token" });
      await expect(panelTitle).toBeFocused();
      const token = await page.getByLabel("Token", { exact: true }).inputValue();
      expect(token).toMatch(TOKEN);
      expect(page.url()).not.toContain(token.slice(5));
      await check(page, at("created"));

      // Copy by keyboard: Tab to the textarea, Tab to Copy token, Enter.
      await page.keyboard.press("Tab");
      await expect(page.getByLabel("Token", { exact: true })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Copy token" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: "Token copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(token);
      await check(page, at("copied"));
      // The token is in no storage.
      const stored = await page.evaluate(() =>
        JSON.stringify({ ...localStorage, ...sessionStorage }),
      );
      expect(stored).not.toContain(token.slice(5));

      // Done: the token leaves the page, focus goes to the first scope.
      await page.getByRole("button", { name: "Done" }).focus();
      await page.keyboard.press("Enter");
      await expect(page.getByRole("checkbox", { name: /Upload payment files/ })).toBeFocused();
      expect(await page.content()).not.toContain(token.slice(5));
      await check(page, at("list"));

      // ---- revoke by keyboard ----------------------------------------------------------------
      const revoke = page.getByRole("button", {
        name: `Revoke token starting ${token.slice(0, 8)}`,
      });
      await revoke.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await check(page, at("revoke-dialog"));
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(revoke).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Revoke token" }).focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(
        page.getByText("Revoked", { exact: true }).filter({ visible: true }).first(),
      ).toBeVisible();
      // Focus lands on the revoked row's Token cell (a card below 640px).
      await expect(page.locator(`[id^="token-"]:focus`)).toHaveCount(1);
      await check(page, at("revoked"));

      // ---- create fails (problem+json) -------------------------------------------------------
      await page.route(list, (route) =>
        route.request().method() === "POST"
          ? route.fulfill({
              status: 500,
              contentType: "application/problem+json",
              body: JSON.stringify(PROBLEM),
            })
          : route.fallback(),
      );
      await page.getByRole("checkbox", { name: /Read records/ }).check();
      await page.getByRole("button", { name: "Create token" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "Internal Server Error" }),
      ).toBeVisible();
      await check(page, at("create-error"));
      await page.unroute(list);
    });
  }
}
