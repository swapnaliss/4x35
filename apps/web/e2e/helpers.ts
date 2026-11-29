// Shared helpers of the thin-slice e2e suites (M1-07). Credentials come from the environment and
// are never printed.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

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

/** Signs in through the form; credentials come from the environment (never printed). */
export async function signIn(page: Page): Promise<void> {
  const email = process.env.E2E_USER_EMAIL ?? "";
  const password = process.env.E2E_USER_PASSWORD ?? "";
  expect(email, "E2E_USER_EMAIL is set").not.toBe("");
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/w\/[0-9a-f-]{36}/);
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
