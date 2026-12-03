// Shared helpers of the thin-slice e2e suites (M1-07). Credentials come from the environment and
// are never printed.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createDb, createPool, systemRepository, withTx } from "@4x35/db";
import { type Cookie, expect, type Page } from "@playwright/test";

export const FIXTURE = join(
  import.meta.dirname,
  "..",
  "..",
  "server",
  "test",
  "fixtures",
  "m1-slice-50.csv",
);
export const fixtureSha = createHash("sha256").update(readFileSync(FIXTURE)).digest("hex");

/** The session cookies of this worker's first sign-in (kept in memory, never written to disk). */
let session: Cookie[] | undefined;

/**
 * Signs in through the form once per Playwright worker; later tests in the same worker reuse that
 * session. The login rate limits (M1-08: 5/min per IP and email, 20/h per IP) would otherwise
 * refuse a suite that signs in for every test. Credentials come from the environment (never printed).
 */
export async function signIn(page: Page): Promise<void> {
  if (session) {
    await page.context().addCookies(session);
    await page.goto("/");
    await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}/);
    return;
  }
  const email = process.env.E2E_USER_EMAIL ?? "";
  const password = process.env.E2E_USER_PASSWORD ?? "";
  expect(email, "E2E_USER_EMAIL is set").not.toBe("");
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}/);
  session = await page.context().cookies();
}

/** A synthetic address that matches no account, distinct per test so failed sign-ins do not share
 *  one (IP, email) login bucket. */
export function unknownEmail(tag: string): string {
  return `nobody-${tag}@example.test`;
}

/** The workspace named "e2e" (the dedicated one), else the first owner membership. */
export async function e2eWorkspace(page: Page): Promise<string> {
  const me = (await (await page.request.get("/api/v1/me")).json()) as {
    memberships: { workspaceId: string; workspaceName: string; role: string }[];
  };
  const ws =
    me.memberships.find((m) => m.workspaceName === "e2e") ??
    me.memberships.find((m) => m.role === "owner");
  expect(ws, "the e2e user has a workspace").toBeDefined();
  return ws?.workspaceId ?? "";
}

/**
 * Local only (a no-op against E2E_BASE_URL), as the global setup does per run: empty rate-limit
 * buckets. Every spec signs in as the one synthetic e2e owner, so the per-user limits (M1-08: 10
 * uploads and 300 API requests a minute) are shared by every parallel worker; a spec that resets
 * before each test counts its own requests against the production limits, not its neighbours'.
 */
export async function resetLimits(): Promise<void> {
  if (process.env.E2E_BASE_URL) return;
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
