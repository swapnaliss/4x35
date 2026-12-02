// H1 (M2-16, .kiro/specs/health-report/design.md): the checker shared by the property test and the
// integration test on a seeded batch.
import { type Counts, type HealthSummary, REVIEW_BUCKETS } from "../src/report/health-summary.js";

/** The H1 violations of a summary for `rows`; empty when H1 holds. */
export function h1Violations(
  recordCount: number,
  s: Pick<HealthSummary, "totals" | "byCountry">,
): string[] {
  const out: string[] = [];
  const t = s.totals;
  if (t.records !== recordCount) out.push(`records ${t.records} != ${recordCount}`);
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
