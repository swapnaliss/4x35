// The thin slice end to end in a real browser (M1-07 AC 1, 2, 9): sign in → upload m1-slice-50.csv
// → status reaches ready_for_review → the health report shows 50 records, the per-country counts and
// "checked against core-minimal@0.1.0" → export → both artefacts download, and the original's
// SHA-256 equals the upload's (P-original-bytes-unchanged).
//
// Runs against the local stack (playwright.config.ts starts it) or, with E2E_BASE_URL, against
// production. The same file uploaded again returns the existing batch (P-upload-dedup), so a rerun
// on production follows the duplicate path to the same report.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";

export const FIXTURE = join(
  import.meta.dirname,
  "..",
  "..",
  "server",
  "test",
  "fixtures",
  "m1-slice-50.csv",
);
const fixtureSha = createHash("sha256").update(readFileSync(FIXTURE)).digest("hex");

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

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

test("thin slice: sign in → upload → ready → health report → export, both artefacts download", async ({
  page,
}) => {
  await signIn(page);
  const workspaceId = await e2eWorkspace(page);
  await page.goto(`/w/${workspaceId}`);
  await expect(page.getByRole("heading", { level: 1, name: "Batches" })).toBeVisible();

  // Upload with the keyboard path's controls: Hybrid (default), choose the file, Upload and check.
  await expect(page.getByRole("radio", { name: /Hybrid/ })).toBeChecked();
  await page.getByTestId("upload-file").setInputFiles(FIXTURE);
  await expect(page.getByText("m1-slice-50.csv")).toBeVisible();
  await page.getByRole("button", { name: "Upload and check" }).click();

  // New batch → status page; the same file before → the duplicate note and "Open that batch".
  const duplicate = page.getByRole("link", { name: "Open that batch" });
  await expect(
    page.getByRole("heading", { level: 1, name: "Batch status" }).or(duplicate),
  ).toBeVisible({
    timeout: 30_000,
  });
  if (await duplicate.isVisible()) {
    await duplicate.click();
  }
  if (!/\/report$/.test(new URL(page.url()).pathname)) {
    await expect(page.getByRole("link", { name: "Open the health report" })).toBeVisible({
      timeout: 90_000,
    });
    await expect(page.getByText("Needs review").first()).toBeVisible();
    await page.getByRole("link", { name: "Open the health report" }).click();
  }

  // Health report.
  await expect(page.getByRole("heading", { level: 1, name: "Health report" })).toBeVisible();
  await expect(page.getByText(/checked against core-minimal@0\.1\.0/i).first()).toBeVisible();
  await expect(page.getByTestId("total-records")).toHaveText("50");
  const rows = page.getByTestId("country-row");
  await expect(rows).toHaveCount(13); // 12 proposed countries + "No country proposed"
  await expect(rows.last()).toContainText("No country proposed");
  await expect(rows.filter({ hasText: "(DE)" })).toContainText("3");

  // Export: create both artefacts, download each, compare hashes.
  await page.getByRole("button", { name: "Create export files" }).click();
  await expect(page.getByTestId("hash-matches")).toBeVisible();
  const [original] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download original file" }).click(),
  ]);
  const originalBytes = readFileSync((await original.path()) ?? "");
  expect(sha(originalBytes)).toBe(fixtureSha); // P-original-bytes-unchanged
  const [findings] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download findings CSV" }).click(),
  ]);
  const findingsText = readFileSync((await findings.path()) ?? "", "utf8");
  expect(findingsText.split("\r\n")[0]).toContain("proposed (not approved)");
  expect(findingsText.trim().split("\r\n")).toHaveLength(51);
  console.log(`thin slice: original sha256 equal to upload (${fixtureSha.slice(0, 12)})`);
});
