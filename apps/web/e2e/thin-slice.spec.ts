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
import { expect, test } from "@playwright/test";
import { e2eWorkspace, FIXTURE, fixtureSha, signIn } from "./helpers";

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

  // New batch → the column mapping (M2-05), confirmed as suggested (core-minimal@0.1.0, Hybrid),
  // then batch status; the same file before → the duplicate note and "Open that batch".
  const duplicate = page.getByRole("link", { name: "Open that batch" });
  const mapping = page.getByRole("heading", { level: 1, name: "Map columns" });
  await expect(
    page.getByRole("heading", { level: 1, name: "Batch status" }).or(duplicate).or(mapping),
  ).toBeVisible({
    timeout: 30_000,
  });
  if (await mapping.isVisible()) {
    await expect(page.getByTestId("mapping-confirm")).toHaveText(
      "Check 50 records against core-minimal@0.1.0",
    );
    await page.getByTestId("mapping-confirm").click();
    await expect(page.getByRole("heading", { level: 1, name: "Batch status" })).toBeVisible({
      timeout: 30_000,
    });
  }
  if (await duplicate.isVisible()) {
    await duplicate.click();
  }
  if (!/\/(report|health)$/.test(new URL(page.url()).pathname)) {
    await expect(page.getByRole("link", { name: "Open the health report" })).toBeVisible({
      timeout: 90_000,
    });
    await expect(page.getByText("Needs review").first()).toBeVisible();
    await page.getByRole("link", { name: "Open the health report" }).click();
  }

  // Health report.
  await expect(page.getByRole("heading", { level: 1, name: "Health report" })).toBeVisible();
  await expect(page.getByText(/checked against core-minimal@0\.1\.0/i).first()).toBeVisible();
  // M2-16: the full report (band, per-country table with a total row).
  await expect(page.getByTestId("health-total")).toHaveText("50 records");
  const rows = page.locator('tbody tr[data-testid^="health-country-"]');
  await expect(rows).toHaveCount(13); // 12 proposed countries + "No country proposed"
  await expect(rows.last()).toContainText("No country proposed");
  // Germany: 4 records (measured 2026-12-01, BL-01 7309447504). m1-slice-50.csv has 3 rows with
  // `de` in its country column; since M2-10 the structuring step also infers a country from the
  // address, which makes a fourth row German. The records cell is checked exactly.
  await expect(page.getByTestId("health-country-DE-records")).toHaveText("4");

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
