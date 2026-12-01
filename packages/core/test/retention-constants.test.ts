import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  isPurgeEligible,
  RETENTION_DAYS,
  retentionCutoff,
  SANDBOX_PROTECTED_UNTIL,
} from "../src/index.js";

// P-RET-COPY (M3-12 AC 2, `.kiro/specs/privacy-attribution/`): the privacy page states the retention
// period and the sandbox exemption from `RETENTION_DAYS` and `SANDBOX_PROTECTED_UNTIL` (served by
// `GET /api/v1/legal`, `apps/server/test/legal.test.ts`). These tests fail when the purge's other
// sources of truth diverge from the same constants: the database sets `purge_after` itself
// (migration default and insert trigger), and the purge job decides with `isPurgeEligible`.
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DAY = 24 * 60 * 60 * 1000;

function intervals(sql: string): number[] {
  return [...sql.matchAll(/interval '(\d+) days'/g)].map((m) => Number(m[1]));
}

describe("P-RET-COPY: the retention facts on the privacy page are the purge's constants", () => {
  it("the batches.purge_after default and insert trigger use RETENTION_DAYS", () => {
    const schema = readFileSync(join(ROOT, "drizzle", "0001_schema.sql"), "utf8");
    const trigger = readFileSync(join(ROOT, "drizzle", "0002_immutability.sql"), "utf8");
    expect(intervals(schema)).toEqual([RETENTION_DAYS]);
    expect(intervals(trigger.slice(trigger.indexOf("batches_set_purge_after")))).toContain(
      RETENTION_DAYS,
    );
    const drizzleSchema = readFileSync(
      join(ROOT, "packages", "db", "src", "schema", "batches.ts"),
      "utf8",
    );
    expect(intervals(drizzleSchema)).toEqual([RETENTION_DAYS]);
  });

  it("a batch becomes purge-eligible exactly RETENTION_DAYS after upload", () => {
    const uploaded = new Date("2026-12-01T10:00:00Z");
    const purgeAfter = new Date(uploaded.getTime() + RETENTION_DAYS * DAY);
    const batch = { status: "ready_for_review" as const, locked: false, purgeAfter };
    const ws = { isSandbox: false };
    expect(isPurgeEligible(batch, ws, purgeAfter)).toBe(false);
    expect(isPurgeEligible(batch, ws, new Date(purgeAfter.getTime() + 1))).toBe(true);
    expect(retentionCutoff(purgeAfter).getTime()).toBe(uploaded.getTime());
  });

  it("judge sandboxes are exempt until SANDBOX_PROTECTED_UNTIL, then purged like the rest", () => {
    const batch = { status: "ready_for_review" as const, locked: false, purgeAfter: new Date(0) };
    const sandbox = { isSandbox: true };
    const until = SANDBOX_PROTECTED_UNTIL.getTime();
    expect(isPurgeEligible(batch, sandbox, new Date(until - 1))).toBe(false);
    expect(isPurgeEligible(batch, sandbox, new Date(until))).toBe(true);
    expect(isPurgeEligible({ ...batch, locked: true }, { isSandbox: false }, new Date(until))).toBe(
      false,
    );
  });
});
