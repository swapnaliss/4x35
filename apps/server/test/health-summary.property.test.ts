/**
 * Health report arithmetic without a database (M2-16, `.kiro/specs/health-report/design.md`).
 *   H1  for any batch, the report's totals equal the sum of its per-country rows and the count of the
 *       batch's records: every group (before, after, review) sums to `totals.records`, and each total
 *       field equals the sum of that field over `byCountry`.
 * The property also runs against a planted bug (a summariser that drops records with no country from
 * the totals) and must fail on it. The same check runs over real HTTP and Postgres on a seeded
 * 500-row batch in `integration/health-report.test.ts`.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { HealthFinding } from "../src/packs/batch-pack.js";
import {
  type Counts,
  type HealthRow,
  type HealthSummary,
  REVIEW_BUCKETS,
  summariseHealth,
} from "../src/report/health-summary.js";

const NUM_RUNS = Math.max(500, Number(process.env.FC_NUM_RUNS ?? 0) || 0);

const finding: fc.Arbitrary<HealthFinding> = fc.record({
  ruleId: fc.constantFrom("hybrid-town-country", "charset", "ctry.missing", "placeholder-value"),
  severity: fc.constantFrom("reject", "strip", "warn"),
  check: fc.constantFrom(null, "required-elements", "charset"),
  messageKey: fc.constantFrom("rules.check.required_elements", "ctry.missing"),
});

const row: fc.Arbitrary<HealthRow> = fc.record({
  country: fc.constantFrom(null, "DE", "FR", "JP", "BR", "US"),
  before: fc.constantFrom("pass", "fail"),
  after: fc.constantFrom("pass", "fail", "pending"),
  review: fc.constantFrom(...REVIEW_BUCKETS),
  beforeFindings: fc.array(finding, { maxLength: 4 }),
  afterFindings: fc.array(finding, { maxLength: 4 }),
});

const batch = fc.array(row, { maxLength: 300 });

/** The H1 violations of a summary for `rows`; empty when H1 holds. */
export function h1Violations(rows: readonly unknown[], s: HealthSummary): string[] {
  const out: string[] = [];
  const t = s.totals;
  if (t.records !== rows.length) out.push(`records ${t.records} != ${rows.length}`);
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);
  for (const g of ["before", "after", "review"] as const) {
    if (sum(t[g]) !== t.records) out.push(`${g} sums to ${sum(t[g])}, not ${t.records}`);
  }
  const over = (pick: (c: Counts) => number) => s.byCountry.reduce((a, c) => a + pick(c), 0);
  if (over((c) => c.records) !== t.records) out.push("records != sum over countries");
  for (const k of ["pass", "fail"] as const) {
    if (over((c) => c.before[k]) !== t.before[k]) out.push(`before.${k} != sum over countries`);
  }
  for (const k of ["pass", "fail", "pending"] as const) {
    if (over((c) => c.after[k]) !== t.after[k]) out.push(`after.${k} != sum over countries`);
  }
  for (const k of REVIEW_BUCKETS) {
    if (over((c) => c.review[k]) !== t.review[k]) out.push(`review.${k} != sum over countries`);
  }
  return out;
}

describe("health summary (M2-16)", () => {
  it(`H1 totals equal the per-country sums and the record count (${NUM_RUNS} runs)`, () => {
    fc.assert(
      fc.property(batch, (rows) => {
        expect(h1Violations(rows, summariseHealth(rows))).toEqual([]);
      }),
      { numRuns: NUM_RUNS, seed: 20261216 },
    );
  });

  it("H1 catches a planted bug: records with no country dropped from the totals", () => {
    const planted = (rows: readonly HealthRow[]): HealthSummary => {
      const s = summariseHealth(rows.filter((r) => r.country !== null));
      return { ...s, byCountry: summariseHealth(rows).byCountry };
    };
    const result = fc.check(
      fc.property(batch, (rows) => h1Violations(rows, planted(rows)).length === 0),
      { numRuns: NUM_RUNS, seed: 20261217 },
    );
    expect(result.failed, "the planted bug was not caught").toBe(true);
  });

  it("counts a rule once per record, on each side", () => {
    const f: HealthFinding = {
      ruleId: "charset",
      severity: "reject",
      check: "charset",
      messageKey: "rules.check.charset",
    };
    const s = summariseHealth([
      {
        country: "DE",
        before: "fail",
        after: "fail",
        review: "needs_review",
        beforeFindings: [f, f],
        afterFindings: [f],
      },
      {
        country: null,
        before: "fail",
        after: "pending",
        review: "pending",
        beforeFindings: [f],
        afterFindings: [],
      },
    ]);
    expect(s.topRules).toEqual([{ ...f, before: 2, after: 1 }]);
    expect(s.byCountry.map((c) => c.country)).toEqual(["DE", null]);
  });
});
