// Regression: a signed-out visit to `/` lands on `/sign-in` with one redirect, and the 401 from
// `GET /api/v1/me` is neither retried nor refetched in a loop (it used to stay on "Loading your
// workspace" while calling /me ~90 times in 12 s).
import { expect, test } from "@playwright/test";

test("signed-out `/` redirects to sign-in without a /me refetch loop", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL ?? "" });
  expect(await ctx.cookies()).toEqual([]);
  const page = await ctx.newPage();
  let meCalls = 0;
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/v1/me") meCalls++;
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in(\?|$)/, { timeout: 5_000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Give a loop time to show itself, then count.
  await page.waitForTimeout(1_500);
  expect(new URL(page.url()).pathname).toBe("/sign-in");
  expect(meCalls).toBeLessThanOrEqual(2);
  await ctx.close();
});

test("a failing /me on `/` shows the error, without a refetch loop", async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: test.info().project.use.baseURL ?? "" });
  const page = await ctx.newPage();
  let meCalls = 0;
  await page.route("**/api/v1/me", (r) => {
    meCalls++;
    return r.fulfill({
      status: 503,
      contentType: "application/problem+json",
      body: JSON.stringify({ type: "about:blank", title: "Service Unavailable", status: 503 }),
    });
  });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible({ timeout: 5_000 });
  await page.waitForTimeout(1_500);
  // The first fetch, its one retry, and the refetch when the shell's observer mounts.
  expect(meCalls).toBeLessThanOrEqual(4);
  await ctx.close();
});
